import type { Listener } from '../../shared/types';

const START = String.raw`^tcp\S*\s+\d+\s+\d+\s+(\S+)\.(\d+)\s+\S+\s+LISTEN\s+`;

const FORMATS = [
  // rxbytes txbytes rhiwat shiwat name:pid state
  new RegExp(START + String.raw`(?:\d+\s+){4}.*?:(\d+)\s+[0-9a-f]{5}\s`),
  // Earlier releases: rhiwat shiwat pid epid state
  new RegExp(START + String.raw`(?:\d+\s+){2}(\d+)\s+\d+\s+(?:0x)?[0-9a-f]{4,5}\s`),
];

/**
 * Parses `netstat -anv -p tcp`. Unlike `lsof` without root it also reports
 * sockets owned by other users.
 */
export function parseNetstat(output: string): Listener[] {
  return output.split('\n').flatMap((line) => {
    const match = FORMATS.map((format) => format.exec(line)).find(Boolean);
    if (!match) return [];
    const [, address = '', port, pid] = match;
    return [{ pid: Number(pid), address, port: Number(port) }];
  });
}
