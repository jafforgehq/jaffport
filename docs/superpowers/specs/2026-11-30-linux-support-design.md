# Linux support: design

Approved 2026-11-30.

## Intent

Ship Jaffport on Linux with the same job: show every local server, what it belongs to and what
started it, and stop it safely.

## Approaches

1. **A backend per operating system, Linux reading `/proc` (chosen).** Exact command arguments,
   no external tools to install.
2. Parse `ss` and `lsof` on Linux. Rejected: loses argument quoting and the tools may be absent.
3. A native addon. Rejected: Jaffport has no native modules and should stay that way.

## Design

- `System` is the one interface for everything that differs: process table, listening sockets,
  working folders, environment hints, services, opening apps, restart scripts, power saving.
- Sockets of other users show a row without a process id. It cannot be stopped.
- systemd user services replace launch agents. Only a service's main process counts as that
  service, so stopping a server never takes down the terminal or app it was started in.
- System and desktop-session processes and container engines are never signalled.
- Environment hints keep the same seven variables as on macOS.
- Tray: a menu with "Open Jaffport" (indicators send no click events), panel at the top right,
  opaque background. Launch at login writes an XDG autostart file.
- Packages: AppImage and deb, x64 and arm64.

## Limits

- GNOME needs the AppIndicator extension to show the tray icon.
- The global shortcut may not work under Wayland.
- Tested on GitHub's Ubuntu runner only, not on a real desktop.
