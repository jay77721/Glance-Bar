# Candidate Freeze — Versioned Validation Build

> The current validation candidate is [`candidate/v1.0.0-rc1`](https://github.com/Team-Novara/Glance-Bar/tree/candidate/v1.0.0-rc1). The [freeze record](#freeze-record) identifies the commit, hosted gates and Windows x64 installer.

Related: [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) §1.3,
[RELEASE_DECISION_TEMPLATE.md](RELEASE_DECISION_TEMPLATE.md) §1-2,
[PACKAGING_REHEARSAL.md](../qa/PACKAGING_REHEARSAL.md),
[execution plan §7, Days 22-23 — prepare validation build](../plans/2026-09-05_WINDOWS_MVP_30_DAY_EXECUTION_PLAN.md).

## What freezing is — and what it is not

Freezing turns one commit into **the versioned validation candidate**: every
quality gate is run from a clean checkout of that commit, the commit receives
an annotated `candidate/vX.Y.Z-rcN` tag, and the validation documents point at
the tag instead of "whatever the tester had checked out". The procedure is one
script run plus a tag.

**Freezing does not verify anything by itself.** It runs the automated quality
gates — nothing more. A frozen candidate is not verified release software, and
the tag proves no runtime behavior. Before Gate D a frozen candidate still
needs, at minimum:

- **Windows packaging**, produced and exercised from a clean checkout at the
  tagged commit ([KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) §1.1). The Linux
  deb rehearsal in [PACKAGING_REHEARSAL.md](../qa/PACKAGING_REHEARSAL.md)
  covers Linux bundle construction. Verify Windows install, first launch and uninstall on the target machine.
- **Packaged-app runtime evidence** on real hardware: the physical Windows
  shell matrix (KNOWN_LIMITATIONS §2) and the six-hour workday soak (Gate C,
  KNOWN_LIMITATIONS §5.1).
- **Tester evidence**: at least three testers, two sessions each, per plan
  Days 24-27 (KNOWN_LIMITATIONS §5.2).

Do not describe a frozen candidate as "verified" or "tested" in any document;
describe it as frozen at a tag with its automated gate results recorded.

## Preconditions

1. The worktree is at the commit to freeze and the working tree is clean
   (`git status --porcelain` prints nothing). The precheck checks this first
   and fails the run on a dirty tree — even when every gate passes — because
   gate output from a tree that does not match a commit is not citable
   evidence. It still runs the gates for diagnosis; treat such a run as
   diagnostic only.
2. Dependencies are installed (`npm install`). Playwright browsers must be
   present for the interaction and screenshot gates (`npx playwright install
   chromium` if they have never been fetched).
3. Toolchains: Node, and cargo — the precheck sources `~/.cargo/env` in the
   cargo gates' child shell, so cargo needs no manual PATH setup. If a shared
   cargo target dir is used, export `CARGO_TARGET_DIR` before running; the
   gates inherit it.
4. `main` is protected (see the contributor contract in `AGENTS.md`): freeze
   from a focused branch, or from `main` after the candidate PR has merged.

## Step 1 — run the precheck

For a hosted Windows candidate, select **Actions → Windows candidate → Run workflow** on the candidate branch. Pushing the selected commit to a branch under `candidate-build/` also starts a run. Each job checks out the event commit. The Ubuntu job runs the 12 gates below and uploads the transcript and individual gate logs. After all gates pass, the Windows job builds an x64 NSIS installer and uploads it with its commit, filename and SHA-256. [Workflow definition](../../.github/workflows/windows-candidate.yml)

A separate Windows runner downloads that exact artifact, checks its manifest, installs it under a temporary directory, and observes the installed process for ten seconds. It records whether the product window was detected. The silent uninstaller then runs with the product still open and the check verifies removal of its executable and process. The job summary and `windows-install-smoke-<commit>-attempt<N>` artifact contain the observations. The Windows shell scenarios and six-hour soak still require physical-device sessions.

Record the workflow run URL, attempt, commit and installer checksum with the freeze evidence. Keep the artifacts with that record before their Actions retention period ends. Continue to the tag and hardware validation steps after inspecting the results.

To run the same precheck locally:

```
node scripts/release-precheck.mjs
```

The script (see its header comment for implementation details):

1. Records the commit hash and branch, and checks whether the working tree is
   clean. A dirty tree is reported up front and fails the run, but the gates
   still run so the full table is available for diagnosis.
2. Runs all 12 quality gates sequentially, streaming each gate's output to the
   console and saving it to `output/release-precheck/<run id>/<gate>.log`
   (gitignored). The interaction gates and `npm run build` are the same
   commands CI runs; the cargo gates run in a login shell with
   `source ~/.cargo/env` applied.
3. Prints one PASS/FAIL line per gate with its duration, then exactly one of:
   `RELEASE-PRECHECK PASSED <commit>` or
   `RELEASE-PRECHECK FAILED (n/12 gates failed)`.
4. Exits nonzero on a dirty tree, any failed gate, or an interrupt. Ctrl-C
   kills the running gate's entire process group (including any Vite dev
   server the interaction or screenshot gates started), so an interrupted
   run leaves no orphaned processes.

The gates, in run order:

| Gate | Command |
|---|---|
| 1 | `npm run typecheck` |
| 2 | `npm run lint` |
| 3 | `npm run format:check` |
| 4 | `npm run test:vitest` |
| 5 | `npm run qa:showcase:interactions` |
| 6 | `npm run qa:desktop:interactions` |
| 7 | `npm run qa:showcase:screenshots` |
| 8 | `npm run build` |
| 9 | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` |
| 10 | `cargo check --manifest-path src-tauri/Cargo.toml` |
| 11 | `cargo clippy --manifest-path src-tauri/Cargo.toml -- -W clippy::all -W clippy::pedantic --allow clippy::module_name_repetitions` |
| 12 | `cargo test --manifest-path src-tauri/Cargo.toml` |

The screenshot gate (7) captures the three-viewport PNG baseline of the
`/showcase` page (1366x768 / 1440x900 / 1920x1080) locally; the screenshots
are local evidence, not committed artifacts.

**Required outcome: the summary includes `RELEASE-PRECHECK PASSED <commit>`
and the exit code is 0.** Any other outcome means no freeze: fix the tree or
the failing gate and rerun. A run on a dirty tree prints the full gate table
but always ends FAILED — those results describe an unpinned tree and must not
be cited for any commit. A gate that could not run is missing evidence, not
a pass — the same rule as [RELEASE_DECISION_TEMPLATE.md](RELEASE_DECISION_TEMPLATE.md) §2.

The script changes nothing in the repository except writing logs under
`output/`, so it can be dry-run on any clean tree at any time.

## Step 2 — record the evidence

In the freeze PR description (and later in
[RELEASE_DECISION_TEMPLATE.md](RELEASE_DECISION_TEMPLATE.md) §1-2 when the
Day 30 record is written), record:

- The **commit hash** and branch from the precheck header.
- The **gate table**: each gate's PASS/FAIL result and duration from the
  precheck output.
- The **log paths** under `output/release-precheck/<run id>/` — `output/` is
  gitignored, so cite the run id and copy the logs somewhere durable (the PR
  description, the freeze record below) if they must outlive the checkout.
- If packaging runs as part of the freeze: each artifact's path and its
  SHA-256 (`sha256sum <artifact>`), as in
  [PACKAGING_REHEARSAL.md](../qa/PACKAGING_REHEARSAL.md).

## Step 3 — tag the candidate

```
git tag -a candidate/vX.Y.Z-rcN -m "Validation candidate vX.Y.Z-rcN

Precheck: RELEASE-PRECHECK PASSED <commit> (12/12 gates) at <UTC date>.
Known limitations at freeze: docs/release/KNOWN_LIMITATIONS.md.
Freeze record: docs/release/CANDIDATE_FREEZE.md."
git push origin candidate/vX.Y.Z-rcN
```

- Version scheme: `candidate/v<major>.<minor>.<patch>-rc<N>`. Start at
  `rc1`; re-freeze the same version as `rc2`, `rc3`, ...; bump the patch
  number when a new fixed candidate is cut.
- The tag must be annotated and its message must cite the exact commit and
  the precheck result. A tag whose message cannot show gate evidence is not a
  freeze.
- The tag is created at the commit the precheck passed on. If anything is
  committed after the precheck run — including the documentation updates in
  step 4 — those changes are a different commit and require rerunning the
  precheck before tagging that new commit.

## Step 4 — update the documents to cite the tag

In the same change that records the freeze (the known-limitations maintenance
rule requires evidence updates to land with the evidence):

- Update [known limitations](KNOWN_LIMITATIONS.md) §1 with the tag, commit, packaging result and any hosted installer observations. Keep the physical Windows and tester rows open until those results arrive.
- [RELEASE_DECISION_TEMPLATE.md](RELEASE_DECISION_TEMPLATE.md) §1: set
  `Candidate commit` to the full hash and `Version / tag` to the tag.
- The tester materials ([TESTER_GUIDE.md](TESTER_GUIDE.md),
  [TESTER_CHECKLIST.md](TESTER_CHECKLIST.md)) must tell testers to record the
  tag, not a raw commit, for every session from then on.

## Freeze record

| Freeze date (UTC) | Tag | Full commit | Precheck run | Hosted workflow |
|---|---|---|---|---|
| 2026-12-01 | [`candidate/v1.0.0-rc1`](https://github.com/Team-Novara/Glance-Bar/tree/candidate/v1.0.0-rc1) | `f4a97300772e336dc0f92eacdfcbd1ca90839713` | `20261201-134157` | [Windows candidate, attempt 1](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/attempts/1) |

The annotated tag object `620819bac4a1f0d350fdf7d5f6ec4986986257e7` resolves to the recorded commit. The run was triggered from `candidate-build/windows-f4a9730` and used a detached `HEAD`. The clean Ubuntu precheck finished with `RELEASE-PRECHECK PASSED f4a97300772e336dc0f92eacdfcbd1ca90839713`. The Windows Server 2022 job built the x64 NSIS installer from the same commit.

| Artifact | Contents |
|---|---|
| [`windows-x64-f4a97300772e336dc0f92eacdfcbd1ca90839713-attempt1`](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/artifacts/15492654951) | `Glance Bar_1.0.0_x64-setup.exe` and its `candidate.txt` manifest |
| [`precheck-f4a97300772e336dc0f92eacdfcbd1ca90839713-attempt1`](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/artifacts/15494852336) | `transcript.log` and the twelve gate logs under `20261201-134157/` |
| [`windows-install-smoke-f4a97300772e336dc0f92eacdfcbd1ca90839713-attempt1`](https://github.com/Team-Novara/Glance-Bar/actions/runs/46658775729/artifacts/15494211956) | `windows-installer-smoke.txt` from the separate runner |

A separate Windows Server 2022 runner verified the installer checksum, installed it silently with exit code 0, and observed the Glance Bar window. The installed process stayed alive for ten seconds. The silent uninstaller ran while the app was running, returned 0, and removed the executable and process. GitHub lists 2027-03-01 as the expiry date for all three artifacts.

**Installer SHA-256**

`5045EBF4D3A41ABAD52A1E01AD301D7F68B20F19EABC2608D1048AE0ECB5A287`

### Hosted browser download check

The [browser validation workflow](../../.github/workflows/windows-browser-validation.yml) reuses the recorded RC1 artifact. It verifies the frozen installer filename, commit and SHA-256 before installation. Separate Windows Server 2022 runners use fresh Chrome, Edge and stock Firefox profiles to download two files from a loopback HTTP server into the user's Downloads folder. The Firefox lane uses the runner's geckodriver and checks the two browser-created `.part` files. Windows UI Automation observes the installed Glance Bar window for the initial Resident card, “2 downloads” with indeterminate progress and no browser controls, “Download ended”, and the return to Resident. Each run checks the saved fixture contents and uninstalls the candidate. The workflow artifacts record the browser version, observed states and installer identity. Physical desktop testing and the six-hour workday have separate evidence requirements.

A separate Firefox startup case holds two browser-created partial files before starting the installed app. Their sizes remain stable through startup. The check observes the first visible card for the count of two, then releases both transfers and checks the neutral ending, return to Resident and live uninstall.

On December 1, 2026, Chrome and Edge passed on independent Windows Server 2022 runners. Stock Firefox subsequently passed the same checks against the frozen installer. Each browser wrote two partial files in the Windows user's Downloads folder. UI Automation observed “2 downloads” with indeterminate progress and no download controls, followed by “Download ended”. Both completed files matched their source bytes. Each runner silently uninstalled RC1 while it was running, received exit code 0, and verified removal of both the process and executable. [Acceptance run 46684194609, attempt 1](https://github.com/Team-Novara/Glance-Bar/actions/runs/46684194609/attempts/1)

| Browser version | Observed time from “Download ended” to Resident | Evidence |
| --- | --- | --- |
| Chrome 158.0.8127.89 | 8.2 seconds | [Windows job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46684194609/job/142773498181) · [UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46684194609/artifacts/15508480668) |
| Edge 158.0.4370.33 | 8.1 seconds | [Windows job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46684194609/job/142773497439) · [UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46684194609/artifacts/15508645524) |
| Firefox 160.0.1 | 8.3 seconds | [Windows job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46695101179/job/142812779620) · [UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46695101179/artifacts/15514026938) |

In the startup check, Firefox 160.0.1 already had two open transfers when RC1 launched. The first populated WebView2 accessibility sample showed “2 downloads” with indeterminate progress and no download controls. Both partial-file sizes stayed unchanged until the test released the transfers. After verifying both completed files, the runner observed Resident 8.1 seconds after “Download ended” and successfully uninstalled the running app. [Windows startup job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46698069350/job/142823533585) · [UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46698069350/artifacts/15513559624)

On Windows Server 2022, Chrome 158.0.8127.89 held two downloads open while RC1 displayed “2 downloads”. Selecting **Cancel** in Chrome's Download history for the first transfer reduced the card to “Downloading”. Canceling the second changed it to “Download ended”. Chrome marked both entries “Canceled” and closed both unfinished HTTP responses. The runner verified that the partial files disappeared and neither destination file existed. The installed window exposed indeterminate progress without download controls or a successful-save message, returned to Resident 8.2 seconds after the neutral ending, and passed live uninstall. [Windows cancellation job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46706145899/job/142852706283) · [UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46706145899/artifacts/15518612444)

The physical Windows tray/restart walkthrough, the six-hour workday and independent tester sessions remain open. Record results against this tag. [Gate results and open evidence](RELEASE_DECISION_TEMPLATE.md) · [Install instructions](TESTER_GUIDE.md)

### Hosted Windows media session check

The frozen Windows x64 RC1 displayed the playing title and artist from Chrome 158.0.8127.89, switched to Edge 158.0.4370.33, and returned to Chrome after Edge exited. Windows enumerated two separate GSMTC session entries with the two fixture tracks. The observer read the selected session's metadata directly because the two desktop processes shared an application identity string. Invoking Pause on the installed WebView2 card paused the Chrome player and changed Windows playback status to Paused. The card displayed the artist, “Paused” and a Play button. Invoking Play resumed the browser's audio clock. When both players exited, the runner observed zero sessions and Resident for 25 seconds, then successfully uninstalled the running app. [Windows media job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711178092/job/142870758957) · [Session, UI and installer report](https://github.com/Team-Novara/Glance-Bar/actions/runs/46711178092/artifacts/15522831582)

RC1 kept Previous and Next enabled while neither player advertised skip support. The Server 2022 runner reported zero sound devices. With its default audio services stopped, both browsers' playback clocks advanced while Windows exposed zero sessions and RC1 stayed Resident. Starting AudioEndpointBuilder and Audiosrv enabled the positive media-session check. Physical audio output, player-specific timeline edge cases and successful track skips still need separate observations. [Default-service run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46708130777/job/142859854652)

### Installed Windows Focus and Stop

The frozen x64 installer passed the Focus scenario on Microsoft Windows Server 2022 Datacenter 10.0.20348.5870. The disposable account initially had no `HKCU\Software\Microsoft\Windows\CurrentVersion\QuietHours` key. The installed WebView2 document showed Resident with no Stop button. Setting the candidate’s actual source, `NFPEnabled`, to DWORD 1 displayed Focus with one enabled **Stop session** button. Invoking that button wrote DWORD 0. The completion card had no Stop action, and Resident returned 8.249 seconds after the first completion observation. The fixture restored the original registry state before silent uninstall. The running installed process exited and its executable was removed. [Windows Focus job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46718324642/job/142896496818) · [UI, registry and uninstall evidence](https://github.com/Team-Novara/Glance-Bar/actions/runs/46718324642/artifacts/15526411474)

The workflow can be dispatched manually or through `validation/windows-focus/**` branches. It records the Windows build, candidate SHA-256, UI observations and timing. A physical Windows 10 or 11 Settings toggle, policy-managed registry permissions and actual notification suppression remain separate field checks. [Focus workflow](../../.github/workflows/windows-focus-validation.yml)
