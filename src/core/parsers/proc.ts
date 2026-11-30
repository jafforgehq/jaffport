/** Parsers for the Linux `/proc` files Jaffport reads. */

export interface ProcSocket {
  address: string;
  port: number;
  uid: number;
  inode: string;
}

const LISTEN = '0A';

/** The kernel prints addresses as 32-bit words in host (little-endian) order. */
function bytesOf(hex: string): number[] {
  return (hex.match(/.{8}/g) ?? []).flatMap((word) =>
    (word.match(/../g) ?? []).reverse().map((byte) => parseInt(byte, 16)),
  );
}

/** Written the way `lsof` writes addresses: `*` for any, brackets removed. */
function formatAddress(hex: string): string | undefined {
  const bytes = bytesOf(hex);
  if (bytes.length !== 4 && bytes.length !== 16) return undefined;
  if (bytes.every((b) => b === 0)) return '*';
  if (bytes.length === 4) return bytes.join('.');
  const mapped = bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 255 && bytes[11] === 255;
  if (mapped) return bytes.slice(12).join('.');
  const groups = Array.from({ length: 8 }, (_, i) =>
    (((bytes[i * 2] ?? 0) << 8) | (bytes[i * 2 + 1] ?? 0)).toString(16),
  );
  return new URL(`http://[${groups.join(':')}]`).hostname.slice(1, -1);
}

/** Listening sockets from `/proc/net/tcp` or `/proc/net/tcp6`. */
export function parseProcNet(text: string): ProcSocket[] {
  return text.split('\n').flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    const [, local = '', , state] = fields;
    const uid = Number(fields[7]);
    const inode = fields[9];
    const [host = '', port = ''] = local.split(':');
    const address = formatAddress(host);
    if (state !== LISTEN || !address || !inode || !Number.isInteger(uid)) return [];
    return [{ address, port: parseInt(port, 16), uid, inode }];
  });
}

/** Parent and start time from `/proc/<pid>/stat`. The name in it may contain anything. */
export function parseStat(
  text: string,
): { comm: string; ppid: number; startTicks: string } | undefined {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return undefined;
  const rest = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const ppid = Number(rest[1]);
  const startTicks = rest[19];
  if (!Number.isInteger(ppid) || !startTicks) return undefined;
  return { comm: text.slice(open + 1, close), ppid, startTicks };
}

/** The effective user id from `/proc/<pid>/status`. */
export function parseUid(status: string): number | undefined {
  const uid = /^Uid:\s+\d+\s+(\d+)/m.exec(status)?.[1];
  return uid === undefined ? undefined : Number(uid);
}

/**
 * NUL-separated arguments. A process that renames itself leaves one string followed by
 * padding, which is told apart from real empty arguments.
 */
export function parseCmdline(text: string): string[] {
  if (text === '') return [];
  const parts = text.replace(/\0$/, '').split('\0');
  const [first = '', ...rest] = parts;
  const padded = rest.length > 0 && rest.every((p) => p.trim() === '');
  return padded && (first.includes(' ') || rest.length > 1) ? [first.trimEnd()] : parts;
}

/** User names by id, from `/etc/passwd`. */
export function parsePasswd(text: string): Map<number, string> {
  return new Map(
    text.split('\n').flatMap((line) => {
      const [name, , uid] = line.split(':');
      return name && uid && /^\d+$/.test(uid) ? [[Number(uid), name] as const] : [];
    }),
  );
}

/** The systemd user service a process runs in, from `/proc/<pid>/cgroup`. */
export function parseUserService(cgroup: string, uid: number): string | undefined {
  const path = /^0::(.+)$/m.exec(cgroup)?.[1];
  if (!path?.includes(`/user@${uid}.service/`)) return undefined;
  return path.split('/').findLast((part) => part.endsWith('.service') && !part.startsWith('user@'));
}

/** Units made on the fly, as desktops do to start applications. */
const MADE_ON_THE_FLY = /\/(transient|generator(\.early|\.late)?)\//;

/**
 * Main processes from `systemctl show -p Id -p MainPID -p FragmentPath <units...>`,
 * for units that have their own file and so can be started again.
 */
export function parseMainPids(output: string): Map<number, string> {
  const result = new Map<number, string>();
  for (const block of output.split(/\n\s*\n/)) {
    const id = /^Id=(.+)$/m.exec(block)?.[1];
    const pid = Number(/^MainPID=(\d+)$/m.exec(block)?.[1]);
    const file = /^FragmentPath=(.+)$/m.exec(block)?.[1];
    if (id && pid > 0 && file && !MADE_ON_THE_FLY.test(file)) result.set(pid, id);
  }
  return result;
}
