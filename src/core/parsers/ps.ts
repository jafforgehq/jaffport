import type { ProcessInfo, ProcessTable } from '../../shared/types';

const ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/;
const COMM = /^\s*(\d+)\s+(.*)$/;

/**
 * Builds the process table from two `ps` calls (run with `LC_ALL=C`):
 * `-o pid=,ppid=,uid=,lstart=,command=` and `-o pid=,comm=`.
 */
export function parseProcesses(psOutput: string, commOutput: string): ProcessTable {
  const executables = new Map<number, string>();
  for (const line of commOutput.split('\n')) {
    const match = COMM.exec(line);
    if (match) executables.set(Number(match[1]), (match[2] ?? '').trimEnd());
  }

  const table = new Map<number, ProcessInfo>();
  for (const line of psOutput.split('\n')) {
    const match = ROW.exec(line);
    if (!match) continue;
    const [, pidText, ppid, uid, startedAt = '', command = ''] = match;
    const pid = Number(pidText);
    table.set(pid, {
      pid,
      ppid: Number(ppid),
      uid: Number(uid),
      startedAt,
      command: command.trimEnd(),
      exe: executables.get(pid) ?? command.split(' ')[0] ?? '',
    });
  }
  return table;
}
