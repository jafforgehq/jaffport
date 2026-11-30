import type { ProcessInfo, ProcessTable, RecentEntry, ServerRow } from '../shared/types';
import { knownApp } from './apps';
import { basename, isShell } from './command';
import type { Runner } from './exec';
import type { Files } from './files';
import { parsePlistPath } from './parsers/launchctl';
import { BIN, findDocker, processTable } from './system';

export interface ActionDeps {
  run: Runner;
  files: Files;
  home: string;
  uid: number;
  selfPid: number;
  kill: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void;
  sleep: (ms: number) => Promise<void>;
}

/** A process left with nothing to run after its server was stopped. */
export interface Leftover {
  pid: number;
  startedAt: string;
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

export interface Target {
  pid: number;
  startedAt: string;
}

export function createActions(deps: ActionDeps) {
  const { run, files, home, uid, selfPid, kill, sleep } = deps;

  const isSame = (info: ProcessInfo | undefined, target: Target) =>
    info?.startedAt === target.startedAt;

  function refusal(info: ProcessInfo, table: ProcessTable): string | undefined {
    if (info.pid <= 1) return 'This is a system process.';
    if (info.uid !== uid) return 'This process belongs to another user.';
    for (let p: number | undefined = selfPid; p && p > 1; p = table.get(p)?.ppid) {
      if (p === info.pid) return 'Jaffport will not stop itself.';
    }
    return undefined;
  }

  /** The parent worth offering to stop: not a shell or app, and with no other work. */
  function idleParent(child: ProcessInfo, table: ProcessTable): Leftover | undefined {
    const parent = table.get(child.ppid);
    if (!parent || refusal(parent, table) || isShell(parent) || knownApp(parent)) return undefined;
    const busy = [...table.values()].some((p) => p.ppid === parent.pid && p.pid !== child.pid);
    return busy
      ? undefined
      : {
          pid: parent.pid,
          startedAt: parent.startedAt,
          name: basename(parent.command.split(' ')[0] ?? ''),
        };
  }

  async function waitForExit(target: Target): Promise<boolean> {
    for (let waited = 0; waited < GRACE_MS; waited += POLL_MS) {
      await sleep(POLL_MS);
      if (!isSame((await processTable(run)).get(target.pid), target)) return true;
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
    const table = await processTable(run);
    const info = table.get(target.pid);
    if (!info || !isSame(info, target)) return { status: 'gone' };
    const reason = refusal(info, table);
    if (reason) return { status: 'refused', reason };

    const parent = idleParent(info, table);
    try {
      kill(info.pid, options.force ? 'SIGKILL' : 'SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return { status: 'gone' };
      return { status: 'refused', reason: (error as Error).message };
    }
    if (!(await waitForExit(target))) return { status: 'still-running' };
    if (!parent) return { status: 'stopped' };
    await sleep(SETTLE_MS);
    const after = await processTable(run);
    const stillIdle =
      isSame(after.get(parent.pid), parent) &&
      ![...after.values()].some((p) => p.ppid === parent.pid);
    return stillIdle ? { status: 'stopped', leftover: parent } : { status: 'stopped' };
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
   * Stops a server the way it was started: containers through Docker, launch
   * agents by unloading them (a signal would only make launchd restart them),
   * everything else with SIGTERM.
   */
  async function stop(row: ServerRow, options: { force?: boolean } = {}): Promise<StopOutcome> {
    if (row.docker) {
      await docker('stop', row.docker.containerId);
      return { status: 'stopped' };
    }
    if (!row.canStop || row.pid === undefined || row.startedAt === undefined) {
      return { status: 'refused', reason: 'This process belongs to another user.' };
    }
    if (row.launchdLabel && !row.launchdLabel.startsWith('com.apple.')) {
      const target = `gui/${uid}/${row.launchdLabel}`;
      const plist = parsePlistPath((await run(BIN.launchctl, ['print', target])).stdout);
      if (plist) {
        await command(BIN.launchctl, ['bootout', target]);
        return { status: 'stopped', plist };
      }
    }
    return stopProcess({ pid: row.pid, startedAt: row.startedAt }, options);
  }

  /** Starts a stopped container or launch agent. Commands are replayed by `restart.ts`. */
  async function startService(entry: RecentEntry): Promise<boolean> {
    if (entry.containerId) {
      await docker('start', entry.containerId);
      return true;
    }
    if (entry.plist) {
      await command(BIN.launchctl, ['bootstrap', `gui/${uid}`, entry.plist]);
      return true;
    }
    return false;
  }

  return { stop, stopProcess, startService, docker };
}

export type Actions = ReturnType<typeof createActions>;
