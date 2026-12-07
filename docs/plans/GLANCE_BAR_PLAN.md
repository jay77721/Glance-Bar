# Glance Bar Unified Plan

## Active execution plan — 2026-12-02

At the December baseline, production emitted 30 simulated update events in one minute. Native download observations reached the bus without changing the visible card, and selecting Media in Settings left Resident on screen. The following changes have regression coverage through the desktop route.

Windows RC1 is in the field-validation stage. Linux and macOS have independent development and package checks. Three Windows testers and desktop sessions on the target configurations are still needed. The September plan defines the Windows scenarios and release criteria. [Windows MVP validation reference](2026-09-05_WINDOWS_MVP_30_DAY_EXECUTION_PLAN.md)

### Completed desktop work

| Change | Implemented behavior | Evidence |
| --- | --- | --- |
| Production events | The unsupported update provider stays quiet in production. The simulation runs in the showcase. Unimplemented install-update and dismiss-notification commands return failure. | [PR #110](https://github.com/Team-Novara/Glance-Bar/pull/110) |
| Download card | The desktop consumes the complete active bus snapshot. Two downloads show a count and indeterminate progress. An unconfirmed end clears after eight seconds, including when no new events arrive. | [PR #112](https://github.com/Team-Novara/Glance-Bar/pull/112) |
| Manual selection | Selecting a card displays it immediately and pins it for 20 seconds. The scheduler resumes automatic priority at the deadline. Ending a media session clears stale state. | [PR #113](https://github.com/Team-Novara/Glance-Bar/pull/113) |
| Clipboard | The native monitor keeps the startup baseline silent. A new text observation sends only the copy timestamp and renews a five-second “Copied” notice. | [PR #114](https://github.com/Team-Novara/Glance-Bar/pull/114) |
| Native Settings | Tray and context-menu commands open Settings. The status selector updates the bar, and closing Settings restores its compact size. | [PR #115](https://github.com/Team-Novara/Glance-Bar/pull/115) |

Hosted builds run the twelve release checks before building the Windows x64 NSIS installer from the same commit. The freeze record holds the build identity and checksum. The next release decision depends on physical Windows sessions and tester reports for that installer. [Packaging workflow](https://github.com/Team-Novara/Glance-Bar/pull/111) · [Candidate freeze](../release/CANDIDATE_FREEZE.md#freeze-record)

### Windows candidate and physical verification

1. **Installer built.** The annotated [`candidate/v1.0.0-rc1`](https://github.com/Team-Novara/Glance-Bar/tree/candidate/v1.0.0-rc1) tag identifies the commit that passed all 12 release checks. The hosted Windows build produced the x64 NSIS installer. [Build, checksum and gate logs](../release/CANDIDATE_FREEZE.md#freeze-record)
2. **Verify the installed app.** On Windows Server 2022, the frozen RC1 showed two real downloads in Chrome, Edge and stock Firefox. When Firefox was downloading before Glance Bar launched, its first populated card showed both transfers. The installed card also switched from Chrome to Edge and back, and its Pause and Resume actions controlled Chrome. The development installer passed per-action availability checks. The controlled QuietHours fixture also exercised Stop and timed completion on the installed RC1. The verified two-hour hosted session is recorded below. Verify the Windows Settings mapping, player behavior with real audio output, and the remaining physical shell scenarios. [Browser evidence](../release/CANDIDATE_FREEZE.md#freeze-record) · [Startup test](https://github.com/Team-Novara/Glance-Bar/actions/runs/46698069350/job/142823533585) · [Installed media check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711178092/job/142870758957) · [MVP scenario matrix](../product/MVP_SCENARIO_MATRIX.md)
3. **Use it for a workday.** Check tray recall after closing the window and restarting Explorer, autostart after reboot, fullscreen avoidance, position after restart, DPI and monitor changes, and uninstall. Record unavailable configurations. Run the installed candidate for six hours, recording CPU and memory at the start, midpoint and end, plus unexpected card transitions or recovery failures. [Windows shell checklist](../qa/WINDOWS_SHELL_VERIFICATION.md)
4. **Decide on limited release.** Collect one guided and one normal-work session from each of at least three testers. Record `EXTEND` for missing evidence and `NO-GO` for blockers such as an open P0. Each P0/P1 fix gets a regression test, a repeat of the affected scenario and a two-hour soak. Record `GO` only when all release criteria are met for the same candidate. [Tester checklist](../release/TESTER_CHECKLIST.md) · [Release decision](../release/RELEASE_DECISION_TEMPLATE.md)

### Linux and macOS · in parallel with Windows self-testing

Development and hosted validation on Linux and macOS can proceed while Windows RC1 is in field testing. Each package is tied to a commit. Record the OS, architecture, window system, observed behavior and remaining physical checks for that package. [Native package checks](../qa/UNIX_PACKAGE_VALIDATION.md) · [Platform capability matrix](PLATFORM_CAPABILITY_MATRIX.md)

On Ubuntu 24.04 x64, the installed opt-in MPRIS package from `cf95fa3` launched from its desktop entry, showed a real VLC track and artist without transport controls, returned to Resident for ten seconds after VLC exited, and passed package removal. The standard Linux package passed its own launch and removal job. A replay of the same Apple Silicon archive confirmed menu-bar interaction, hidden login launch and same-process Finder recall. [Installed Apple Silicon replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46681916617/job/142765302435) · [Linux MPRIS check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/job/142749507700) · [Standard Linux check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/job/142749507800)

The visible media artist is now available to screen readers. macOS PR checks run on the Apple Silicon packaging image, with coverage on the latest hosted macOS image retained on pushes to `main`. [PR #127](https://github.com/Team-Novara/Glance-Bar/pull/127) · [PR #128](https://github.com/Team-Novara/Glance-Bar/pull/128)

### Cross-platform delivery queue

This checkpoint covers `main` through `b9cd111` on 2 December 2026 at 05:40 UTC. Resume open tasks against the Secretary’s latest record and the linked package or PR. [Reviewed revision](https://github.com/Team-Novara/Glance-Bar/commit/b9cd111) · [CXWorkflow handoff](../../AGENTS.md#resuming-cxworkflow-development)

| Task ID | Checkpoint | Observable acceptance |
| --- | --- | --- |
| `linux-x11-policy` | Merged at `0200d16` and tested on Openbox | A real X11 peer entered and left fullscreen. Settings changed stacking and persisted Always Float. Repeat on a physical desktop. The Sway follow-up below distinguishes native Wayland from XWayland. [PR #131](https://github.com/Team-Novara/Glance-Bar/pull/131) |
| `linux-focus-validation` | Merged for opt-in builds | Actual GNOME GSettings changes drove the read-only Focus card and its return to Resident. A virtual KDE Plasma session also verified notification inhibition, a read-only card and recovery through the real applet. KDE Plasma 6.3.6 recovered after its notification service disappeared and restarted. Physical GNOME and KDE sessions remain open. [KDE follow-up](https://github.com/Team-Novara/Glance-Bar/pull/152) · [PR #130](https://github.com/Team-Novara/Glance-Bar/pull/130) |
| `linux-downloads` | Merged at `f9e8cd8` for opt-in builds | The configured XDG Downloads directory is observed through regular Chromium `.crdownload` and Firefox `.part` files. Both browsers passed concurrent transfers, startup counts, a neutral end, directory loss and recovery. The standard build reports unsupported. [Hosted native run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46683108178/job/142769598773) · [Local desktop and browser verification](../qa/TEST_STRATEGY.md#linux-download-observation) |
| `macos-shell` | Merged at `b821708` and tested on Apple Silicon | Menu and Settings each toggled the live window level on and off with fullscreen avoidance disabled. All four transitions persisted their preference. Physical Spaces and fullscreen remain open. [Native window test](https://github.com/Team-Novara/Glance-Bar/actions/runs/46693816728/job/142808174075) · [PR #122](https://github.com/Team-Novara/Glance-Bar/pull/122) |
| `macos-tray-recall` | Installed archive verified on Apple Silicon | The installed arm64 app launched hidden, reopened through Finder in the same process and responded to a real menu-bar click. Repeat after physical login and monitor changes. [Archive replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46681916617/job/142765302435) |
| `linux-desktop` / `macos-desktop` | Planned · physical desktops | On physical hardware, exercise Linux tray recall and MPRIS track changes and player exit with two players. The hosted Ubuntu package results appear below. On a Mac, check launch, menu-bar recall, saved preferences after restart and public media observation with two external players. Record each tested configuration and fallback before changing advertised support. [Platform checklists](STAGE6_CROSS_PLATFORM_DESIGN.md) |
| `windows-known-downloads` | Merged in #136 and verified on hosted Windows | The Windows Shell redirected the Downloads known folder in a disposable profile. Only transfers in the redirected folder contributed to the count. The test restored and checked its original location. [PR #136](https://github.com/Team-Novara/Glance-Bar/pull/136) |
| `macos-download-observation` | Merged in #137 and verified natively on Intel and Apple Silicon | Chrome and Firefox each produced two concurrent markers in the Foundation Downloads directory. The final disappearance had an unknown outcome and another transfer recovered. The installed Apple Silicon card also showed both browsers through Accessibility on macOS 15 and 26. PR #150 tracks that package check. Verify the privacy prompt, denial and re-grant on a user Mac. [Installed replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46722686824/job/142912090818) · [Package PR](https://github.com/Team-Novara/Glance-Bar/pull/150) · [Intel run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46701998567/job/142837774642) · [Apple Silicon run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46704541897/job/142846921994) · [Verification procedure](../qa/TEST_STRATEGY.md#macos-download-observation) |
| `linux-desktop-preview` | Merged in #135 and verified on Ubuntu 24.04 x64 | APT installed the four-feature opt-in preview built at `1daf21c`. The installed bar showed VLC track changes and player handoff, GNOME quiet mode, and Chromium downloads through their neutral end. Openbox stacking and fullscreen checks passed. Purge removed the package record, executable and launcher. The standard package keeps its existing capability defaults. [Install and purge](https://github.com/Team-Novara/Glance-Bar/actions/runs/46725174510/job/142921025234) · [Preview package and checksum](https://github.com/Team-Novara/Glance-Bar/actions/runs/46725174510/artifacts/15530655783) |
| `windows-firefox-downloads` / `windows-downloads-at-launch` | Merged and verified on frozen RC1 | The installed card showed an indeterminate count during two Firefox downloads and returned to Resident after a neutral ending. Starting RC1 during those transfers also passed. Frozen RC1 also showed a neutral end after a real Chrome cancellation. [Firefox](https://github.com/Team-Novara/Glance-Bar/pull/138) · [Startup](https://github.com/Team-Novara/Glance-Bar/pull/143) · [Cancellation](https://github.com/Team-Novara/Glance-Bar/pull/146) |
| `linux-tray-recall` / `linux-login-shell` | Xfce tray and start-at-login merged and verified on Ubuntu | The standard package reopened Resident and Settings in the same process through the Xfce panel. With Start at Login enabled, a fresh Xfce session started the bar hidden and tray recall restored it. Disabling registration kept it from starting in the next session. Exercise a physical display-manager login and reboot. [Tray](https://github.com/Team-Novara/Glance-Bar/pull/141) · [Login](https://github.com/Team-Novara/Glance-Bar/pull/144) |
| `installed-mpris-handoff` | Merged and verified on the published Ubuntu preview | Two independent VLC processes published tagged tracks. The installed app showed a track change, switched to the remaining player when the selected one exited, and returned to Resident for ten seconds when both closed. Each visible card exposed the expected artist and no transport buttons. [Installed replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46710063002/job/142866765989) · [PR #154](https://github.com/Team-Novara/Glance-Bar/pull/154) |
| `windows-media-players` / `windows-media-actions` | Merged in #155 and #160 and verified on development installers | RC1 followed Chrome, Edge and then Chrome again. Pause and Resume worked. After both players exited, the bar stayed on Resident for 25 seconds. Windows reported both skips unavailable for Chrome while RC1 enabled both. The development installer omitted both unavailable skip controls, rejected the same commands through the native API, and retained working Pause and Play. The native bridge now preserves interleaved status and control requests. Physical audio-output and player-specific skip checks remain open. [Interleaved native requests](https://github.com/Team-Novara/Glance-Bar/pull/160) · [Development installer test](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711233562/job/142870961625) · [Installed media check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711178092/job/142870758957) · [Per-action fix](https://github.com/Team-Novara/Glance-Bar/pull/155) |
| `linux-wayland-desktop` / `linux-tray-host-restart` | Merged in #156 and #165 and tested on virtual desktops | On the #156 build, Sway native Wayland and XWayland both recalled the same app and disabled unsupported overlay controls. The earlier `47cc976` preview displayed those controls on Sway. Openbox retained its working controls. On Xfce, restarting the panel and its watcher preserved the original app process and tray actions. Physical monitors remain open. [Compositor proof](https://github.com/Team-Novara/Glance-Bar/actions/runs/46715803430/job/142887387388) · [Tray restart](https://github.com/Team-Novara/Glance-Bar/pull/165) |
| Desktop keyboard recall | Merged and verified on installed Linux and Windows development packages | With Openbox, the registered shortcut recalled the same window. With Space unavailable, the app still launched and the tray remained usable. On Windows Server 2022, F8 left the app hidden and Alt+Shift+Space recalled Resident in the original window and process. [Windows job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46717944178/job/142919595329) · [Linux package](https://github.com/Team-Novara/Glance-Bar/pull/157) · [Windows installer](https://github.com/Team-Novara/Glance-Bar/pull/159) |
| `macos-position-recovery` | Installed Intel and Apple Silicon recovery verified after #162 | An archived arm64 build opened at x=4200 on a 1024-point desktop. With the fix, both architectures restored the entire bar after a synthetic missing-display configuration. Fresh AppKit processes measured the usable height changing from 677 to 675 and back during launch, while the original observer retained 677. With the hosted Dock size fixed, two Apple Silicon trials restored and saved the 303 × 64 bar at (721, 175) inside the 1024 × 693 work area, including hidden cold launch and same-process Finder recall. Verify physical display unplugging and mixed-DPI configurations on hardware. [Intel package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46724348972/job/142918058739) · [Live work-area measurements](https://github.com/Team-Novara/Glance-Bar/actions/runs/46819607170/job/143249745383) · [Apple Silicon package and Dock restoration](https://github.com/Team-Novara/Glance-Bar/actions/runs/46820310438/job/143252094890) · [Position recovery](https://github.com/Team-Novara/Glance-Bar/pull/162) |
| Download language and accessible feedback | All three behaviors merged and independently tested | Switching language updates a native transfer already in progress. The source badge is exposed once per card. A denied login change keeps the switch state and announces a localized retry message. [Live download language](https://github.com/Team-Novara/Glance-Bar/pull/147) · [Source badges](https://github.com/Team-Novara/Glance-Bar/pull/148) · [Login feedback](https://github.com/Team-Novara/Glance-Bar/pull/163) |
| `windows-installed-focus` | Frozen RC1 and read-only development installer verified | On RC1, Stop cleared the controlled QuietHours registry value and Resident returned after 8.273 seconds. With write access denied, the development installer showed Focus without Stop. An external end restored Resident after 8.916 seconds. Verify a user changing Windows Settings on physical Windows 10 and 11. [Frozen RC1](https://github.com/Team-Novara/Glance-Bar/actions/runs/46718737534/job/142897957594) · [Read-only installer](https://github.com/Team-Novara/Glance-Bar/actions/runs/46724234809/job/142917639543) |
| `windows-hosted-soak` | Two-hour installed RC1 run passed on Windows Server 2022 | The same process (PID 1448) remained observable for 7,200.41 seconds across 26 samples. The receipt records host CPU time and host and WebView2 working sets and private bytes. Chrome showed two active downloads and returned to Resident at the start and midpoint. Uninstall completed with the app running. [Hosted job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46720681545/job/142904938774) · [Timed samples and browser receipts](https://github.com/Team-Novara/Glance-Bar/actions/runs/46720681545/artifacts/15537918359) |
| `windows-installed-clipboard` | Installed frozen RC1 verified in #167 | Prelaunch text stayed silent. Copying the same text twice renewed the notice, and clearing the clipboard or copying a bitmap stayed silent. The receipt retained timing and installer identity. [Clipboard walkthrough](https://github.com/Team-Novara/Glance-Bar/pull/167) |
| Linux saved preferences | Installed package verified and merged in #168 | The standard Ubuntu package retained language and Lock Position after a tray quit and desktop-entry relaunch into a new process on X11. Physical login, multi-display and native Wayland sessions still need verification. [Installed package test](https://github.com/Team-Novara/Glance-Bar/actions/runs/46726157882/job/142924597524) |
| `windows-selftest` | Planned · physical Windows | Complete the scenario and shell matrices on the frozen RC1, then record a six-hour workday with CPU, memory, tray recovery and unexpected transitions. [Windows shell checklist](../qa/WINDOWS_SHELL_VERIFICATION.md) |
| `tester-sessions` | Planned · field reports | Collect a guided session and a normal-work session from each of three testers on the same RC. Review the evidence and unresolved issues before sign-off. [Release decision](../release/RELEASE_DECISION_TEMPLATE.md) |

## Product direction

Glance Bar is a compact, privacy-safe desktop status hub. It selects one clear status presentation from provider events and runtime facts, while keeping source collection outside the UI.

## Current baseline

- Desktop product surface: `src/features/desktop/`; showcase and QA surface: `src/features/showcase/`.
- Status path: `Provider -> HubEventBus -> aggregation -> resolver/scheduler -> UI`.
- Provider registry contains 9 real providers and 4 mock providers; the production desktop composition explicitly starts real providers only, while mocks remain showcase fixtures.
- Scheduler: pure policy in `src/state/desktopStatusScheduler.ts` and stateful service in `src/runtime/scheduler/schedulerService.ts`.
- Native shell: commands are split under `src-tauri/src/commands/`; `lib.rs` is application assembly.
- At `3af75ae`, all 1,015 Vitest tests across 59 files passed, along with typecheck, lint, format check and the frontend production build. The October checkpoints below record earlier Rust and release-precheck results.

## Historical closeout checkpoint — 2026-09-05

- The Download Provider truthfulness work, runtime lifecycle hardening, privacy-safe diagnostics, tray preference fixes, and production-composition QA are merged on `main` through PRs #32–#39.
- PR #39 adds an executable guard that the `/desktop` path uses `{ realProviders: true, mockProviders: false }` and that Showcase fixtures do not cross the route boundary.
- Local `npm run qa`, typecheck, and lint are green; the post-merge `main` CI run is green across Node 20/22, Vite build, TypeScript, ESLint, and Rust on Ubuntu, macOS, and Windows.
- Development paused at this checkpoint with Windows packaging, shell verification, the workday soak and tester evidence still outstanding.

## Historical development checkpoint — 2026-10-24 and subsequent patrols

The 2026-09-05 evidence window lapsed with the hardware-dependent items still open, so development resumed on the code-and-documentation tracks that do not require physical Windows evidence. Merged on `main` through PRs #41–#46 at `27dc8f0`:

- **#41 — CI now runs `cargo test`** in the Rust job; the 22 then-existing Rust unit tests had never been executed by CI.
- **#42 — Gate D preparation documents** exist under `docs/release/` (known limitations, tester guide, tester checklist, release decision template). They are drafts that describe preparation state, not release evidence; every unverified item is explicitly marked pending evidence.
- **#43/#46 — Linux warning hygiene**: zero unused-import warnings in `commands/`, zero dead-code warnings in `window/` and `monitoring/` on the Linux target (platform items are cfg-gated, not deleted; unit tests keep compiling on Linux via `cfg(any(windows, test))`).
- **#44 — Tray honesty fix**: tray menu labels are English and the tooltip reads `Glance Bar` (was a legacy product name). Full tray-menu i18n that follows the in-app language switch remains a backlog item recorded in `docs/release/KNOWN_LIMITATIONS.md` §6.
- **#45 — Gated Linux MPRIS observation**: `media/linux.rs` now contains a complete MPRIS (zbus 5 blocking) observation implementation with 18 pure-logic unit tests, gated behind `MPRIS_VALIDATED = false` per the STAGE6 rule — the Linux media capability still reports `unsupported` until real-desktop validation (multi-player behavior, connection rebuild, hung-player timeout bound). Remaining validation work and the not-yet-wired Linux event path are listed in the STAGE6 checkpoint section.

Verification snapshot at `27dc8f0` (run in WSL Ubuntu, plus a green CI matrix on every PR): typecheck, lint, and build pass; Vitest 58 files / 919 tests pass; `cargo check`, `cargo fmt -- --check`, and CI-level clippy pass; Rust unit tests 40/40 (22 → 40 with the MPRIS tests). Remaining clippy dead-code warnings are confined to `src/media/**` (platform-dispatch constants and the macOS/Windows provider types) and are the next hygiene item.

Open items are unchanged in kind: physical Windows packaging/install, tray recovery, autostart, restart, DPI/multi-monitor, uninstall, workday soak, and three-tester evidence remain open before the Gate D limited-release decision; MPRIS real-desktop validation precedes any Linux availability claim; tray-menu i18n and the `media/` dead-code warnings are tracked follow-ups.

### Same-day continuation — PRs #48–#54 at `3f2c0eb`

- **#48 — media dead-code cleared**: the crate now has zero dead-code warnings on the Linux target (22 at session start). The macOS provider was rewired into real use instead of deleted, keeping the next platform capability coherent.
- **#49 — i18n locale key parity**: zh-CN gained the two keys missing against en (`media.progressUnknown`, `download.progressUnknown`); deterministic direct-JSON comparison shows 178/178 keys both locales.
- **#50 — contributor docs gates aligned** with what CI enforces (fmt, test, prettier added to AGENTS.md / CONTRIBUTING.md).
- **#51 — whole-tree prettier + CI Prettier gate**: `npm run format:check` is green and now enforced in CI. One semantic hazard found and fixed en route: prettier-plugin-tailwindcss strips the interpolated leading space inside template-literal class names; conditional class names are now built with array `.filter(Boolean).join(" ")`.
- **#52 — tray menu follows the app language**: preferences gained a backward-compatible `language` field (`AppLanguage`, en/zh-CN, English fallback), tray labels live in a bounded in-Rust table, and the menu rebuilds through the existing preference propagation path. Frontend persists the choice on switch and initializes i18next from it at startup. Hardware verification remains pending evidence.
- **#53 — the in-window right-click context menu follows the same language preference** (7-row bilingual label table, cached menu rebuilt through the same propagation path; check states preserved).
- **#54 — gated macOS media observation**: mirrors the Linux MPRIS honesty pattern — `MACOS_MEDIA_VALIDATED = false` returns the identical bounded unsupported payload; a pure mapping layer (13 unit tests) compiles and runs on Linux, the objc2/MPNowPlayingInfoCenter path is cfg-gated and its first real macOS compile happened in this PR's CI matrix. Whether MPNowPlayingInfoCenter exposes system-aggregated info to an observer process is the documented open question for real-Mac validation.

Verification snapshot at `3f2c0eb` (WSL Ubuntu; green CI matrix on every PR): typecheck, lint, format:check, and build pass; Vitest 59 files / 926 tests; `npm run qa` — including the Showcase interaction journey under real Chromium — passes end-to-end for the first time this session; `cargo check`, `cargo fmt -- --check`, CI-level clippy, and `cargo test` 65/65 pass with zero dead-code warnings on the Linux target.

### Same-day continuation — PRs #56–#59 at `a990f18`

- **#56 — typed NSNumber bindings** for the macOS media number extraction (the `NSValue` feature; msg_send probing removed; semantics preserved, integer truncation deliberately avoided).
- **#57 — browser smoke journey for `/desktop`** (`qa:desktop:interactions`): genuine no-Tauri preview, console/page-error guards, mock-boundary assertions. Writing it surfaced the next item.
- **#59 — developer provider honesty restored (P1-severity fix)**: the npm/git/docker "real" providers were unconditional Stage 6 stubs returning fabricated data (`available: true`, "npm scripts 1 running") labeled `native` — in a plain browser and therefore in the packaged app too. They now report `not-implemented`, emit nothing, and never activate the developer card; aggregation derives `native` quality only from explicitly available events; the browser journey is re-grounded to the truthful rendering (resident fallback, source honestly labeled Unavailable). KNOWN_LIMITATIONS gained section 3.5 recording the not-implemented state until a real native contract exists.
- **#58 — showcase journey process hygiene**: the QA script no longer leaks an orphaned Vite process group in WSL (detached spawn + group kill + bounded reap-wait), and two real flake paths (networkidle stall, storage-denied init script) are hardened.

Verification snapshot at `a990f18`: same gates as above, all green — both browser journeys run for real (desktop + showcase), Vitest 59 files / 926 tests, Rust 65/65. Known follow-up recorded by #59: the resident fallback card still displays placeholder metric values (honestly labeled Unavailable) — display refinement pending.

### Same-day continuation — PRs #61–#64 at `9ed86e0`

- **#61 — resident unavailable display refined**: the resident card no longer renders placeholder metric values when the native source is unmeasured — CPU/Memory show em-dashes over the empty indeterminate rail (accessible names via a new bilingual `metrics.usageUnavailable` key), network slots show dashes; live/stale measured rendering is unchanged behind the unit-tested `hasMeasuredResidentMetrics` predicate. This closes the follow-up recorded at `a990f18`.
- **#62/#63 — QA composition and i18n hygiene**: `npm run qa` now runs the desktop interaction journey between the showcase journey and the build; 11 provably-unused locale keys were removed from both locales (179 → 168, parity verified; the 16 dynamic `template.${kind}` keys kept with cited runtime composition evidence).
- **#64 — gated Linux EWMH window policy**: `window/linux.rs` replaces its Stage 6 no-ops with a full implementation behind `LINUX_WINDOW_VALIDATED = false` — z-order via `_NET_WM_STATE` messages, `_NET_WM_WINDOW_TYPE_UTILITY` styling, fullscreen detection via `_NET_ACTIVE_WINDOW` (conservative false on every failure), XID via raw-window-handle with a Wayland no-op path, and a 1s watchdog around the timeout-less x11rb 0.13 blocking API. 15 pure-logic unit tests; a real WSLg smoke probe validated the connection machinery and documented that WSLg advertises only partial EWMH (z-order conservatively no-ops there even post-gate). Full-EWMH window managers remain the validation target before the gate flips.

Verification snapshot at `9ed86e0`: all gates green — full `npm run qa` chain (Vitest 59 files / 931 tests, both browser journeys, build), `cargo check` / `fmt` / CI-level clippy, `cargo test` 80/80, zero dead-code warnings on the Linux target. All three platform capabilities implemented this session (Linux MPRIS media, macOS media, Linux EWMH window) remain gated behind their VALIDATED constants pending real-hardware validation.

### Same-day continuation — PRs #66–#67 (packaging evidence and limitations audit)

- **#66 — first packaging evidence**: a real Linux `.deb` was built from `main` at `91feec8` (`npx tauri build --bundles deb`, exit 0) and inspected read-only (dpkg-deb metadata, dependency declarations, embedded frontend binary, hicolor icons, .desktop entry). Recorded in `docs/qa/PACKAGING_REHEARSAL.md` with commit, sha256, and an explicit scope statement: it validates the Linux packaging pipeline only — Windows installer production, packaged-runtime behavior on any OS, and code signing remain open (KNOWN_LIMITATIONS 1.1 now carries the pointer).
- **#67 — KNOWN_LIMITATIONS re-audited** against the tree at `91feec8`: four stale wordings corrected (CI matrix list gained the Prettier-check and cargo-test steps; "fixed on this branch" bullets de-branched to merged PR numbers; audit provenance added). Every other row confirmed with file:line citations; hardware-dependent claims explicitly left as pending evidence rather than asserted.

### Continuation — PRs #69–#71 (Wave 13, 2026-10-24/25)

- **#69 — showcase screenshots in the qa chain**: a self-contained three-viewport screenshot script (1366x768 / 1440x900 / 1920x1080, same server-lifecycle idiom as the journeys) replaces the server-assuming npx chain; `npm run qa` now ends with the screenshot step before build.
- **#70 — Linux Focus feasibility research** (`docs/plans/LINUX_FOCUS_FEASIBILITY.md`): GNOME DND = `org.gnome.desktop.notifications show-banners`, readable in-process via gio (already in the dependency tree via Tauri's GTK stack — no shell-out); KDE = the `org.freedesktop.Notifications` `Inhibited` property on plasmashell via the existing zbus dependency; XFCE verified to exist but conservative-unsupported in slice one; observation-only mapping (controllable honestly false) with a named validation checklist. Implementation blueprint for a future gated `LINUX_FOCUS_VALIDATED` provider.
- **#71 — candidate freeze process** (plan Days 22-23 preparation): `scripts/release-precheck.mjs` aggregates all 11 quality gates (clean-tree check, per-gate child processes with group-kill, per-run logs, PASS/FAIL table, final `RELEASE-PRECHECK PASSED <commit>` verdict) — verified with a genuine full-suite PASSED run on this branch's commit; `docs/release/CANDIDATE_FREEZE.md` is the freeze runbook (precheck, evidence recording, annotated `candidate/vX.Y.Z-rcN` tag, doc updates) with the explicit note that freezing verifies nothing by itself. Freezing an actual candidate remains a release decision, not an autonomous step.

### Continuation — PRs #73–#74 (Wave 14, 2026-10-25)

- **#73 — macOS Focus feasibility research** (`docs/plans/MACOS_FOCUS_FEASIBILITY.md`): the honest verdict is that the capability stays unsupported on macOS — the historical defaults path broke at macOS 12; the one public API (INFocusStatusCenter) is app-relative by Apple's own semantics and cannot fill the aggregate `active` field; FamilyControls exposes nothing; the DB JSON path is documented but not App-Store-safe. No gate is named; reopen conditions are recorded.
- **#74 — gated Linux Focus observation** per the #70 blueprint: `commands/focus/linux.rs` implements GNOME (gio in-process `show-banners` read, new Linux-target dependency aligned with the already-resolved gio 0.18.4) and KDE (zbus `Properties.Get` of `Inhibited`, cached connection, ~1s bound) behind `LINUX_FOCUS_VALIDATED = false`; conservative XDG-driven mechanism selection that never probes the GNOME schema from KDE (the schemas-installed-everywhere hazard); observation-only on every path; 17 new pure-logic unit tests (crate 97/97); read-only WSL probe evidence recorded in the STAGE6 checkpoint. Rust unit tests now 97.

### Continuation — PRs #76–#79 (Waves 15–16, 2026-10-25)

- **#76/#77 — capability matrix and post-window pointers**: `docs/plans/PLATFORM_CAPABILITY_MATRIX.md` consolidates 11 capabilities × 3 platforms with the four gate constants (grep-proven exactly four), evidence citations, and flip conditions; README/CONTRIBUTING/execution-plan headers now point at the matrix, the precheck script, and the honest post-window status.
- **#78 — checkpoint freshness audit**: all seven GLANCE_BAR_PLAN checkpoints and four STAGE6 checkpoints re-verified against the tree (SHAs, all 28 cited PRs via gh, counts, gate const lines, links); exactly one born-imprecise line-range citation corrected.
- **#79 — coverage gap sweep**: 19 new tests (suite 950); reachable gaps filled (aggregation branch 74.3 → 89.6 percent; mockAiProvider to 100/100; CI-scope branch 85.6 → 88.3). Key finding proved empirically: the npm/git/docker providers' remaining uncovered lines sit behind the honest module-local stubs and are unreachable without a future source refactor (checker injection) — recorded as the follow-up, not papered over.
- **#80 — checkpoint eight** (this document).

### Continuation — PR #81 (Wave 17, 2026-10-25)

- **#81 — provider checker injection (the #79 follow-up, closed)**: the three stub providers now accept an optional injected checker through their existing factories while defaulting to the untouched honest not-implemented stub — production composition byte-identical (providerManager and index exports unmodified; #59 preserved and grep-verified). 34 new tests drive the previously-unreachable wired paths (initial snapshot mapping, poll/dedupe, mid-run unavailable, checker rejection degradation, clean stop with in-flight poll dropped, mapper defensive branches). Coverage: all three providers at 100/100/100/100; impl/real aggregate 78.87 → 98.14 lines. Suite 950 → 984.

Verification snapshot at `0110f47`: all gates green; Vitest 59 files / 984 tests; Rust 97/97; coverage — providers/runtime/state scope now 98+ lines aggregate on impl/real.

### Continuation — PRs #83–#84 (Wave 18, 2026-10-25)

- **#83 — coverage toolchain noise resolved**: the pre-existing v8 PARSE_ERROR (seen since #79) was root-caused to src/providers/impl/platform/README.md matching the CI coverage include glob — vitest 4.1.8's uncovered-files map parses untested included files as JavaScript and soft-fails on markdown. Fixed by `test.coverage.exclude: ["**/*.md"]` in vitest.config.ts (with an explanatory comment); the exact CI coverage command now runs clean with identical totals. The #79 mockHubData side-note is also settled: never-imported fixture, normal v8 rendering, no action.
- **#84 — runtime/state coverage**: 10 more tests; desktopProductRuntime lines 81.25 → 100 (one provably-unreachable branch documented per the #79 convention), statusWindowRuntime and desktopStatusScheduler now fully clean rows. Combined CI-scope coverage lines 95.76 → 97.0.

Verification snapshot at `55a0ab9`: all gates green; Vitest 59 files / 994 tests; Rust 97/97; coverage toolchain noise-free.

### Continuation — PR #86 (Wave 19, 2026-10-25)

- **#86 — tauri runtime coverage completed**: 21 new tests; tauriRuntime.ts to 100 lines / 99.3 branch (fallback invoke wrapper, rejection stringification across all five wrappers, malformed envelope branches for publish/capabilities/guest-providers/media/shell-window), appRuntimeMetadata.ts to 100/100/100/100; runtime/tauri directory at 100/99.17/100/100 — the only residual branch is the desktopProductRuntime L107 case documented in #84, plus one more provably-unreachable branch documented here (invokeWithOptionalTimeout finally timer path, with an ECMA-262 executor-synchronicity proof). Scoped CI coverage: 97.58 stmts / 94.76 branch / 98.69 funcs / 97.5 lines.

Verification snapshot at `407d8be`: all gates green; Vitest 59 files / 1015 tests; Rust 97/97; scoped coverage 97.5 lines — the coverage campaign that started at #79 has now lifted every CI-covered file tree to ~97+ lines with all residuals individually proven unreachable or documented.

### Wave 20 routine snapshot — 2026-10-25 (no new PRs)

`node scripts/release-precheck.mjs` was run for real on a clean `main` at `d9cf43f`: **RELEASE-PRECHECK PASSED** — all 11 gates green in one run (typecheck, lint, format:check, full Vitest incl. both browser journeys under real Chromium, production build, cargo fmt/check/CI-level clippy/test 97/97). This is the routine freeze-grade evidence line: the tree at `d9cf43f` is one `git tag` away from a frozen candidate per `docs/release/CANDIDATE_FREEZE.md` (freezing itself remains a release decision, not taken autonomously).

### Wave 21 — PR #89 (2026-10-25)

- **#89 — screenshot baseline becomes the 12th precheck gate**: the three-viewport PNG baseline (`qa:showcase:screenshots`, local evidence by design) now runs between the desktop journey and build inside `release-precheck`; CANDIDATE_FREEZE synchronized (12-row gate table, counts, tag template). Verified with a real full run on the clean branch commit: **RELEASE-PRECHECK PASSED, 12/12 gates** (screenshot gate 4.9s, three PNGs written). The freeze-grade evidence bar now covers the visual baseline too.

### Wave 22–23 — PR #91 + routine patrol (2026-10-25)

- **#91 — second periodic checkpoint audit**: full re-verification (SHAs, PRs through #90, gate constants, precheck structure, per-SHA Rust test counts, link resolution); two provable corrections applied (header freshness stamp; Current-baseline counts to 59 files / 1015 tests / 97 Rust); four questionable items listed unchanged, including the STAGE6 61-vs-65 count ambiguity that squash history cannot resolve.
- Routine patrol: `node scripts/release-precheck.mjs` on clean `main` at `a0a2dc0` — **RELEASE-PRECHECK PASSED (12/12 gates)**. The tree remains one tag away from a frozen candidate; freezing stays a release decision.
- Wave 24 patrol (no new PRs): clean `main` at `f25c5b7`, in sync with origin, no stray worktrees — **RELEASE-PRECHECK PASSED (12/12 gates)**, the fourth consecutive routine pass. Maintenance cadence holds.
- Wave 25 patrol (no new PRs): `main` at `a7ab5bc` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, fifth consecutive routine pass.
- Wave 26 patrol (no new PRs): `main` at `ad4f05e` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, sixth consecutive routine pass.
- Wave 27 patrol (no new PRs): `main` at `a0b14d2` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, seventh consecutive routine pass.
- Wave 28 patrol (no new PRs): `main` at `c2f1a5f` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, eighth consecutive routine pass.
- Wave 29 patrol (no new PRs): `main` at `4fcd1df` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, ninth consecutive routine pass.
- Wave 30 patrol (no new PRs): `main` at `dcb95ab` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, tenth consecutive routine pass.
- Wave 31 patrol (no new PRs): `main` at `13d9ce0` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, eleventh consecutive routine pass.
- Wave 32 patrol (no new PRs): `main` at `2f4e1a3` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, twelfth consecutive routine pass.
- Wave 33 patrol (no new PRs): `main` at `ef24dcb` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, thirteenth consecutive routine pass.
- Wave 34 patrol (no new PRs): `main` at `7ac9e84` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, fourteenth consecutive routine pass.
- Wave 35 patrol (no new PRs): `main` at `06df87d` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, fifteenth consecutive routine pass.
- Wave 36 patrol (no new PRs): `main` at `bb4e2db` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, sixteenth consecutive routine pass.
- Wave 37 patrol (no new PRs): `main` at `1bb8598` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, seventeenth consecutive routine pass.
- Wave 38 patrol (no new PRs): `main` at `06f90ae` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, eighteenth consecutive routine pass.
- Wave 39 patrol (no new PRs): `main` at `93e7bc4` in sync with origin — **RELEASE-PRECHECK PASSED (12/12 gates)**, nineteenth consecutive routine pass.

## Product priorities

### P0: preserve reliable product behavior

- Keep the provider event pipeline intact and testable.
- Validate fallback, unavailable, and malformed native-payload behavior.
- Maintain window controls, preferences, tray behavior, and status-template accessibility.

### P1: complete capability evidence

- Validate real providers on supported platforms and accurately report availability/health.
- Keep IPC payloads coarse and privacy-safe.
- Remove or replace placeholders only when the native contract and UI fallback are both ready.

### P2: cross-platform parity

- Implement macOS and Linux capabilities behind their platform modules.
- Preserve explicit `unsupported` behavior until each capability is validated on real hardware.
- Keep platform differences out of feature templates and scheduler policy.

### P3: product refinement

- Improve template clarity, settings discoverability, and provider-health feedback from usage evidence.
- Keep the status center compact and prevent low-value sources from destabilizing the visible state.

## Delivery rules

- One ownership area and purpose per PR where practical.
- Provider, runtime, resolver, or scheduler changes include focused tests.
- Do not claim a platform feature is live without a real capability path, bounded payload contract, fallback behavior, and validation evidence.
- Update the relevant current documentation in the same change.

## Superseded plans

`IMPLEMENTATION_PLAN.md`, `MVP_PARALLEL_EXECUTION.md`, `STAGE5_WIP_LANDING.md`, and `v0.7_TAURI_SPIKE_PLAN.md` are historical snapshots. Their archive copies remain for traceability; neither set is an active execution source.
