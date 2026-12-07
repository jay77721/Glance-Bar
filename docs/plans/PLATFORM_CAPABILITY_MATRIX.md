# Platform Capability Matrix

> The October 2026 inventory forms the baseline. The December platform runs update the media and window rows with native results. The package record identifies the tested builds. [Native package checks](https://github.com/Team-Novara/Glance-Bar/blob/2522295eb0f7680e1fbfb9ba345b0261c0c31914/docs/qa/UNIX_PACKAGE_VALIDATION.md#verified-integration-packages--2026-12-01)

**Coverage: 33 rows = 11 capabilities × 3 platforms.** The capabilities are
the full platform-relevant surface of the tree: the 9 real provider kinds
(`src/providers/core/providerManager.ts:75-83` — clipboard, download, focus,
git, media, npm, system, docker, update; developer states grouped as one
capability) plus the native shell surfaces (window policy, tray, preferences,
autostart). Gate-style consts in the tree: **exactly 4** (see the Gate const
index below; verified by exhaustive grep this compilation).

Related: [STAGE6_CROSS_PLATFORM_DESIGN.md](STAGE6_CROSS_PLATFORM_DESIGN.md),
[LINUX_FOCUS_FEASIBILITY.md](LINUX_FOCUS_FEASIBILITY.md),
[MACOS_FOCUS_FEASIBILITY.md](MACOS_FOCUS_FEASIBILITY.md),
[KNOWN_LIMITATIONS.md](../release/KNOWN_LIMITATIONS.md),
[WINDOWS_SHELL_VERIFICATION.md](../qa/WINDOWS_SHELL_VERIFICATION.md),
[PACKAGING_REHEARSAL.md](../qa/PACKAGING_REHEARSAL.md),
[GLANCE_BAR_PLAN.md](GLANCE_BAR_PLAN.md) (PR numbers).

## How to read this matrix

- **These are capability states, not claims.** A row says what the code
  implements and what evidence exists — it never says "this works on that
  platform". "Compile-time support is not feature parity; no macOS/Linux
  capability claims are made" ([KNOWN_LIMITATIONS.md](../release/KNOWN_LIMITATIONS.md) §4).
- **State vocabulary** (capability states used in the table):
  - **real (Windows-verified)** — implemented, with recorded Windows
    verification evidence; the Windows MVP evidence gaps that remain are
    named in the evidence column.
  - **real — automated coverage only** — implemented in code with automated
    test coverage, but not yet demonstrated on physical Windows hardware, a
    packaged build, or real testers ([KNOWN_LIMITATIONS.md](../release/KNOWN_LIMITATIONS.md)
    "pending evidence" definition).
  - **real (shared code path) — unverified on platform** — the capability
    ships as platform-agnostic code with no platform gate; it compiles for
    the target (CI runs Rust checks on all three OSes, KNOWN_LIMITATIONS
    §1.2/§4) but has no recorded runtime evidence on that platform.
  - **gated behind `*_VALIDATED = false`** — a complete implementation
    exists, but a module-level gate const keeps the capability reporting its
    bounded `unsupported`/stub payload exactly as before. Per the STAGE6
    rule "validate on real target hardware before changing a capability
    from unsupported to available" (STAGE6_CROSS_PLATFORM_DESIGN.md:18),
    the gate flips only together with recorded real-hardware evidence and
    the updated gate test.
  - **stub — unavailable by design** — an explicit bounded
    `unsupported`/no-op stub; no implementation, no gate. Includes the
    "honest not-implemented" family (`system.rs:222-246`) and the developer
    states with no native contract.
  - **unsupported with research** — the stub is the honest terminal state
    per a recorded feasibility verdict; reopen conditions are documented.
- **Scope notes.** `get_notification_summary` is derived from the focus read
  on every platform (`commands/focus.rs:101-123`), so it lives inside the
  focus rows. `get_app_runtime_metadata` (bounded app version / platform /
  runtime facts, `commands/diagnostics.rs:16-22`) has no platform dimension
  and no capability claim, so it is not a row. `pause/resume/cancel_download`
  belong to the downloads rows.
- **Evidence discipline.** Every citation is a tree fact: `file:line` for
  code, a docs section for recorded evidence, and a PR number from
  [GLANCE_BAR_PLAN.md](GLANCE_BAR_PLAN.md) or the git log. Where the tree
  records no PR for a piece of baseline code, that is stated rather than
  invented. Gates verified during this compilation: `cargo test
  --manifest-path src-tauri/Cargo.toml` — 97 passed / 0 failed on this
  worktree (WSL Ubuntu, Linux target), and the four gate-off contract tests
  re-run by name filter (`cargo test --manifest-path src-tauri/Cargo.toml
  gate`): `media::linux`, `media::macos`, `commands::focus::linux`, and
  `window::linux` all ok — 4 passed / 0 failed, 93 filtered.

## The matrix

| Capability | Platform | Implementation state | Gate const | Validation evidence so far | What flips it live | Citation (file / PR) |
|---|---|---|---|---|---|---|
| Media (session observation + control) | Windows | real — automated coverage only | none (Windows-first path) | AUTOMATED PASS-class coverage: Rust pipeline tests + frontend provider tests (CI green matrix incl. `cargo test` since PR #41); KNOWN_LIMITATIONS §3.4: required two-player Windows walkthrough (session replacement, timeline edge cases, per-control verification — plan Days 8-9) not run | Record the Days 8-9 Windows hardware walkthrough (KNOWN_LIMITATIONS §3.4); no code gate to flip | `src-tauri/src/media/windows.rs` (GSMTC read); `src-tauri/src/commands/media.rs:17-44` (command), `:66-87` (control), `:100-154` (actions); MTA event thread `src-tauri/src/media/mod.rs:64-157`; plan baseline "Windows GSMTC path exists" (2026-09-05 plan §2) — no PR recorded for native baseline; evidence pending per KNOWN_LIMITATIONS §3.4 |
| Media | macOS | Cross-app observation unavailable | `MACOS_MEDIA_VALIDATED = false` | Two native players each published a known title and playback state on Apple Silicon. The Glance Bar observer could see neither publisher through `MPNowPlayingInfoCenter.defaultCenter`. | Re-evaluate when a documented source can observe other processes and reliably clear their sessions. | [Two-player probe](https://github.com/Team-Novara/Glance-Bar/actions/runs/46666478815) |
| Media | Linux | Read-only in opt-in validation builds. Ordinary packages report unsupported. | `MPRIS_VALIDATED = false`. The Cargo feature `linux-mpris-validation` enables the worker for validation. | Native default-gate test and private D-Bus exercise with two VLC players cover initial state, track changes, hung players, exit and reconnection. | Verify the installed desktop with different player applications and record desktop environment, display protocol and card behavior before enabling ordinary builds. | [Linux media validation procedure](STAGE6_CROSS_PLATFORM_DESIGN.md#linux-media-observation-and-validation) |
| Focus (quiet-mode observation; control; derived notification summary) | Windows | real — automated coverage only | none (Windows-first path) | AUTOMATED coverage (frontend parser/provider/aggregation tests; plan Focus implementation checkpoint 2026-09-05); KNOWN_LIMITATIONS §3.3: exact Focus Assist fact read per Windows version + OS-version limitations are documented intentions without hardware evidence; Stop action renders only while active AND controllable | Record the Days 10-11 Windows hardware matrix (activation/completion, malformed payloads, Stop-action audit — plan Days 10-11; KNOWN_LIMITATIONS §3.3); no code gate | `src-tauri/src/commands/focus.rs:14-56` (HKCU QuietHours read), `:80-94` (control write), `:131-134` (`stop_focus_session`), `:102-123` (summary derived from focus read); 2s monitor `src-tauri/src/monitoring/mod.rs:25,59-94` (spawned `lib.rs:350`); plan baseline "Windows Focus Assist path exists" — no PR recorded for native baseline; KNOWN_LIMITATIONS §3.3 |
| Focus | macOS | unsupported with research (stub is the honest terminal state) | none — no gate named by design (verdict says the gate precondition is unmet) | Feasibility verdict recorded (PR #73): the only documented API (`INFocusStatusCenter`, macOS 12+) reports an app-relative, sharing/allow-list-dependent `isFocused` that cannot honestly fill `active`; FamilyControls exposes no focus state and is approval-gated; `~/Library/DoNotDisturb/DB/` files are undocumented, sandbox-unreachable, blind to cross-device/scheduled modes. Code is the bounded stub: `code: "unsupported"`, `controllable: false` | Reopen conditions (MACOS_FOCUS_FEASIBILITY "What would reopen the verdict"): Apple documents an aggregate focus-state read, OR a product decision to surface the app-relative fact — which requires contract renegotiation, permission prompt + usage description, Communication Notifications capability, real-hardware validation across macOS 12→current, and a `MACOS_*_VALIDATED` gate per the media pattern | Stub `src-tauri/src/commands/focus.rs:68-77` (read), `:96-99` (control error); verdict + reopen conditions `docs/plans/MACOS_FOCUS_FEASIBILITY.md` (verdict :14-17, :385-410; reopen :412-425); PR #73 |
| Focus | Linux | Read-only in opt-in validation builds. Ordinary packages report unsupported. | Cargo feature `linux-focus-validation` | The GNOME GSettings reader observed both settings on a private dconf bus. A real Tauri/WebKit run on X11 showed Focus, completion, Resident and reactivation with no timer or Stop action. The actual Plasma 6.3.6 Notifications applet and KDE inhibitor both changed the server’s published state on a private Debian 13 X11 session. Removing and restarting Plasma Shell produced unsupported and recovery without activating the missing service. Missing GNOME schema and unknown desktops reported unsupported. | Verify the GNOME Shell switch on pinned X11 and Wayland sessions and a physical KWin desktop before enabling ordinary packages. | [GNOME validation](STAGE6_CROSS_PLATFORM_DESIGN.md#linux-quiet-mode-validation) · [Plasma session and field checks](LINUX_FOCUS_FEASIBILITY.md#plasma-636-session-evidence) |
| Downloads (folder observation and control) | Windows | Read-only folder observation | Standard Windows build | On Windows Server 2022 the installed RC1 showed two simultaneous Chrome, Edge and Firefox downloads, an indeterminate count and a neutral end. Its first populated card also showed both transfers when Firefox was already downloading. The post-RC1 reader followed an OS-redirected Downloads folder in a disposable profile. | Check the installed candidate with an inaccessible Downloads directory and during a physical Windows workday. | [Frozen installer browser checks](../release/CANDIDATE_FREEZE.md#freeze-record) · [Post-RC1 known folder test](https://github.com/Team-Novara/Glance-Bar/actions/runs/46693911440/job/142808514323) |
| Downloads | macOS | Read-only Chrome and Firefox observation in validation builds | `macos-downloads-validation`. Standard builds report `unsupported`. | Intel macOS 15.7.9 and Apple Silicon macOS 15.8.2 confirmed Foundation discovery, two concurrent Chrome `.crdownload` or Firefox `.part` files, mid-transfer snapshots, unknown ends, and filesystem denial and recovery in a test directory. [Intel run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46701998567/job/142837774642) · [Apple Silicon run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46704541897/job/142846921994) | Check the packaged app’s OS privacy prompt, denied access, re-grant and return to Resident on a user desktop before broad enablement. | `src-tauri/src/monitoring/downloads.rs`, [verification procedure](../qa/TEST_STRATEGY.md#macos-download-observation) |
| Downloads | Linux | Read-only Chromium and Firefox marker observation in validation builds | `linux-downloads-validation` Cargo feature. Standard builds return `unsupported`. | Real Chromium 156 and a redirected XDG directory covered two transfers, an active startup snapshot, cancellation, successful end, access denial and recovery. The local WebKit desktop displayed the count and cleared the unconfirmed end. Hosted Firefox 160.0.1 produced two concurrent `.part` files and removed each after completion. | Validate a packaged desktop, additional browsers and real user configurations before broad enablement. | `src-tauri/src/monitoring/downloads.rs`, [replay instructions](../qa/TEST_STRATEGY.md#linux-download-observation) |
| Window policy (shadow, z-order, tool style, fullscreen avoidance) | Windows | real — automated coverage only (shell criteria 5a/5b/5c recorded PASS in the automated verification; 5d position restore IMPLEMENTED) | none (Windows-first path) | WINDOWS_SHELL_VERIFICATION.md (2026-09-05): fullscreen avoidance / lock position / always-float PASS (always-float after the `compute_overlay_policy` fix), position persistence automated evidence. Pending hardware evidence: restart/DPI/monitor-removal/two-monitor matrix (verification "Gaps documented"; KNOWN_LIMITATIONS §2.4); packaged evidence pending (§1.1/§1.2) | Record the physical Windows restart/DPI/multi-monitor matrix (KNOWN_LIMITATIONS §2.4) and packaged-build evidence; no code gate | `src-tauri/src/window/windows.rs:41-189` (Win32/DWM); policy selection `src-tauri/src/commands/window.rs:14-23`; overlay policy `src-tauri/src/commands/system.rs:57-99`; position persistence PR #36 (30-day plan checkpoint); `docs/qa/WINDOWS_SHELL_VERIFICATION.md` (summary :13-19, window :89-140, gaps :162-165); KNOWN_LIMITATIONS §2.4 |
| Window policy | macOS | Always Float uses the native window level. Foreground fullscreen observation is unavailable. | none | The macOS CI window check exercises both the native context-menu handler and the Settings command with fullscreen avoidance off. It verifies level readback and saved preferences for both directions on the same window. | Exercise toggling from Settings and the context menu, restart with a saved preference, and check interactions with other Spaces on a physical Mac. | [Native policy](../../src-tauri/src/window/macos.rs) · [Window-level check](../../src-tauri/examples/support/macos_window_check.rs) · [Stage 6 macOS shell](STAGE6_CROSS_PLATFORM_DESIGN.md#macos-window-level) |
| Window policy | Linux | Opt-in X11 stacking and fullscreen avoidance. The window and Settings menus report availability for the current session. | `linux-x11-window-validation`. Standard builds keep both controls unavailable. | Openbox/X11 honored ABOVE/BELOW against a second window and restored stacking after fullscreen. Nested Sway 1.10.1 exposed a native Wayland surface without an XID and an XWayland surface without advertised ABOVE/BELOW. On both, Resident rendered, the Xfce tray recalled the same process, and Settings disabled both controls while preserving saved preferences. | Physical X11, other Wayland compositors, multiple displays and fractional scaling remain open. | [Desktop checks](../qa/TEST_STRATEGY.md#linux-window-policy) · [Linux policy](../../src-tauri/src/window/linux.rs) |
| System performance (CPU / memory / network rates) | Windows | real — automated coverage only | none (shared implementation, no platform gate) | AUTOMATED coverage: overlay-policy truth table + network-rate unit tests (`system.rs:322-414`); frontend provider advertises `support: "available"` (`realSystemPerformanceProvider.ts:68`). Pending: Day 12 verification of CPU/memory/download/upload ranges on a Windows machine (plan Day 12); resident unavailable display refined by PR #61 | Record the Day 12 hardware ranges + packaged-soak evidence (KNOWN_LIMITATIONS §5.1); no code gate | `src-tauri/src/commands/system.rs:14-55` (command), `:104-189` (network delta sampling); PR #61 (honest resident display); 30-day plan Day 12 |
| System performance | macOS | real (shared code path) — unverified on platform | none | No platform-specific code exists and none is claimed: the sysinfo-based command compiles for macOS and CI runs `cargo test` on macOS runners (KNOWN_LIMITATIONS §1.2), but no macOS runtime evidence of any kind is recorded in the tree | Real-Mac runtime evidence (or an explicit scope decision); any future platform-specific source would follow the STAGE6 gate pattern | Same shared code as Windows row (`src-tauri/src/commands/system.rs:14-55` — no `cfg` gates); KNOWN_LIMITATIONS §4 (compile-time support is not parity) |
| System performance | Linux | real (shared code path) — unverified on platform | none | Same shared implementation; compiles and unit-tests on Linux (97/97, re-run for this matrix); no Linux desktop runtime evidence recorded | Same as macOS row | Same shared code citations; `cargo test` 97/97 re-run for this matrix (WSL Ubuntu) |
| Tray (icon, click toggle, menu, i18n labels) | Windows | real — automated coverage only | none (shared Tauri implementation) | WINDOWS_SHELL_VERIFICATION: tray icon / click toggle / context menu PASS (code-level). Labels fixed to English + tooltip `Glance Bar` (PR #44), menu + in-window context menu follow the `language` preference (PRs #52, #53; KNOWN_LIMITATIONS §6). Pending: close-to-tray / toggle / menu after launch from an installed app and Explorer-restart recovery on physical Windows (KNOWN_LIMITATIONS §2.1); packaged evidence pending | Record the §2.1 tray-recovery matrix on physical + packaged Windows; no code gate | `src-tauri/src/tray.rs:22-53` (bounded label tables; ID/menu consts); attach at `lib.rs:322`; `docs/qa/WINDOWS_SHELL_VERIFICATION.md` tray section :48-65; PRs #44, #52, #53 (GLANCE_BAR_PLAN checkpoints; KNOWN_LIMITATIONS §6); KNOWN_LIMITATIONS §2.1 |
| Tray | macOS | Menu-bar interaction and Finder recall verified on hosted Apple Silicon | Standard macOS build | On macOS 15 the installed app exposed its own menu-bar item. A click hid the compact window. Reopening through Finder restored the window in the same process. | Exercise menu-bar recall after login and across physical displays and Spaces. | [Installed archive and checksum](../qa/UNIX_PACKAGE_VALIDATION.md#verified-integration-packages--2026-12-01) · [Native replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46681916617/job/142765302435) |
| Tray | Linux | Native menu recall and Settings verified across Xfce/X11 tray host restarts | none | The standard .deb installed and launched through its desktop entry on Ubuntu 24.04. Its archived payload on Xfce 4.20.4 registered an Ayatana StatusNotifier item. After two close-to-tray actions, the panel’s native menu restored the original PID and X11 window, with Resident and Settings observed through WebKit. The hosted Xfce 4.18.4 replacement panel and watcher both reacquired their D-Bus services and restored those views on the original PID and XID. | Check native Wayland and other panel hosts and menu language changes on a physical desktop. | [Package evidence and tray procedure](../qa/UNIX_PACKAGE_VALIDATION.md#linux-tray-recall) |
| Preferences (persistence + settings propagation) | Windows | real — automated coverage only | none (shared implementation) | WINDOWS_SHELL_VERIFICATION: persist / load / toggle honoring PASS (code-level); automated round-trip tests incl. legacy + malformed JSON (`preferences.rs:76-152`); restart persistence after a full app restart on real hardware still pending (KNOWN_LIMITATIONS §2.3); packaged evidence pending | Record the §2.3 restart-persistence matrix; no code gate | `src-tauri/src/preferences.rs:13-59` (JSON in `app_config_dir`), load at `lib.rs:320`; `language` field + tray rebuild propagation `src-tauri/src/commands/window.rs:365-397`; `docs/qa/WINDOWS_SHELL_VERIFICATION.md` preferences :69-86; KNOWN_LIMITATIONS §2.3; PR #52 (language field) |
| Preferences | macOS | real (shared code path) — unverified on platform | none | Same platform-agnostic persistence; CI compiles/tests it for macOS; no macOS runtime evidence recorded | Real-Mac runtime evidence | Same shared code as Windows row; KNOWN_LIMITATIONS §4 |
| Preferences | Linux | Language and Lock Position restored across a full packaged Linux relaunch on Xfce/X11 | none | Ubuntu 24.04 installed the standard Debian package with APT. Xfce 4.18.4 and 4.20.4 sessions ran the same package under Openbox/X11. WebKit Settings, the native tray labels and the bar context menu reflected the selected language. After Quit, a new process restored Chinese and the checked lock. Toggling the lock from the native menu updated WebKit and the saved preference. | Exercise other compositors and physical desktops. | [Package preference check](../qa/UNIX_PACKAGE_VALIDATION.md#linux-preference-persistence) |
| Clipboard (copy notice and write command) | Windows | Copy notice verified on installed RC1, Windows Server 2022 x64 | none | The first populated WebView2 sample showed Resident with text already on the clipboard. A new copy showed “Copied.” Recopying the same text renewed the notice and Resident returned after 5.343 seconds. Clearing the clipboard and copying an image stayed silent. The fixture URL was absent from sampled accessible names, help text and values. | Repeat on a physical Windows desktop. The separate clipboard write command still needs installed verification. | [Installed Windows job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46725286649/job/142921421314) · [Timing and installer receipt](https://github.com/Team-Novara/Glance-Bar/actions/runs/46725286649/artifacts/15530375954) |
| Clipboard | macOS | real (shared code path) — unverified on platform | none | The shared monitor compares a process-local keyed fingerprint of nonempty text. Recopying identical text is indistinguishable until the monitor observes different content or an empty/non-text clipboard. | Exercise text changes, clears and expiry on a Mac desktop. | `src-tauri/src/monitoring/clipboard.rs`, `src/providers/impl/real/realClipboardProvider.ts` |
| Clipboard | Linux | real — verified on Ubuntu 24.04 X11 with the standard x64 package | none | Existing clipboard text stayed silent at launch. New text showed Copied, a second change renewed it, and the desktop returned to Resident after about five seconds. Copying identical text again stayed silent until an observed clear. A bitmap produced no additional event. All three native events contained only a numeric `copiedAt`. | Native Wayland clipboard behavior and the separate clipboard write command remain open. | [Installed Ubuntu receipt](https://github.com/Team-Novara/Glance-Bar/actions/runs/46819448113/job/143249211584) · [Reproduction and scope](../qa/UNIX_PACKAGE_VALIDATION.md#linux-clipboard-notices) |
| Autostart (start at login) | Windows | real — automated coverage only | none (desktop-target command, no per-OS gate) | AUTOMATED coverage: commands delegate to `tauri_plugin_autostart` with failure mapped to bounded errors (`system.rs:194-218`); WINDOWS_SHELL_VERIFICATION autostart PASS (code-level, :143-149). Pending: `Start with Windows` registration surviving reboot and launching the app on physical Windows (KNOWN_LIMITATIONS §2.2); packaged evidence pending | Record the §2.2 reboot-survival matrix; no code gate | `src-tauri/src/commands/system.rs:194-218`; plugin init `lib.rs:315-318`; `docs/qa/WINDOWS_SHELL_VERIFICATION.md` autostart :143-149; KNOWN_LIMITATIONS §2.2 |
| Autostart | macOS | Hidden launch with the login argument verified on hosted Apple Silicon | Standard macOS build | Launching the installed app with `--minimized` kept the bar hidden. A Finder reopen made the same process visible. | Enable Start at Login through Settings and verify the registered item starts the app hidden after a real logout or reboot. | [Implementation](https://github.com/Team-Novara/Glance-Bar/pull/129) · [Installed login-argument replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46681916617/job/142765302435) |
| Autostart | Linux | XDG registration, hidden launch and tray recall verified on Xfce/X11 | none | WebKit Settings created the XDG login entry. A fresh Xfce Session 4.20.2 launched the app hidden with `--minimized`. The tray recalled that PID and Settings removed the entry. A second fresh session stayed clear of the app during the ten-second check. | Verify an actual display-manager login after reboot on supported physical desktops and native Wayland sessions. | [XDG registration and startup check](../qa/UNIX_PACKAGE_VALIDATION.md#linux-start-at-login) |
| Developer states (npm / git / docker) | Windows | stub — unavailable by design (no native contract) | none | All three providers are registered in the production composition (`providerManager.ts:75-83`) and advertise `support: "unsupported"` (`realNpmProvider.ts:99`, `realGitProvider.ts:77`, `realDockerProvider.ts:95`); status checks report honest `not-implemented` unavailable results, they emit no events, and they never activate the developer card; aggregation refuses developer state from any event without an explicitly available native source (KNOWN_LIMITATIONS §3.5). PR #59 removed the earlier fabricated Stage 6 stubs | A native Tauri shell bridge (read `package.json`, run `git status`, run `docker ps`) must exist and prove availability before the developer card can render (KNOWN_LIMITATIONS §3.5); then the STAGE6 gate pattern | `src/providers/core/providerManager.ts:75-83`; `src/providers/impl/real/realNpmProvider.ts:99`, `realGitProvider.ts:77`, `realDockerProvider.ts:95`; KNOWN_LIMITATIONS §3.5; PR #59 |
| Developer states (npm / git / docker) | macOS | stub — unavailable by design (no native contract) | none | Identical to the Windows row: the absence is platform-agnostic — there is no native shell bridge on any OS, so the honest state is the same not-implemented result everywhere | Same as Windows row (native contract first; platform work only after) | Same citations as Windows row; KNOWN_LIMITATIONS §3.5 |
| Developer states (npm / git / docker) | Linux | stub — unavailable by design (no native contract) | none | Identical to the Windows row; the deb (PR #66) contains the same binary with the same not-implemented reporting, and it was never installed/launched | Same as Windows row | Same citations as Windows row; PACKAGING_REHEARSAL not-covered list |
| Update install & notification actions (`install_update`, `dismiss_notification`) | Windows | unsupported | none | The production update provider publishes no events. The showcase Update replay is a mock. Both native commands return `success: false`, and the UI reports failure when an action fails or its runtime is unavailable. | Implement and validate native observation and control before reporting support. | `src/providers/impl/real/realUpdateProvider.ts`, `src/providers/impl/mock/mockUpdateProvider.ts`, `src-tauri/src/commands/system.rs` |
| Update install & notification actions | macOS | stub — unavailable by design | none | Same provider and same native stubs on every target (no `cfg` gates; CI compiles them for macOS); no macOS evidence of any kind | Same as Windows row | Same citations as Windows row; KNOWN_LIMITATIONS §4 |
| Update install & notification actions | Linux | stub — unavailable by design | none | Same as macOS row; deb never installed/launched (PACKAGING_REHEARSAL) | Same as Windows row | Same citations as Windows row; PACKAGING_REHEARSAL not-covered list |

## Gate const index

Exhaustive search for gate-style consts (Rust: `grep -rn 'VALIDATED\|const
[A-Z_]*: bool = false' src-tauri/src --include='*.rs'`; TypeScript:
`grep -rn 'VALIDATED' src --include='*.ts' --include='*.tsx'`, no matches —
both run during this compilation) finds **exactly four**, one per gated row
above:

| Gate const | File:line | Capability × platform row | Gate-off contract test |
|---|---|---|---|
| `MPRIS_VALIDATED` | `src-tauri/src/media/linux.rs` | Media × Linux | `ordinary_build_starts_no_worker_and_returns_unsupported` and `gate_keeps_the_capability_unsupported_by_default` |
| `MACOS_MEDIA_VALIDATED` | `src-tauri/src/media/macos.rs:62` | Media × macOS | `media::macos::tests::gate_keeps_the_capability_unsupported_by_default` (`media/macos.rs:413-433`; passed this compilation) |
| `linux-focus-validation` (Cargo feature, off by default) | `src-tauri/src/commands/focus/linux.rs` | Focus × Linux | `gate_keeps_the_capability_unsupported_by_default` and `scripts/test-linux-focus.sh` |
| `LINUX_WINDOW_VALIDATED` | `src-tauri/src/window/linux.rs` | Window policy × Linux | `only_validation_builds_enable_ewmh` and `wayland_or_handleless_sessions_do_nothing` |

Documented **non-const** gate decisions, so the index is complete:

- **macOS focus names no gate by design** — the feasibility verdict's
  condition for naming one is unmet (MACOS_FOCUS_FEASIBILITY.md "Verdict",
  "no `MACOS_FOCUS_VALIDATED` gate is named").
- **Frontend platform-support detectors act as capability gates** without
  being consts: `getFocusAssistMonitorSupport` (`src/runtime/system/systemMonitorRuntime.ts:107-115`)
  and `getDownloadMonitorSupport` (`:263-271`) are Windows-only detectors
  (`/Win/` on `navigator.platform`), so the focus and download providers
  advertise `unsupported` off-Windows regardless of backend state. Media
  (`realMediaSessionProvider.ts:75`) and clipboard
  (`realClipboardProvider.ts`) advertise `available` unconditionally and
  rely on the backend's bounded payloads.

## Maintenance rule

Update this matrix **in the same PR that changes a gate const, names a new
gate, or lands validation evidence** — mirroring the maintenance rules of
[STAGE6_CROSS_PLATFORM_DESIGN.md](STAGE6_CROSS_PLATFORM_DESIGN.md) (flip a
gate only together with recorded real-hardware evidence and the updated gate
test) and [KNOWN_LIMITATIONS.md](../release/KNOWN_LIMITATIONS.md) (update in
the same change that records new evidence). When a gate flips: change the
state to the verified form, move the evidence citation into the "Validation
evidence so far" column with the PR number, and empty the "What flips it
live" cell into the next concrete open step. When a capability is added,
renamed, or removed in code, add or retire its rows in the same change and
re-check the gate const index. Never mark a row with evidence this
repository does not record; if a fact is not in the tree, write `unknown`
rather than a plausible guess.
