import type { Listener } from '../../shared/types';

// proto recv send local.port foreign LISTEN rx tx rhiwat shiwat name:pid state ...
const LINE =
  /^tcp\S*\s+\d+\s+\d+\s+(\S+)\.(\d+)\s+\S+\s+LISTEN\s+(?:\d+\s+){4}.*?:(\d+)\s+[0-9a-f]{5}\s/;

/**
 * Parses `netstat -anv -p tcp`. Unlike `lsof` without root it also reports
 * sockets owned by other users.
 */
export function parseNetstat(output: string): Listener[] {
  return output.split('\n').flatMap((line) => {
    const match = LINE.exec(line);
    if (!match) return [];
    const [, address = '', port, pid] = match;
    return [{ pid: Number(pid), address, port: Number(port) }];
  });
}
