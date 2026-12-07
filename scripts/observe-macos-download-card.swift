import AppKit
import ApplicationServices
import Foundation
import ScreenCaptureKit
import Vision

struct ObservationError: LocalizedError {
    var errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

func stringAttribute(_ item: AXUIElement, _ key: String) -> String? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(item, key as CFString, &result) == .success else { return nil }
    return result as? String
}

func children(_ item: AXUIElement, _ key: String) -> [AXUIElement] {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(item, key as CFString, &result) == .success else { return [] }
    return result as? [AXUIElement] ?? []
}

func compactWindow(_ window: AXUIElement) -> Bool {
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(window, kAXSizeAttribute as CFString, &raw) == .success,
          let raw, CFGetTypeID(raw) == AXValueGetTypeID() else { return false }
    var size = CGSize.zero
    guard AXValueGetValue(raw as! AXValue, .cgSize, &size) else { return false }
    return abs(size.width - 303) <= 1 && abs(size.height - 64) <= 1
}

struct AccessibleWindow {
    var labels: [String] = []
    var sawWebArea = false
    var webButtons = 0
    var hasDownloadAction = false
}

func accessibleWindow(_ pid: pid_t) throws -> AccessibleWindow {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.5)
    let windows = children(app, kAXWindowsAttribute as String).filter(compactWindow)
    var queue = windows.map { ($0, false) }
    var seen: [AXUIElement] = []
    var result = AccessibleWindow()
    let actions = ["Pause download", "Resume download", "Cancel download", "暂停下载", "继续下载", "取消下载"]
    while let (item, inWebArea) = queue.popLast() {
        guard !seen.contains(where: { CFEqual($0, item) }) else { continue }
        seen.append(item)
        guard seen.count <= 400 else { throw ObservationError("Unexpectedly large compact accessibility tree.") }
        let role = stringAttribute(item, kAXRoleAttribute as String)
        let web = inWebArea || role == "AXWebArea"
        result.sawWebArea = result.sawWebArea || web
        let attributes = [kAXValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute]
            .compactMap { stringAttribute(item, $0 as String) }
        if role == kAXButtonRole as String {
            if web { result.webButtons += 1 }
            if attributes.contains(where: actions.contains) { result.hasDownloadAction = true }
        }
        result.labels.append(contentsOf: attributes)
        queue.append(contentsOf: children(item, kAXChildrenAttribute as String).map { ($0, web) })
    }
    return result
}

// Capture only the verified process's visible compact window. No desktop
// capture or system privacy prompt is requested.
@available(macOS 14.0, *)
@MainActor
func visualLabels(_ pid: pid_t) async throws -> [String] {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    guard let window = content.windows.first(where: {
        $0.owningApplication?.processID == pid && abs($0.frame.width - 303) <= 1 && abs($0.frame.height - 64) <= 1
    }) else { return [] }
    let configuration = SCStreamConfiguration()
    configuration.width = 606
    configuration.height = 128
    configuration.showsCursor = false
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US", "zh-Hans"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}

// Only these public card states enter the transcript. An unexpected filename
// or an unrelated element's text is never printed.
func observedCard(_ labels: [String]) throws -> String {
    let view = labels.joined(separator: "\n").lowercased()
    if view.contains("glance-test-") { throw ObservationError("A private fixture filename appeared on the card.") }
    let compact = view.components(separatedBy: .whitespacesAndNewlines).joined()
    if view.contains("download complete") || compact.contains("下载已完成") { return "completed" }
    if view.contains("download unavailable") || compact.contains("下载状态不可用") { return "unavailable" }
    if view.contains("download ended") || compact.contains("下载已结束") { return "ended" }
    if view.contains("2 downloads") || compact.contains("正在下载2项") { return "two" }
    if view.contains("downloading") || compact.contains("正在下载") { return "one" }
    if view.contains("cpu") && (view.contains("memory") || compact.contains("内存")) { return "resident" }
    return labels.isEmpty ? "no labels" : "unrecognized"
}

@main
struct InstalledDownloadCard {
    @MainActor
    static func main() async {
        do {
            // ScreenCaptureKit uses WindowServer. Initialize AppKit on its main
            // thread without activating a window or requesting any permission.
            NSApplication.shared.setActivationPolicy(.prohibited)
            let args = CommandLine.arguments
            guard args.count == 4, let pid = Int32(args[1]) else { throw ObservationError("Expected PID, bundle and target card.") }
            let bundle = URL(fileURLWithPath: args[2]).resolvingSymlinksInPath()
            let expected = args[3]
            guard ["resident", "one", "two", "ended"].contains(expected) else { throw ObservationError("Unknown expected card.") }
            let ax = AXIsProcessTrusted()
            let capture = CGPreflightScreenCaptureAccess()
            guard ax || capture else {
                throw ObservationError("No existing accessibility or screen capture permission on this desktop.")
            }
            let deadline = Date().addingTimeInterval(28)
            var lastMethod = ""
            var consecutive = 0
            var observed = Set<String>()
            var sawAccessibleCard = false
            var polls = 0
            while Date() < deadline {
                guard let app = NSRunningApplication(processIdentifier: pid), app.bundleURL?.resolvingSymlinksInPath().path == bundle.path else {
                    throw ObservationError("The verified installed process no longer owns the bundle.")
                }
                polls += 1
                var matched = ""
                if ax {
                    let window = try accessibleWindow(pid)
                    let state = try observedCard(window.labels)
                    observed.insert("AX " + state)
                    if state != "no labels" && state != "unrecognized" { sawAccessibleCard = true }
                    if state == expected {
                        if expected != "resident" && (window.webButtons > 0 || window.hasDownloadAction) {
                            throw ObservationError("An action button is exposed by the read-only download card.")
                        }
                        matched = expected != "resident" && window.sawWebArea
                            ? "accessibility (no web buttons)" : "accessibility text"
                    }
                }
                // The previous card is valid AX evidence while the product polls.
                // Allow WebKit to change cards without starting a screen capture.
                if matched.isEmpty, !sawAccessibleCard, (!ax || polls >= 6), capture, #available(macOS 14.0, *) {
                    let state = try observedCard(await visualLabels(pid))
                    observed.insert("OCR " + state)
                    if state == expected { matched = "window OCR (text only)" }
                }
                consecutive = !matched.isEmpty && matched == lastMethod ? consecutive + 1 : (matched.isEmpty ? 0 : 1)
                lastMethod = matched
                if consecutive >= 2 {
                    print("Installed card \(expected) verified using \(matched) on PID \(pid).")
                    return
                }
                try await Task.sleep(nanoseconds: 350_000_000)
            }
            throw ObservationError("Expected \(expected) card was not visible within 28 seconds (accessibility=\(ax), capture=\(capture), observed=\(observed.sorted())).")
        } catch {
            FileHandle.standardError.write(Data(("Installed card check: " + error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }
}
