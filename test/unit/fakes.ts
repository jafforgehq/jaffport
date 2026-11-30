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
