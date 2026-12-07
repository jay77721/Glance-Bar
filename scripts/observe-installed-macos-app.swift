import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Darwin

struct SmokeFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

func windows(of pid: pid_t) -> [[String: Any]] {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    let all = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []
    return all.filter { ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid }
}

func bounds(_ window: [String: Any]) -> CGRect? {
    guard let b = window[kCGWindowBounds as String] as? [String: CGFloat],
          let x = b["X"], let y = b["Y"], let width = b["Width"], let height = b["Height"] else { return nil }
    return CGRect(x: x, y: y, width: width, height: height)
}

func isCompactBar(_ window: [String: Any]) -> Bool {
    guard let frame = bounds(window) else { return false }
    // The package starts with the 303 x 64 point borderless main window.
    // An AppKit menu or tooltip can be wider than the status item itself.
    return abs(frame.width - 303) <= 1 && abs(frame.height - 64) <= 1
}

func log(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

func isRunning(_ pid: pid_t) -> Bool {
    kill(pid, 0) == 0 || errno == EPERM
}

@MainActor
func requireWindow(_ app: NSRunningApplication, visible: Bool) async throws {
    // The launch completion identifies the instance. NSRunningApplication's cached
    // flags can lag reality outside an AppKit application event loop.
    var consecutive = 0
    for poll in 0..<90 {
        guard isRunning(app.processIdentifier) else { throw SmokeFailure("The installed process exited during the window check.") }
        let owned = windows(of: app.processIdentifier)
        let observed = owned.contains(where: isCompactBar)
        if poll % 20 == 0 {
            let geometry = owned.compactMap { window -> String? in
                guard let frame = bounds(window), let level = window[kCGWindowLayer as String] as? NSNumber else { return nil }
                return "\(Int(frame.width))x\(Int(frame.height))@\(level)"
            }.joined(separator: ",")
            log("Window poll pid=\(app.processIdentifier) desiredVisible=\(visible) observedVisible=\(observed) ownedGeometry=\(geometry) appKitFinished=\(app.isFinishedLaunching) appKitTerminated=\(app.isTerminated)")
        }
        consecutive = observed == visible ? consecutive + 1 : 0
        if consecutive >= (visible ? 7 : 17) { return }
        try await Task.sleep(nanoseconds: 500_000_000)
    }
    throw SmokeFailure("Installed window failed to reach stable visible=\(visible).")
}

@MainActor
func openBundle(_ bundle: URL, newInstance: Bool, login: Bool = false, profile: URL? = nil) async throws -> NSRunningApplication {
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.createsNewApplicationInstance = newInstance
    configuration.activates = !login
    configuration.arguments = login ? ["--minimized"] : []
    if let profile = profile { configuration.environment = ["HOME": profile.path] }
    let app: NSRunningApplication = try await withCheckedThrowingContinuation { continuation in
        NSWorkspace.shared.openApplication(at: bundle, configuration: configuration) { launched, error in
            if let launched = launched {
                continuation.resume(returning: launched)
            } else {
                continuation.resume(throwing: error ?? CocoaError(.executableLoad))
            }
        }
    }
    guard app.bundleURL?.resolvingSymlinksInPath().path == bundle.path else {
        throw SmokeFailure("Launch Services returned a different installation.")
    }
    log("Launch Services acknowledged installed bundle pid=\(app.processIdentifier) newInstance=\(newInstance) login=\(login)")
    return app
}

// A menu-bar status item is sometimes owned by Control Center. Only post to the
// test process when WindowServer exposes a unique status item owned by that PID.
func clickOwnMenuBarItem(_ app: NSRunningApplication) async throws -> Bool {
    guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { return false }
    let level = Int(CGWindowLevelForKey(.statusWindow))
    let items = windows(of: app.processIdentifier).filter {
        ($0[kCGWindowLayer as String] as? NSNumber)?.intValue == level
    }.compactMap(bounds).filter {
        $0.width >= 12 && $0.width <= 80 && $0.height >= 12 && $0.height <= 40 && $0.minY == 0
    }
    guard items.count == 1 else { return false }
    let point = CGPoint(x: items[0].midX, y: items[0].midY)
    // A targeted CGEvent bypasses WindowServer's normal window hit test.
    // Confirm the hit is the test installation's real accessible menu bar item
    // before putting an ordinary mouse click through the HID event tap.
    var element: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &element) == .success,
          let item = element else { return false }
    var owner: pid_t = 0
    var role: CFTypeRef?
    guard AXUIElementGetPid(item, &owner) == .success, owner == app.processIdentifier,
          AXUIElementCopyAttributeValue(item, kAXRoleAttribute as CFString, &role) == .success,
          role as? String == kAXMenuBarItemRole as String else { return false }
    guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
          let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else { return false }
    down.post(tap: .cghidEventTap)
    try await Task.sleep(nanoseconds: 100_000_000)
    up.post(tap: .cghidEventTap)
    return true
}

@MainActor
func verifyFinderRecall(_ app: NSRunningApplication, bundle: URL) async throws {
    let recalled = try await openBundle(bundle, newInstance: false)
    guard recalled.processIdentifier == app.processIdentifier else {
        throw SmokeFailure("Reopening the bundle created a second process.")
    }
    try await requireWindow(app, visible: true)
    print("Finder/Launch Services recall displayed the compact bar in the same running process.")
}

// Never signal a reused PID. Read the live executable directly from the kernel,
// and restrict cleanup to the executable inside the verified temporary bundle.
func ownedProcess(_ pid: pid_t, executable: URL) throws -> Bool {
    guard isRunning(pid) else { return false }
    var bytes = [CChar](repeating: 0, count: 4096)
    let size = bytes.withUnsafeMutableBytes { proc_pidpath(pid, $0.baseAddress, UInt32($0.count)) }
    guard size > 0 else {
        if !isRunning(pid) { return false }
        throw SmokeFailure("Cannot identify the executable of the remaining PID.")
    }
    let current = URL(fileURLWithPath: String(cString: bytes)).resolvingSymlinksInPath()
    return current.path == executable.path
}

@MainActor
func terminate(_ app: NSRunningApplication, executable: URL) async throws {
    let pid = app.processIdentifier
    guard try ownedProcess(pid, executable: executable) else { return }
    let requested = app.terminate()
    log("Cleanup requested pid=\(pid) AppKitAccepted=\(requested)")
    for signal in [SIGTERM, SIGKILL] {
        for _ in 0..<10 {
            if try !ownedProcess(pid, executable: executable) { return }
            try await Task.sleep(nanoseconds: 500_000_000)
        }
        if try ownedProcess(pid, executable: executable) {
            log("Cleanup of the verified installed executable pid=\(pid) signal=\(signal)")
            _ = kill(pid, signal)
        }
    }
    for _ in 0..<10 {
        if try !ownedProcess(pid, executable: executable) { return }
        try await Task.sleep(nanoseconds: 500_000_000)
    }
    throw SmokeFailure("The verified installed validation instance did not exit.")
}

@MainActor
func validate(_ bundle: URL, login: Bool, downloads: Bool = false) async throws {
    guard let executable = Bundle(url: bundle)?.executableURL?.resolvingSymlinksInPath() else {
        throw SmokeFailure("Cannot identify the installed executable.")
    }
    log("Checking installed app launch mode=\(login ? "login" : "normal")")
    let app = try await openBundle(bundle, newInstance: true, login: login)
    do {
        try await requireWindow(app, visible: !login)
        if login {
            log("Login launch with --minimized kept the compact window hidden.")
            try await verifyFinderRecall(app, bundle: bundle)
            if try await clickOwnMenuBarItem(app) {
                try await requireWindow(app, visible: false)
                log("A click on the installed process's menu-bar item hid the compact window.")
                try await verifyFinderRecall(app, bundle: bundle)
            } else {
                log("Menu-bar click pending: cannot verify event access and a menu-bar item hit owned by this process.")
            }
        } else {
            log("Launch Services opened the compact window in the installed Glance Bar bundle.")
            if downloads {
                for browserArgs in [[], ["--firefox"]] as [[String]] {
                    let fixture = Process()
                    fixture.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                    fixture.arguments = ["node", "scripts/test-browser-downloads.mjs"] + browserArgs
                    var environment = ProcessInfo.processInfo.environment
                    environment["GLANCE_MAC_INSTALLED_PID"] = String(app.processIdentifier)
                    environment["GLANCE_MAC_INSTALLED_BUNDLE"] = bundle.path
                    guard environment["GLANCE_MAC_CARD_OBSERVER"] != nil else {
                        throw SmokeFailure("An installed-card observer is required.")
                    }
                    fixture.environment = environment
                    try fixture.run()
                    fixture.waitUntilExit()
                    guard fixture.terminationStatus == 0 else { throw SmokeFailure("Installed download-card fixture failed.") }
                }
            }
        }
    } catch let observationError {
        log("Window observation failed: " + observationError.localizedDescription)
        do { try await terminate(app, executable: executable) }
        catch { log("Cleanup also failed: " + error.localizedDescription) }
        throw observationError
    }
    try await terminate(app, executable: executable)
}

// WindowServer reports top-left-origin points. AppKit reports bottom-left-origin
// points. Compare both independently of the application's physical-pixel math.
@MainActor
func verifyRecoveredPosition(_ app: NSRunningApplication, screen: NSScreen, preferences: URL) throws {
    let visible = screen.visibleFrame
    let area = CGRect(x: visible.minX, y: screen.frame.maxY - visible.maxY,
                      width: visible.width, height: visible.height)
    let bars = windows(of: app.processIdentifier).filter(isCompactBar).compactMap(bounds)
    guard bars.count == 1, let bar = bars.first else { throw SmokeFailure("Expected one visible compact bar.") }
    log("Observed compact bar \(bar) in single-display work area \(area) at scale \(screen.backingScaleFactor).")
    guard area.insetBy(dx: -0.5, dy: -0.5).contains(bar),
          abs(bar.minY - (area.minY + 144)) <= 1,
          area.maxX - bar.maxX <= 10 else {
        throw SmokeFailure("The entire bar did not recover at the saved vertical offset and current trailing edge.")
    }
    let raw = try Data(contentsOf: preferences)
    let document = try JSONSerialization.jsonObject(with: raw) as? [String: Any]
    guard document?["language"] as? String == "en", document?["lockPosition"] as? Bool == true,
          let saved = document?["windowPosition"] as? [String: Int] else {
        throw SmokeFailure("Lost unrelated preferences while recovering the bar.")
    }
    let scale = screen.backingScaleFactor
    let expected = ["x": bar.minX, "y": bar.minY, "workAreaX": area.minX,
                    "workAreaY": area.minY, "workAreaWidth": area.width, "workAreaHeight": area.height]
    for key in expected.keys.sorted() {
        let wanted = Int((expected[key]! * scale).rounded())
        guard let value = saved[key], abs(value - wanted) <= 1 else {
            throw SmokeFailure("Saved \(key)=\(String(describing: saved[key])) differs from observed \(wanted) physical pixels.")
        }
    }
    guard saved["scaleFactorMilli"] == Int((scale * 1000).rounded()) else {
        throw SmokeFailure("Saved display scale differs from the current screen.")
    }
}

@MainActor
func validatePositionRecovery(_ bundle: URL) async throws {
    guard NSScreen.screens.count == 1, let screen = NSScreen.screens.first,
          let executable = Bundle(url: bundle)?.executableURL?.resolvingSymlinksInPath() else {
        throw SmokeFailure("This installed position scenario requires one connected display and a verified bundle.")
    }
    let files = FileManager.default
    let profile = files.temporaryDirectory.appendingPathComponent("glance-position-" + UUID().uuidString, isDirectory: true)
    let config = profile.appendingPathComponent("Library/Application Support/com.glance.bar", isDirectory: true)
    try files.createDirectory(at: config, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: profile) }
    let preferences = config.appendingPathComponent("status-center-preferences.json")
    // A valid position on a larger, detached display with a distinct vertical
    // offset. On the current display only the horizontal coordinate must clamp.
    let seed: [String: Any] = ["alwaysFloat": false, "avoidFullscreen": false, "lockPosition": true,
        "language": "en", "windowPosition": ["x": 34200, "y": 20144, "workAreaX": 30000,
        "workAreaY": 20000, "workAreaWidth": 5000, "workAreaHeight": 3000, "scaleFactorMilli": 1000]]
    try JSONSerialization.data(withJSONObject: seed).write(to: preferences)
    for login in [false, true] {
        let app = try await openBundle(bundle, newInstance: true, login: login, profile: profile)
        do {
            try await requireWindow(app, visible: !login)
            if login { try await verifyFinderRecall(app, bundle: bundle) }
            try verifyRecoveredPosition(app, screen: screen, preferences: preferences)
            log(login ? "Reopened the hidden relaunch in the same process at its saved current-display position."
                      : "Recovered the entire installed bar and persisted its observed current-display position.")
        } catch let failure {
            log("Position observation failed: " + failure.localizedDescription)
            do { try await terminate(app, executable: executable) }
            catch { log("Cleanup also failed: " + error.localizedDescription) }
            throw failure
        }
        try await terminate(app, executable: executable)
    }
}

let bundle = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true).resolvingSymlinksInPath()
do {
    if CommandLine.arguments.dropFirst(2).first == "--position" {
        try await validatePositionRecovery(bundle)
        exit(0)
    }
    let downloads = CommandLine.arguments.dropFirst(2).first == "--downloads"
    try await validate(bundle, login: false, downloads: downloads)
    if !downloads { try await validate(bundle, login: true) }
} catch {
    FileHandle.standardError.write(Data(("Installed macOS check: " + error.localizedDescription + "\n").utf8))
    exit(1)
}
