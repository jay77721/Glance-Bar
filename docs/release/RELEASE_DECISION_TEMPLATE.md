# Release Decision Record — Windows MVP (Gate D, Day 30)

> Validation continues on the frozen Windows candidate. The current evidence supports extending validation through the physical scenarios, shell walkthrough, six-hour soak and tester sessions. The Gate D release decision and owner sign-off are pending.

## 1. Candidate identification

| Field | Value |
|---|---|
| Candidate commit | `f4a97300772e336dc0f92eacdfcbd1ca90839713` |
| Version / tag | [`candidate/v1.0.0-rc1`](https://github.com/Team-Novara/Glance-Bar/tree/candidate/v1.0.0-rc1) |
| Decision date | Pending Gate D review |
| Deciders (roles) | Pending Gate D sign-off |
| Known limitations at freeze | [Known limitations](KNOWN_LIMITATIONS.md) |

## 2. Quality gates (clean checkout, candidate commit)

The clean checkout passed all twelve gates, including 998 Vitest tests and 101 Ubuntu Rust tests. The precheck transcript and per-gate logs are in [`precheck-f4a97300772e336dc0f92eacdfcbd1ca90839713-attempt1`](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/artifacts/15494852336). Each listed log is under `20261201-134157/`. The dependent Windows job built the installer from the same commit. [Windows candidate, attempt 1](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/attempts/1) · [Installer identity and checksum](CANDIDATE_FREEZE.md#freeze-record)

| Gate | Result | Duration | Log |
|---|---|---|---|
| `npm run typecheck` | PASS | 2.7s | `typecheck.log` |
| `npm run lint` | PASS | 1.8s | `lint.log` |
| `npm run format:check` | PASS | 3.4s | `format-check.log` |
| `npm run test:vitest` | PASS | 25.1s | `test-vitest.log` |
| `npm run qa:showcase:interactions` | PASS | 10.4s | `qa-showcase-interactions.log` |
| `npm run qa:desktop:interactions` | PASS | 4.5s | `qa-desktop-interactions.log` |
| `npm run qa:showcase:screenshots` | PASS | 5.6s | `qa-showcase-screenshots.log` |
| `npm run build` | PASS | 5.7s | `build.log` |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | PASS | 1.0s | `fmt.log` |
| `cargo check --manifest-path src-tauri/Cargo.toml` | PASS | 55.6s | `check.log` |
| `cargo clippy --manifest-path src-tauri/Cargo.toml -- -W clippy::all -W clippy::pedantic --allow clippy::module_name_repetitions` | PASS | 1.2s | `clippy.log` |
| `cargo test --manifest-path src-tauri/Cargo.toml` | PASS | 1m 12s | `test.log` |

## 3. Evidence set

### 3.1 Scenario matrix results

Reference: [MVP_SCENARIO_MATRIX.md](../product/MVP_SCENARIO_MATRIX.md).
Every Media (M1-M6), Downloads (D1-D6), and Focus (F1-F6) scenario must have a
recorded result against the candidate commit.

| Scenario group | Physical Windows verdict | Observed on the installed x64 RC1 on Windows Server 2022 |
|---|---|---|
| Media M1–M6 | Pending | The card followed Chrome → Edge → Chrome, Pause and Play controlled Chrome, and Resident remained visible after both players exited. RC1 still offered Previous and Next when the player reported both unavailable. Physical playback and supported skips remain open. [Installed media job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711178092/job/142870758957) |
| Downloads D1–D6 | Pending | Chrome, Edge and Firefox each produced two visible transfers. RC1 also launched with Firefox downloads already in progress. Cancelling both transfers in Chrome produced a neutral end and returned to Resident. An unreadable Downloads folder on RC1 still needs a result. [Browser and startup results](CANDIDATE_FREEZE.md#hosted-browser-download-check) · [Cancellation job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46706145899/job/142852706283) |
| Focus F1–F6 | Pending | Setting the controlled QuietHours value displayed Focus. Stop cleared that value, a completion card appeared, and Resident returned 8.273 seconds after completion was first observed. Verify the mapping from Windows Settings on physical Windows 10 and 11. [Installed Focus job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46718737534/job/142897957594) |

### 3.2 Shell verification

Reference: [WINDOWS_SHELL_VERIFICATION.md](../qa/WINDOWS_SHELL_VERIFICATION.md).
The physical Windows matrix must be recorded: install/launch, close-to-tray,
tray left-click toggle, Show/Settings/Quit, autostart on/off with reboot,
always-float, fullscreen avoidance, lock position, drag/restore/reset,
DPI/multi-monitor (or explicitly listed as untested configurations), restart
persistence, and uninstall.

| Shell item | Status | Evidence location |
|---|---|---|
| Install / launch / uninstall | Hosted smoke passed. Physical walkthrough pending. | [Hosted Windows smoke](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/artifacts/15494211956) |
| Tray recovery set | Pending | Awaiting Windows hardware. |
| Autostart (incl. reboot) | Pending | Awaiting Windows hardware. |
| Toggles (always-float, avoid-fullscreen, lock-position) | Pending | Awaiting Windows hardware. |
| Position save/restore/reset | Pending | Awaiting Windows hardware. |
| DPI / multi-monitor | Pending | Awaiting Windows hardware. |

### 3.3 Workday soak (Gate C evidence)

The frozen installer completed a two-hour hosted session on Windows Server 2022. Across 26 samples and 7,200.41 seconds, the same process and window remained available. Chrome completed two transfers at the start and two at the midpoint. Each time the card returned to Resident after a neutral ending. Uninstall completed with the app running. The receipt includes cumulative host CPU time and host and WebView2 memory samples. [Hosted run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46720681545/job/142904938774) · [Timed samples and installer identity](https://github.com/Team-Novara/Glance-Bar/actions/runs/46720681545/artifacts/15537918359)

The six-hour physical workday remains open. Use the frozen installer during ordinary work and record those observations here.

| Field | Value |
|---|---|
| Soak date / duration | |
| Build | |
| Unexpected transitions | |
| Stale or misleading status | |
| Duplicate events / repeated toasts | |
| CPU / memory at start / midpoint / end | |
| Tray or window recovery failures | |
| Fullscreen or multi-monitor interference | |
| Provider recovery after app close/reopen | |
| Outcome | pass / fail — no unresolved crash, stuck topmost window, unrecoverable tray state, privacy leak, fake-live state, or repeated disruptive notification |

### 3.4 Tester validation (Days 24-27)

No candidate sessions have been recorded. The minimum is three testers, at least two sessions each, including one normal work
session, with all six capture points answered ([TESTER_CHECKLIST.md](TESTER_CHECKLIST.md)).

| Tester | Guided session | Work session | Commit | Findings (P0/P1/P2) | Report link |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

Findings summary:

| Severity | Count | Disposition |
|---|---|---|
| **P0** (crash, data/privacy exposure, impossible recovery, false successful action) | | each fixed before GO, or blocks |
| **P1** (misleading live state, common stuck state, broken primary shell behavior, unexplained frequent transition) | | fixed, or accepted with limited audience + documented workaround |
| **P2** (clarity, visual polish, uncommon edge case, enhancement) | | post-MVP backlog |

List each P0/P1 with its disposition:

| # | Finding | Severity | Disposition (fixed at `<commit>` / accepted with workaround / open) |
|---|---|---|---|
| | | | |

Every P0/P1 code fix must cite its regression test and the repeated manual
scenario plus abbreviated (two-hour) soak required by plan Days 28-29.

## 4. Decision

The current evidence requires **EXTEND**. The release owner and QA owner can review the result once the Windows records arrive. Final sign-off is pending.

- [ ] **GO — limited Windows release.** All section 2 gates pass from a clean
  checkout, sections 3.1-3.4 are complete for the candidate commit, zero open
  P0 findings, and every P1 is fixed or explicitly accepted with a limited
  audience and workaround. Next step: tag and publish the candidate through the
  repository's protected release process.
- [ ] **NO-GO — blockers.** One or more P0 findings or failed release criteria
  block the release. List every blocking fact in section 5.
- [x] **EXTEND — evidence incomplete.** The physical Windows scenario and shell matrices, six-hour soak and tester reports are outstanding for this candidate. See section 5.

The candidate has automated gate and packaging evidence. Its physical Windows behavior, six-hour workday reliability and findings from at least three testers still need to be assessed.

## 5. Blocking facts / missing evidence (required for NO-GO or EXTEND)

The dates below are tentative planning targets for reviewing collected evidence.

| # | Blocking fact or missing evidence | Owner role | Next action | Recheck date |
|---|---|---|---|---|
| 1 | Physical Windows scenario and shell matrices pending | QA owner | Run the installed Media, Downloads, Focus and shell scenarios. | 2026-12-08 |
| 2 | Six-hour installed workday soak pending | Engineering owner | Record resource samples, recovery and unexpected transitions. | 2026-12-08 |
| 3 | Three testers with two sessions each pending | Release owner | Recruit testers and collect the guided and normal-work reports. | 2026-12-08 |

## 6. Sign-off

| Role | Name | Date |
|---|---|---|
| Release owner | | |
| Engineering owner | | |
| QA owner | | |

A GO decision is valid only for the candidate commit recorded in section 1 and
the known limitations linked there; a new candidate commit requires a new
record.
