# Linux and macOS validation packages

Run **Actions → Linux and macOS validation packages → Run workflow** on the revision to validate, or push that revision to a branch under `platform-build/`. The jobs build the normal product from the event commit using the repository lockfiles. Each uploads its package and downloads that artifact by ID before the installation check. [Workflow](../../.github/workflows/platform-packages.yml)

| Target | Package | Hosted installation check |
|---|---|---|
| Ubuntu 24.04 x64 | Debian package | Installs through APT, verifies the application icon and launcher, and opens the installed Glance Bar desktop entry on an isolated D-Bus/Xvfb/Openbox desktop. The standard build adds a real Xfce panel, hides the window twice and uses the tray menu to recall the status center and open Settings. Both actions must recover the same installed PID and X11 window. The job then purges the package. |
| macOS 15 Apple Silicon | ZIP containing Glance Bar.app | Verifies the ad hoc signature and arm64 executable, opens the installed bundle and observes its window. Launches again with the login item's `--minimized` argument, checks that the process stays alive with the bar hidden, then reopens the same bundle through Launch Services and checks that the same PID displays the bar. Removes the test installation after exit. |

Download the `package-<target>-<commit>-attempt<N>` artifact from the run. Extract it, compare `commit.txt` with the requested revision, and run `shasum -a 256 --check SHA256SUMS` in that directory. On Ubuntu, install the listed .deb with `sudo apt install "./$(cat filename.txt)"`. On an Apple Silicon Mac, extract the ZIP with `ditto -x -k "$(cat filename.txt)" .` and open the app. The macOS package is ad hoc signed and has no Apple notarization ticket. Record any Gatekeeper prompt in a physical installation report.

The `smoke-<target>-<commit>-attempt<N>` artifact contains the installer and window observations. On macOS, the observer also clicks the menu-bar icon when the runner already grants event-posting access and exposes a unique status item owned by the application. The log records whether this click ran. The Finder reopen check runs independently. Physical desktop verification still covers unobserved tray actions, actual login after reboot, saved preferences, display changes and platform-specific providers. [Platform checklist](../plans/STAGE6_CROSS_PLATFORM_DESIGN.md)

## macOS saved-position recovery

On a hosted single-display desktop, the package smoke gives only the validation process a temporary preferences profile. It seeds a position on a disconnected, larger display and launches the signed, installed app. The check compares the entire compact bar from WindowServer with the current AppKit work area, verifies the saved physical coordinates and scale, and repeats after a hidden cold launch and Finder recall. On the disposable GitHub desktop, the position check fixes the Dock tile size temporarily and samples the full AppKit work area and scale in fresh processes throughout the launch and recall. A changed sample fails the check. The original Dock preference is restored afterwards. Physical display removal while running and mixed-DPI displays still require a hardware session.

## Linux clipboard notices

Ubuntu 24.04 x64 installed the existing standard Debian package for `e0f4099a53a24b410a11d5ef317a809635aabb2e` with APT. Its SHA-256 was `8ebafcad2e71c7c91a57c3013c22275af710a12d6b808bbf82d9a541c3cd2f5b`. The test confirmed that dpkg owned `/usr/bin/glance-bar` and launched that executable on a private X11 display with WebKitGTK 2.52.6 and a GTK clipboard owner. Existing text at startup showed no notice. Two different copies displayed and renewed Copied. Recopying identical text stayed silent, and the renewed notice returned to Resident after 5.080 seconds. Clearing the clipboard stayed silent, and copying the same text after the clear emitted a third notice. A subsequent bitmap produced no additional event. Each event carried only the integer `copiedAt`. The private fixture marker was absent from sampled WebKit text and from the sampled `aria-label`, `title`, `alt` and `value` attributes. The runner purged the package afterwards. [Standard package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46717019443/artifacts/15524537063) · [Installed Ubuntu run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46819448113/job/143249211584)

To repeat the check on an Ubuntu X11 test machine with the standard package installed, run the following from the checkout. The script creates a temporary user profile, Xvfb display and session bus. Native Wayland and the clipboard write command require separate checks.

```sh
sudo apt-get install webkit2gtk-driver xvfb xauth dbus-x11 python3-gi gir1.2-gtk-3.0
/usr/bin/python3 scripts/smoke-linux-clipboard.py /usr/bin/glance-bar
```

## Linux tray recall

The standard package job starts a single Status Tray plug-in in an isolated Xfce panel. On the private session bus it checks that the registered StatusNotifier item belongs to the installed product process and reads its exported menu order. After each window-manager close, the test locates the visible tray button through AT-SPI or its single XEmbed plug-in, right-clicks it and navigates the panel’s native GTK popup with the keyboard. WebKit must display the Resident metrics after **Show / Recall Status Center** and the Settings dialog after **Open Settings**. The smoke log records the Xfce version, PID and X11 window ID. [Tray observer](../../scripts/smoke-installed-tray.py)

In the standard-keymap session, the smoke also hides the bar, stops the panel and observes both original D-Bus owners disappear. A replacement panel and watcher must acquire new bus names, and the still-hidden app must register its original menu. Both tray actions must recover the same PID and XID through the replacement panel.

**Hosted Ubuntu 24.04 X11.** APT installed the standard Debian package with SHA-256 `e516f207fee2cc49f229db169ac9b30b4716b282f93e430f8934326b030cb386`. With the bar hidden, Xfce 4.18.4 replaced panel PID 3970 with 4100 and StatusNotifier watcher PID 3993 with 4105. The replacement menu restored Resident and Settings on product PID 4004 and XID 12582915. The login check and package purge also passed. [Hosted X11 replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46722140876/job/142910141081)

**Local X11.** A private Debian/Openbox session with Xfce 4.20.4 independently retained the original process and window after both tray host services restarted. Physical desktops and other panel implementations remain open.

The keyboard check closes the same X11 window and sends Alt+Shift+Space. The original process must show its Resident card again. A second private X server then removes its Space mapping before startup. The app must launch and both Xfce tray menu actions must still work. Openbox with Xfce 4.20.4 passed locally. Ubuntu 24.04 installed the standard Debian package `8ebafcad2e71c7c91a57c3013c22275af710a12d6b808bbf82d9a541c3cd2f5b` and passed the two X11 sessions before purging it. Native Wayland shortcut portals and physical keyboard layouts remain open. [Hosted X11 transcript](https://github.com/Team-Novara/Glance-Bar/actions/runs/46717019443/job/142891783316)

On December 1, 2026, the archived standard Linux package listed below passed both actions with Xfce 4.20.4, Openbox, Xvfb and Ayatana StatusNotifier on a private D-Bus session. The desktop entry launched the executable from the unpacked package. Both recalls preserved PID 110534 and XID 10485763. The Ubuntu 24.04 hosted job installed the package through APT and repeated both actions on Xfce 4.18.4 with PID 13738 and XID 12582915 before purging it. Native Wayland shells, physical desktops, other tray hosts and login after reboot remain open. [Installed tray smoke](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697141209/artifacts/15513599304)

## Linux Start at login

In Settings, **Start at login** creates `autostart/Glance Bar.desktop` beneath the user’s XDG configuration directory. The default is `~/.config/autostart/Glance Bar.desktop`, which also reads existing registrations from earlier builds. The entry launches the executable with `--minimized`. A normal desktop launch still shows the bar. Switching Start at login off removes the user’s entry.

The standard Linux smoke enables the switch in WebKit, examines the generated desktop entry, quits from the real Xfce tray and launches that entry through GIO. It checks the new process’s executable and arguments, observes it alive and hidden for three seconds, then uses the tray to recall Resident and open Settings. The switch must still be enabled across the launch. Turning it off must remove the same XDG file. A release build passed this sequence on Xfce 4.20.4 and Openbox using a fresh home, a separate XDG configuration directory and an executable path containing spaces. [Tray and login observer](../../scripts/smoke-installed-tray.py)

On December 1, 2026, the hosted Ubuntu 24.04 job installed the standard .deb for `d4a167a`, SHA-256 `2013f21e8fafafed25b42aa75c09d978533751e0a71bdbaf3a95deaa07769263`. On Xfce Panel 4.18.4, Settings registered `/usr/bin/glance-bar --minimized`. GIO launched hidden PID 13368, the tray recalled that process, Settings removed the entry, and the job purged the package. [Package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46699755612/artifacts/15517830621) · [Installed smoke log](https://github.com/Team-Novara/Glance-Bar/actions/runs/46699755612/artifacts/15518815208)

A separate session-manager check used the same archived package with Xfce Session 4.20.2, Xfwm 4.20.0 and Panel 4.20.4. Settings generated the registration on a private profile. On a fresh Xvfb display and D-Bus session for that profile, starting `xfce4-session` itself launched the registered executable from a path containing a space and a literal percent sign. Glance Bar stayed hidden until the tray recalled PID 125547 and XID 18874371. After Settings removed the entry, a second fresh Xfce session showed no Glance Bar tray item or window during ten seconds of observation. A physical display-manager login after reboot and native Wayland sessions remain open.

A private Linux profile with a read-only autostart directory also exercised the native commands through the real WebKit page. Enabling and disabling returned operation-specific permission errors to JavaScript. The rejected responses contained no filesystem path, and restoring write access allowed both operations to succeed.

## Linux preference persistence

The standard package smoke uses the actual WebKit Settings controls to select English and then Simplified Chinese, and enable Lock Position. It checks the native StatusNotifier labels and the GTK context menu. After Quit and relaunch through the installed desktop entry, a new PID must restore the Chinese tray and Settings and the checked native lock item. Toggling the native item must update Settings and the preferences file. The check then returns the product to English and unlocked for the other package checks. [Preference observer](../../scripts/smoke-installed-preferences.py)

Ubuntu 24.04 installed the standard Debian package from commit `40fc8b5` through APT. On Xfce 4.18.4/Openbox under X11, Quit ended PID 4014 and the desktop entry launched PID 4120. The new process restored Chinese and the native lock checkmark. The remaining tray, hidden-login and package purge checks also passed. An independent Debian Xfce 4.20.4/Openbox session reproduced the preference round trip using the same package. [Hosted run](https://github.com/Team-Novara/Glance-Bar/actions/runs/46726157882/job/142924597524) · [Standard package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46720283675/artifacts/15527240580) · [X11 transcript](https://github.com/Team-Novara/Glance-Bar/actions/runs/46726157882/artifacts/15528602855)

## Apple Silicon Downloads validation build

Run **Actions → Installed macOS download-card validation → Run workflow**, or push a revision to a branch under `mac-download-preview/`. The workflow packages the production frontend with the `macos-downloads-validation` Cargo feature, downloads the artifact by ID, checks the commit and SHA-256, then launches the installed app through Launch Services. The unnotarized ZIP contains an ad hoc signed arm64 app. [Workflow](../../.github/workflows/macos-download-package.yml)

The disposable desktop's Chrome and Firefox each download two files from a loopback server. For each browser, the check requires the installed window to show Resident, Downloading, 2 downloads, Downloading, Download ended and Resident, then repeats one transfer to verify recovery. It reads the app's accessibility tree or recognizes text in that app's compact window when the account already permits it. The run fails if it cannot verify the visible card. The transcript identifies the observation method. Accessibility checks reject action buttons in the read-only card. Window OCR verifies visible text only. The workflow removes its test installation after the run. A user desktop is still required to verify the privacy prompt, denial and re-grant. [Browser procedure](TEST_STRATEGY.md#macos-download-observation)

On Apple Silicon, Chrome 158.0.8127.37 and Firefox 160.0.1 each exercised the complete sequence in the same installed process. The accessibility tree showed zero web buttons on all twelve active and ended checks. The validation ZIP from commit `9d74f56` has SHA-256 `82d33b6fd28cae78f263ccc2877e8d58efd485b180fb8fac3255f8253a4a7551`. Both browsers also passed on macOS 26 with the earlier archive from `e2b3d9e`. [Validation package](https://github.com/Team-Novara/Glance-Bar/actions/runs/46722625831/artifacts/15535817035) · [Installed package transcript](https://github.com/Team-Novara/Glance-Bar/actions/runs/46722625831/artifacts/15535522848) · [macOS 26 same-archive replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46722686824/job/142912090818)

## Linux MPRIS validation build

The additional `package-x86_64-unknown-linux-gnu-mpris-validation-<commit>-attempt<N>` artifact contains a .deb with an `mpris-validation` package version and a `feature.txt` manifest. This build opts into the Cargo feature `linux-mpris-validation`. The standard Linux artifact uses the default feature set. Install one flavor at a time on a test machine, since both own the same Debian package name and desktop entry.

The validation job opens the installed desktop entry on a private session bus and verifies the initial Resident card. It starts two independent VLC instances with tagged tracks, changes the selected player's track and closes that player. For each transition, the same WebKit window must expose the current title and artist through AT-SPI, with no transport buttons. After the remaining player exits, Resident metrics must stay visible beyond the normal eight-second rotation. The associated smoke artifact contains the results. Physical Linux desktop and player coverage remains in the [platform checklist](../plans/STAGE6_CROSS_PLATFORM_DESIGN.md).

## Combined Ubuntu x64 desktop preview

To build only the combined preview, enable **Build only the four-feature Ubuntu x64 desktop preview** in the manual workflow, or push the integrated revision to `platform-build/linux-desktop-preview/<name>`. The default workflow continues to build the standard Ubuntu and Apple Silicon packages and the media-only Ubuntu validation package.

Download `package-x86_64-unknown-linux-gnu-desktop-preview-<commit>-attempt<N>`. Check `commit.txt`, run `sha256sum --check SHA256SUMS` in the extracted directory and inspect `feature.txt`. The Debian version ends in `-desktop-preview`. The package uses the existing `glance-bar` name and desktop launcher, so install it on a clean test machine.

The four features and the tests against the downloaded and installed executable are:

| Feature | Observable behavior |
|---|---|
| `linux-mpris-validation` | A real VLC session displays its title and artist without transport controls. Resident returns after VLC exits. |
| `linux-focus-validation` | Changing the private GNOME notification-banners preference displays active and ended Focus cards, followed by Resident. |
| `linux-downloads-validation` | Chromium downloads from a private loopback server into the configured XDG directory. The bar reports activity and an unknown outcome when the transfer ends, then returns to Resident. |
| `linux-x11-window-validation` | The installed bar and a second GTK window exercise real Settings, relative stacking, and foreground fullscreen transitions on Openbox/Xvfb. |

A physical desktop test still needs GNOME or KDE session behavior, XWayland stacking, multi-display operation, and reboot/login. Native Wayland window policy stays unavailable. Standard distributions keep their default features.

### Verified combined preview · 2026-12-01

Ubuntu 24.04 built `Glance Bar_1.0.0-desktop-preview_amd64.deb` from integration commit `47cc97601d4daa7419f1971f0d53599729845758`. The job downloaded artifact `15515395417`, verified its ZIP digest and Debian checksum, installed the package with APT, and passed all four desktop checks above. After purge, it confirmed removal of the dpkg record, executable and desktop launcher. [Download the package archive](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697184972/artifacts/15515395417) · [Ubuntu job](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697184972/job/142820321466) · [Installed desktop test log](https://github.com/Team-Novara/Glance-Bar/actions/runs/46697184972/artifacts/15515335524)

```text
27e157a6d5650dd11194140e0fb2382d18c0b120d63b792c2d57b9f35df3eba2  Glance Bar_1.0.0-desktop-preview_amd64.deb
```

## Verified integration packages · 2026-12-01

All three files below came from integration commit `cf95fa3ed539cc331445c4fb074502df6be12992`. Each checksum covers the installable file inside its GitHub Actions artifact. GitHub lists these artifacts through March 1, 2027. [Build record](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538)

| Build | Download | SHA-256 |
| --- | --- | --- |
| Apple Silicon app | [Glance-Bar-arm64.app.zip](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/artifacts/15505207055) | `25845fe9b22e91577221e2d50fa80e8fdf7f658f0181fe00dfc7338fdad11a58` |
| Linux x64 standard | [Glance Bar_1.0.0_amd64.deb](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/artifacts/15504891198) | `e55998ce4aa0afd7c47ec47dc3dbe5d6d25f31b03de02e4784b78142de288f9d` |
| Linux x64 MPRIS validation | [Glance Bar_1.0.0-mpris-validation_amd64.deb](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/artifacts/15504762764) | `dbf9f3bcdc787fda312c0bbdd6bbddcb13a4db9c3e42657feeecbb45e563903f` |

- On Ubuntu 24.04, the standard and opt-in packages both launched the installed desktop entry, created a visible window under X11 and purged cleanly. With VLC playing a tagged fixture, the opt-in bar exposed the title and artist through WebKit accessibility, with zero transport buttons. The Resident card stayed visible for ten seconds after VLC exited. [Standard package check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/job/142749507800) · [Installed VLC check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/job/142749507700)
- On macOS 15, the first observer reported a cleanup failure. A corrected observer verified the same archive and checksum, identified the compact window and clicked the application’s own menu-bar item. The hidden login launch and both Finder reopens preserved their respective process identity. Verification used the login argument on a hosted Mac. A real login after reboot, Gatekeeper distribution and multi-display Spaces remain open. [Original check](https://github.com/Team-Novara/Glance-Bar/actions/runs/46677550538/job/142749506999) · [Same-archive replay](https://github.com/Team-Novara/Glance-Bar/actions/runs/46681916617/job/142765302435)
