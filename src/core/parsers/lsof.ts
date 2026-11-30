import type { Listener } from '../../shared/types';

/** Parses `lsof -F pn` output for listening TCP sockets. */
export function parseListeners(output: string): Listener[] {
  const listeners: Listener[] = [];
  let pid: number | undefined;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid !== undefined) {
      const match = /^n(.+):(\d+)$/.exec(line);
      if (!match) continue;
      const [, host = '', port] = match;
      listeners.push({ pid, address: host.replace(/^\[|\]$/g, ''), port: Number(port) });
    }
  }
  return listeners;
}

/** Parses `lsof -a -d cwd -F n` output. */
export function parseCwds(output: string): Map<number, string> {
  const cwds = new Map<number, string>();
  let pid: number | undefined;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n/') && pid !== undefined) cwds.set(pid, line.slice(1));
  }
  return cwds;
}
