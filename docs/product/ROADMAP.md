# Product Roadmap

Windows field testing, Linux desktop development and macOS desktop development run in parallel. Each platform has its own validation builds and acceptance criteria. [Unified execution plan](../plans/GLANCE_BAR_PLAN.md)

## Delivery milestones — 2026-12-01

1. **Windows RC1.** The candidate is frozen at `candidate/v1.0.0-rc1`. Complete the physical media, downloads, focus and shell scenarios, the six-hour workday and two sessions with each of three testers before considering a limited release. [Windows release decision](../release/RELEASE_DECISION_TEMPLATE.md)
2. **Linux desktop.** Deliver an x64 Debian package with a desktop launcher. Exercise read-only MPRIS on the installed bar with real players, including changes, exit and recovery. Follow with X11 window behavior and GNOME/KDE focus observation. [Linux and macOS package validation](https://github.com/Team-Novara/Glance-Bar/blob/2522295eb0f7680e1fbfb9ba345b0261c0c31914/docs/qa/UNIX_PACKAGE_VALIDATION.md#verified-integration-packages--2026-12-01)
3. **macOS desktop.** Deliver an Apple Silicon app, verify launch and the Always Float preference, and test whether the public Now Playing source can observe another app. Continue with tray recall, relaunch, display changes and fullscreen Spaces on a Mac. [Platform capabilities](../plans/PLATFORM_CAPABILITY_MATRIX.md)
