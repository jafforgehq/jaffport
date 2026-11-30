# Jaffport design

## Intent
A macOS menu bar app that shows every server listening on this Mac, the project it
belongs to and what started it, and stops or restarts it in one click. The pain it
solves: dev servers piling up, many started by coding agents. Open source, so code
and tests must be good enough to be read by strangers.

## Goals (v0.1)
- Zero-setup discovery of listening TCP servers, including root-owned ones.
- Project folder, name, git branch and framework per server.
- Launcher chain (terminal, editor, coding agent, Docker, launch agent), remembered
  after the parent exits, and clearly marked "Probably" when inferred.
- Graceful stop, force stop only on request, "Stop it too" for idle watchers.
- Recently stopped list with start again; watched ports with notifications.
- Docker containers, Valet/Herd sites, LAN-exposure marker.
- Filter, global shortcut, open in browser/editor/terminal, copy command.
- `jaffport` CLI: list (table or JSON) and stop by port.

## Non-goals
Service management (logs, health history, auto-restart), tunnels, QR codes,
auto-update, Windows or Linux.

## Anti-goals
Stopping the wrong process. Running injected shell text. Leaking environment
variables or command lines off the machine. Any network request.

## Constraints
Electron, TypeScript strict, no runtime npm dependencies, no native modules.
macOS 13+, Apple silicon and Intel.

## Approaches
1. **System tools (`lsof`, `ps`, `netstat`, `launchctl`) parsed in TypeScript.**
   No native build, testable from text fixtures, about 100 ms per scan. Picked.
2. Native addon over `libproc`. Faster, but rebuilt per Electron ABI and harder to
   contribute to and test.

UI: plain DOM and CSS (picked) over React. One panel does not justify a framework.

## Safety rules
- Re-read a process's start time and command before every signal.
- Never signal PID 0/1, other users' processes, or Jaffport itself.
- The renderer sends row ids and action names only; the main process resolves them.
- Only whitelisted environment keys are read; values other than those are discarded.
- Replayed commands are shell-quoted token by token.
- A failed scan never counts as "everything went down".
