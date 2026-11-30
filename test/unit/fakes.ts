import type { Result, Runner } from '../../src/core/exec';
import type { Files } from '../../src/core/files';
import type { ProcessInfo, ProcessTable } from '../../src/shared/types';

export const START = 'Fri Nov 20 10:08:42 2026';

export function proc(pid: number, ppid: number, command: string, extra: Partial<ProcessInfo> = {}) {
  return {
    pid,
    ppid,
    uid: 501,
    startedAt: START,
    command,
    exe: command.split(' ')[0] ?? '',
    ...extra,
  } satisfies ProcessInfo;
}

export function table(...processes: ProcessInfo[]): ProcessTable {
  return new Map(processes.map((p) => [p.pid, p]));
}

/** An in-memory tree: keys are file paths, parent directories exist implicitly. */
export function fakeFiles(tree: Record<string, string>): Files {
  const paths = Object.keys(tree);
  return {
    exists: (path) => paths.some((p) => p === path || p.startsWith(`${path}/`)),
    read: (path) => tree[path],
    directories: (path) => [
      ...new Set(
        paths
          .filter((p) => p.startsWith(`${path}/`))
          .map((p) => p.slice(path.length + 1).split('/'))
          .filter((parts) => parts.length > 1)
          .map((parts) => parts[0] ?? ''),
      ),
    ],
  };
}

/** Renders processes the way the two `ps` calls print them. */
export function psOutput(processes: ProcessInfo[], withComm: boolean): string {
  return processes
    .map((p) =>
      withComm ? `${p.pid} ${p.exe}` : `${p.pid} ${p.ppid} ${p.uid} ${p.startedAt} ${p.command}`,
    )
    .join('\n');
}

export interface Machine {
  processes: ProcessInfo[];
  /** `[pid, address, port]` */
  sockets: [number, string, number][];
  cwds?: Record<number, string>;
  netstat?: string;
  launchctl?: string;
  docker?: Result;
  env?: string;
  /** Programs that fail to start. */
  broken?: string[];
}

/** A command runner that answers from a mutable description of a machine. */
export function fakeRunner(machine: Machine) {
  const calls: string[][] = [];
  const ok = (stdout: string): Result => ({ code: 0, stdout, stderr: '' });
  const run: Runner = async (file, args) => {
    calls.push([file, ...args]);
    const name = file.slice(file.lastIndexOf('/') + 1);
    if (machine.broken?.includes(name)) throw new Error(`${name} timed out`);
    if (name === 'ps') {
      if (args.includes('-Eww')) return ok(machine.env ?? '');
      return ok(psOutput(machine.processes, args.includes('pid=,comm=')));
    }
    if (name === 'lsof' && args.includes('cwd')) {
      return ok(
        Object.entries(machine.cwds ?? {})
          .map(([pid, cwd]) => `p${pid}\nfcwd\nn${cwd}`)
          .join('\n'),
      );
    }
    if (name === 'lsof') {
      return ok(machine.sockets.map(([pid, a, port]) => `p${pid}\nf1\nn${a}:${port}`).join('\n'));
    }
    if (name === 'netstat') return ok(machine.netstat ?? '');
    if (name === 'launchctl') return ok(machine.launchctl ?? '');
    if (name === 'docker') return machine.docker ?? ok('');
    return ok('');
  };
  return { run, calls };
}
