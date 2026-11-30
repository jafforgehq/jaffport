import type { Runner } from './exec';
import { parseProcesses } from './parsers/ps';
import type { ProcessTable } from '../shared/types';

export const BIN = {
  lsof: '/usr/sbin/lsof',
  netstat: '/usr/sbin/netstat',
  ps: '/bin/ps',
  launchctl: '/bin/launchctl',
  pmset: '/usr/bin/pmset',
  open: '/usr/bin/open',
} as const;

export async function processTable(run: Runner): Promise<ProcessTable> {
  const [ps, comm] = await Promise.all([
    run(BIN.ps, ['-axww', '-o', 'pid=,ppid=,uid=,lstart=,command=']),
    run(BIN.ps, ['-axww', '-o', 'pid=,comm=']),
  ]);
  const table = parseProcesses(ps.stdout, comm.stdout);
  if (table.size === 0) throw new Error('Could not read the process list.');
  return table;
}

const DOCKER_PATHS = [
  '/usr/local/bin/docker',
  '/opt/homebrew/bin/docker',
  '~/.orbstack/bin/docker',
  '~/.docker/bin/docker',
  '~/.rd/bin/docker',
  '/opt/podman/bin/podman',
  '/opt/homebrew/bin/podman',
];

/** Apps started from Finder have a bare PATH, so look in the usual places. */
export function findDocker(home: string, exists: (path: string) => boolean): string | undefined {
  return DOCKER_PATHS.map((path) => path.replace('~', home)).find(exists);
}
