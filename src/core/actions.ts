import type { ProcessInfo, ProcessTable, RecentEntry, ServerRow } from '../shared/types';
import { basename, runnerName } from './command';
import type { Runner } from './exec';
import type { Files } from './files';
import { macSystem } from './mac';
import { protection } from './protect';
import { findDocker, type System } from './system';

export interface ActionDeps {
  run: Runner;
  files: Files;
  home: string;
  uid: number;
  selfPid: number;
  kill: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void;
  sleep: (ms: number) => Promise<void>;
  /** Defaults to macOS. */
  system?: System;
}

/** A process left with nothing to run after its server was stopped. */
export interface Leftover extends Target {
  name: string;
}

export type StopOutcome =
  | { status: 'stopped'; leftover?: Leftover; plist?: string }
  | { status: 'gone' }
  | { status: 'still-running' }
  | { status: 'refused'; reason: string };

const GRACE_MS = 5000;
const POLL_MS = 200;
/** Long enough for a watcher to start a replacement child. */
const SETTLE_MS = 700;

/** Enough of a process to be sure it is still the one that was shown. */
export interface Target {
  pid: number;
  startedAt: string;
  exe: string;
  command: string;
}

export function createActions(deps: ActionDeps) {
  const { run, files, home, uid, selfPid, kill, sleep } = deps;
  const system = deps.system ?? macSystem({ run, uid });

  /** The same process lifetime. Used while waiting, when titles may change. */
  const isAlive = (info: ProcessInfo | undefined, target: Target) =>
    info?.startedAt === target.startedAt;

  /** Reads the process table and checks the target against it before acting. */
  async function verify(target: Target) {
    const table = await system.processTable();
    const info = table.get(target.pid);
    if (!info || !isAlive(info, target)) return { failure: { status: 'gone' } as const };
    const reason =
      info.exe !== target.exe || info.command !== target.command
        ? 'The process changed since it was listed. Try again.'
        : refusal(info, table);
    if (reason) return { failure: { status: 'refused', reason } as const };
    return { info, table };
  }

  function refusal(info: ProcessInfo, table: ProcessTable): string | undefined {
    if (info.uid !== uid) return 'This process belongs to another user.';
    const locked = protection(info, system.os);
    if (locked) return locked;
    for (let p: number | undefined = selfPid; p && p > 1; p = table.get(p)?.ppid) {
      if (p === info.pid) return 'Jaffport will not stop itself.';
    }
    return undefined;
  }

  /** Nothing to do: no children and no port of its own. */
  async function hasNoWork(pid: number, table: ProcessTable, except?: number): Promise<boolean> {
    const busy = [...table.values()].some((p) => p.ppid === pid && p.pid !== except);
    return !busy && !(await system.isListening(pid));
  }

  /** The parent worth offering to stop: a watcher or runner with no other work. */
  async function idleParent(
    child: ProcessInfo,
    table: ProcessTable,
  ): Promise<Leftover | undefined> {
    const parent = table.get(child.ppid);
    if (!parent || !runnerName(parent) || refusal(parent, table)) return undefined;
    if (!(await hasNoWork(parent.pid, table, child.pid))) return undefined;
    const { pid, startedAt, exe, command } = parent;
    return { pid, startedAt, exe, command, name: runnerName(parent) ?? basename(exe) };
  }

  async function isIdle(target: Target): Promise<boolean> {
    const table = await system.processTable();
    return isAlive(table.get(target.pid), target) && (await hasNoWork(target.pid, table));
  }

  async function waitForExit(target: Target): Promise<boolean> {
    for (let waited = 0; waited < GRACE_MS; waited += POLL_MS) {
      await sleep(POLL_MS);
      if (!isAlive((await system.processTable()).get(target.pid), target)) return true;
    }
    return false;
  }

  /**
   * Signals one process after checking it is still the one that was shown:
   * the pid may have been reused since the last scan.
   */
  async function stopProcess(
    target: Target,
    options: { force?: boolean } = {},
  ): Promise<StopOutcome> {
    const checked = await verify(target);
    if (checked.failure) return checked.failure;
    const { info, table } = checked;

    const parent = await idleParent(info, table);
    try {
      kill(info.pid, options.force ? 'SIGKILL' : 'SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return { status: 'gone' };
      return { status: 'refused', reason: (error as Error).message };
    }
    if (!(await waitForExit(target))) return { status: 'still-running' };
    if (!parent) return { status: 'stopped' };
    await sleep(SETTLE_MS);
    return (await isIdle(parent)) ? { status: 'stopped', leftover: parent } : { status: 'stopped' };
  }

  /** Stops an idle watcher, if it still is one. */
  async function stopLeftover(target: Leftover): Promise<StopOutcome> {
    const table = await system.processTable();
    if (!isAlive(table.get(target.pid), target)) return { status: 'gone' };
    if (!(await hasNoWork(target.pid, table))) {
      return {
        status: 'refused',
        reason: `${target.name} has work again, so it was left running.`,
      };
    }
    return stopProcess(target);
  }

  async function command(file: string, args: string[]): Promise<void> {
    const result = await run(file, args);
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || `${basename(file)} exited with ${result.code}`);
    }
  }

  async function docker(action: 'stop' | 'start' | 'restart', containerId: string): Promise<void> {
    const binary = findDocker(home, (path) => files.exists(path));
    if (!binary) throw new Error('Docker was not found.');
    await command(binary, [action, containerId]);
  }

  /**
   * Stops a server the way it was started: containers through Docker, services
   * through their manager (which would only restart a process that was signalled),
   * everything else with SIGTERM.
   */
  async function stop(row: ServerRow, options: { force?: boolean } = {}): Promise<StopOutcome> {
    if (row.docker) {
      await docker('stop', row.docker.containerId);
      return { status: 'stopped' };
    }
    const { pid, startedAt, exe, processCommand, launchdLabel } = row;
    if (!row.canStop || pid === undefined || !startedAt || !exe || processCommand === undefined) {
      return { status: 'refused', reason: row.locked ?? 'Jaffport cannot stop this process.' };
    }
    const target = { pid, startedAt, exe, command: processCommand };
    if (launchdLabel) {
      if (launchdLabel.startsWith('com.apple.')) {
        return { status: 'refused', reason: 'This is part of macOS.' };
      }
      const checked = await verify(target);
      if (checked.failure) return checked.failure;
      const handle = await system.serviceHandle(launchdLabel);
      if (handle) {
        await system.stopService(launchdLabel);
        return { status: 'stopped', plist: handle };
      }
    }
    return stopProcess(target, options);
  }

  /** Starts a stopped container or service. Commands are replayed by `restart.ts`. */
  async function startService(entry: RecentEntry): Promise<boolean> {
    if (entry.containerId) {
      await docker('start', entry.containerId);
      return true;
    }
    if (entry.plist) {
      await system.startService(entry.plist);
      return true;
    }
    return false;
  }

  return { stop, stopLeftover, isIdle, startService, docker };
}

export type Actions = ReturnType<typeof createActions>;
