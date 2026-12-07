# Test Strategy

## Current baseline

`npm run test:vitest` currently verifies 58 test files and 919 tests. The count is a snapshot, not a release gate; the required gate is a clean command result.

## Test layers

- `src/state`: event bus, aggregation, resolver, and pure scheduling policy.
- `src/providers/core`: contract, adapter, registry, manager, lifecycle, and health summaries.
- `src/providers/impl`: mock and real-provider event/lifecycle behavior.
- `src/runtime`: Tauri parsing, system actions, scheduler service, window policy, and fallback behavior.
- `src/features/desktop`: templates, hooks, settings, and provider-status UI.
- `scripts/qa-showcase-interactions.mjs`: showcase interaction checks.

## Windows keyboard recall

The Windows candidate workflow installs its published NSIS artifact on a fresh runner. The keyboard observer verifies Resident through WebView2 accessibility, closes the window, and sends F8 followed by Alt+Shift+Space through the Windows input system. F8 must leave the window hidden. The recall chord must bring back Resident on the original HWND and PID. The existing smoke then uninstalls the application. [Keyboard observer](../../scripts/observe-windows-keyboard-recall.ps1)

## Change requirements

- Provider, runtime, resolver, or scheduler changes require focused unit tests.
- Priority/order changes require scheduler coverage.
- UI template changes require accessible rendering coverage where meaningful.
- Native command changes require TypeScript boundary parsing/fallback coverage and Rust checks.

## Linux download observation

On a Linux machine with the Tauri build dependencies, run the browser fixture from the repository root.

```sh
npm ci
npx playwright install chromium
node scripts/test-linux-downloads.mjs
dbus-run-session -- node scripts/test-linux-downloads.mjs --firefox
```

Set `GLANCE_CHROMIUM` to use a system Chromium. The Firefox fixture uses the installed Mozilla browser, or the executable named by `GLANCE_FIREFOX`. The fixture builds the native reader with `linux-downloads-validation`, serves controlled transfers over loopback and isolates the browser profile, home and XDG configuration. It checks two concurrent transfers, an initial snapshot during a transfer, cancellation, a successful finish, a missing directory, recovery and disabled XDG settings. A non-root run also checks a directory with read permission removed.

The Linux observer scans regular Chromium `.crdownload` and Firefox `.part` markers in the configured directory once per second. It ignores symlinks and directories, caps the count at 1,000, and reports a read error if it cannot finish within 10,000 entries. Removing a marker can mean success, cancellation or failure. Disappearance of the last marker produces `ended_unknown` with indeterminate progress. The IPC payload contains only status, count, progress, accuracy, controllability, diagnostic code and check time.

Chromium 156.0.8078.79 on Debian 13 exercised the native reader. A production frontend in a locally built Tauri app under X11/WebKit showed Resident, Downloading, 2 downloads, Downloading, Download ended and Resident. It also showed Download unavailable when the test directory was removed and recovered after recreation. Hosted Firefox 160.0.1 on Ubuntu produced two natural `.part` files, then one, then zero as the two transfers completed. The Firefox fixture checks the same production reader and bounded IPC projection as Chromium. The installed Ubuntu x64 preview displayed real Chromium download activity and returned to Resident eight seconds after an unconfirmed end. [Installed Ubuntu preview](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697184972/job/142820321466) [Firefox marker observation](https://github.com/Team-Novara/Glance-Bar/actions/runs/46682172672/job/142766232633)

## macOS download observation

Run the macOS browser download workflow on its disposable account. It selects the real Downloads location twice through Foundation. The production reader uses `NSSearchPathForDirectoriesInDomains` with the Downloads directory and user domain, and the browser fixture uses `FileManager`. Each browser writes UUID-scoped files. The test leaves unrelated files and system privacy settings alone.

The feature `macos-downloads-validation` enables read-only counting of regular Chrome `.crdownload` and Firefox `.part` files. A separate unit test removes and restores POSIX read permission on a test-owned directory. The same public diagnostic code covers access denied and operation not permitted. An actual macOS privacy prompt, denial and later re-grant require operator verification on a packaged app.

On Intel macOS 15.7.9, Google Chrome 151.0.7922.174 produced two `.crdownload` files and Firefox 154.0 produced two `.part` files. Apple Silicon macOS 15.8.2 reproduced both markers using Chrome 158.0.8127.37 and Firefox 160.0.1. On each architecture the native snapshots reported two concurrent transfers, then one, an unknown end and idle. A later completed fixture also reported an unknown end. Both runs passed the default-off check and the directory mode-bit denial and recovery test. [Intel run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46701998567/job/142837774642) · [Apple Silicon run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46704541897/job/142846921994)

A developer using a disposable Mac account can set `GLANCE_DISPOSABLE_MAC_ACCOUNT=1`, `GLANCE_CHROMIUM` and `GLANCE_FIREFOX` to the installed browser executables and run the following commands after `npm ci`.

```sh
node scripts/test-browser-downloads.mjs
node scripts/test-browser-downloads.mjs --firefox
```

## Commands

```bash
npm run typecheck
npm run lint -- --max-warnings=0
npm run test:vitest
npm run qa
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -W clippy::all
```

The complete `npm run qa` command runs the Vitest suite, the Showcase interaction
journey, and the production build. The Showcase journey forces the
`i18nextLng` browser cache key to English and verifies that Tauri fixture events
are scoped to `/showcase`; navigating to `/desktop` must not inherit the fixture
payload.

## Linux window policy

Build the frontend and opt in to the native X11 window policy, then run the overlay check. The Linux window policy workflow lists the Ubuntu dependencies for Openbox and Sway.

```bash
npm ci
npm run build
cargo build --locked --manifest-path src-tauri/Cargo.toml --features linux-x11-window-validation,tauri/custom-protocol
scripts/test-linux-x11-window.sh src-tauri/target/debug/app
scripts/test-linux-wayland-window.sh src-tauri/target/debug/app
```

The Openbox check starts a private Xvfb display, Openbox, the real Glance Bar webview, and a second GTK window. It opens Settings through the bar's native menu, activates the real preference controls, and reads both EWMH state and client stacking order. Active fullscreen, exit, and the disabled avoidance setting are checked separately. The Sway check runs a private compositor with an XWayland Xfce StatusNotifier host. It identifies each Glance Bar surface through the compositor, closes it, activates its exported tray actions and checks the original process’s WebKit accessibility tree. It also verifies that a second Wayland window can keep focus in fullscreen.

On December 1, 2026, the archived Ubuntu opt-in package (`27e157a6d5650dd11194140e0fb2382d18c0b120d63b792c2d57b9f35df3eba2`) reproduced the old enabled controls on both transports. In the corrected build, pointer clicks on Xfce 4.20.4’s native Wayland panel restored Resident and Settings on both Sway 1.10.1 surfaces. The native xdg-shell client had no XID. The XWayland 24.1.6 client retained its XID across recall, while Sway omitted ABOVE and BELOW from its supported properties. Both Settings switches remained disabled and unchecked on these surfaces. Physical compositor sessions, multiple monitors and fractional scaling remain open. [Archived Ubuntu package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697184972/artifacts/15515395417)

On hosted Ubuntu 24.04, Sway 1.9 independently identified XWayland PID 11330 with XID 8388611 and native Wayland PID 11468 with no XID. Both sessions recovered the original process through the Xfce host and preserved the disabled switches, saved preferences and fullscreen peer focus. The same job passed the supported Openbox transitions. [Hosted compositor run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46715803430/job/142887387388)
