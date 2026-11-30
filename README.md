<p align="center">
  <img src="build/icon.png" width="112" alt="">
</p>
<h1 align="center">Jaffport</h1>
<p align="center">
  A menu bar app for macOS and Linux that shows every local server on your computer,<br>
  the project it belongs to and what started it.
</p>
<p align="center">
  <a href="https://github.com/jafforgehq/jaffport/actions/workflows/ci.yml"><img src="https://github.com/jafforgehq/jaffport/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="MIT licence"></a>
</p>

Dev servers pile up, and coding agents start many of them. Jaffport answers
"what is holding port 3000, and who started it?" without any `lsof` guessing.

| Light | Dark |
| --- | --- |
| ![The Jaffport panel in light mode](docs/images/panel-light.png) | ![The Jaffport panel in dark mode](docs/images/panel-dark.png) |

<sub>Screenshots use made-up data.</sub>

## Features

- **No setup.** Listening TCP servers appear on their own, including ones owned by other users.
  On Linux those show their port and owner only.
- **Project and framework.** Folder, project name, git branch and one of 111 recognised tools.
- **Who started it.** Terminal, editor, coding agent, Docker or launch agent, as a chain such as
  `Ghostty › Claude Code › npm run dev`. The chain is remembered after the parent exits. When
  Jaffport never saw the parent, it says **Probably**.
- **Safe stop.** Asks politely first. **Force Stop** appears only if the server ignores that.
  Launch agents (macOS) and systemd user services (Linux) are stopped through their manager, not
  killed. If a watcher is left with nothing to run, Jaffport offers
  to **Stop It Too**. System services and the container engine are listed but cannot be stopped.
- **Start again.** Recently stopped servers restart with the same command in your terminal.
- **Docker.** Published containers get their own rows, with stop, restart and Compose project.
- **Valet and Herd.** Type a site name in the filter and press Return to open it.
- **Watched ports.** A notification when one goes down.
- **Exposure marker.** A **LAN** badge on anything other devices can reach.
- **Shortcuts.** `⌃⌥⌘J` (Linux: `Ctrl+Alt+Shift+J`) opens the panel, arrows move, Return expands, Escape backs out.
  Right-click a row for more.

## Install

### macOS

Requires macOS 13 or later, on Apple silicon or Intel.

Download the `.dmg` for your Mac from the
[latest release](https://github.com/jafforgehq/jaffport/releases/latest), open it and drag
Jaffport to Applications. The app is signed and notarised.

| Mac           | File                         |
| ------------- | ---------------------------- |
| Apple silicon | `Jaffport-<version>-arm64.dmg` |
| Intel         | `Jaffport-<version>.dmg`       |

Or build it yourself (Node.js 22.12 or later):

```sh
git clone https://github.com/jafforgehq/jaffport.git
cd jaffport
npm ci
npm run dist
open release
```

That build is ad-hoc signed. A copy you built yourself opens normally.

### Linux

Download a package from the
[latest release](https://github.com/jafforgehq/jaffport/releases/latest). Linux packages are not
signed, so compare them with `SHA256SUMS.txt` from the same release.

| Computer | Debian and Ubuntu                | Other distributions                  |
| -------- | -------------------------------- | ------------------------------------ |
| x64      | `Jaffport-<version>-amd64.deb`   | `Jaffport-<version>-x86_64.AppImage` |
| arm64    | `Jaffport-<version>-arm64.deb`   | `Jaffport-<version>-arm64.AppImage`  |

```sh
sha256sum -c SHA256SUMS.txt --ignore-missing
sudo apt install ./Jaffport-*.deb
```

Or build the packages yourself (Node.js 22.12 or later) with `npm ci && npm run dist:linux`.

- **Tray icon.** GNOME needs the
  [AppIndicator extension](https://extensions.gnome.org/extension/615/appindicator-support/).
  Choose **Open Jaffport** from the icon's menu.
- **AppImage.** It needs FUSE 2 (`libfuse2`), or set `APPIMAGE_EXTRACT_AND_RUN=1`. Where the
  distribution restricts unprivileged user namespaces (Ubuntu 23.10 and later), the AppImage
  starts **without Chromium's sandbox**. Prefer the `.deb`, which keeps it.
- **Containers** appear only if your user can run `docker ps` or `podman ps`.

## Command line

```sh
npm ci && npm run build && npm link

jaffport list                 # servers, as a table
jaffport list --json --all    # everything, for scripts
jaffport stop 3000            # graceful stop
jaffport stop 3000 --force    # SIGKILL
jaffport stop 5000 --yes      # confirm stopping a desktop app's listener
```

`*` after a port means other devices can reach it.

## How it works

On macOS, Jaffport reads what the system already knows, using `lsof`, `netstat`, `ps` and
`launchctl`. On Linux it reads `/proc` directly and asks `systemctl` about user services. When
installed, `docker` or `podman` lists containers. It uses no native modules and needs no root
access. It scans every 1.5 seconds
while the panel is open, every 5 seconds when closed (configurable), three times less often in
Low Power Mode, and once a minute when the screen is locked (macOS).

## Privacy and safety

- Jaffport makes **no network requests**. No analytics, crash reporting or update check.
- To identify who started an orphaned process, it reads that process's environment and keeps only
  seven variables that name an app ([the list](src/core/parsers/env.ts)). The rest is discarded.
- Command lines are saved locally, readable only by you, for **Start**. They can contain secrets
  if you pass secrets as arguments.
- Before every signal it re-checks the process's start time, program and command. It never signals
  system or desktop-session processes, container engines, other users' processes or itself.

See [SECURITY.md](SECURITY.md) to report a problem.

## Known limits

- Linux is tested on GitHub's Ubuntu runner only, not yet on a real desktop. The global shortcut
  may not work under Wayland, and desktop apps that listen on a port are not all hidden.
- Developed on macOS 27. On older releases, if `netstat` output is not understood, Jaffport warns
  that other users' servers may be missing.
- A server that listens only inside a container, with no published port, does not appear.
- Docker support is tested against recorded output, not yet against a running engine.
- Stop signals the process that owns the port. A supervisor that respawns instantly (such as pm2)
  will bring it back.
- `ps` does not keep quoting, so **Start** can mis-split an argument that contains spaces, unless it
  is a path that exists. Programs that rename their process cannot be started again.
- **Start** runs in Terminal, iTerm or Ghostty. With Warp selected it uses Terminal.
- No tunnels, QR codes, log viewer or auto-restart.

## Development

```sh
npm start                  # build and run
npm run check              # types, lint and every test
npm test                   # unit tests
npm run test:integration   # against real processes on your computer
npm run test:e2e           # drives the real app
```

| Folder | Contents |
| --- | --- |
| `src/core` | All logic. Plain Node, no Electron. |
| `src/main` | Electron shell and the controller. |
| `src/renderer` | The panel: plain DOM and CSS. |
| `src/cli` | The `jaffport` command. |

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [MIT](LICENSE).
