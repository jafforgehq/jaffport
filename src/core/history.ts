import type { RecentEntry, ServerRow } from '../shared/types';

export const MAX_RECENT = 20;

/**
 * What makes two runs "the same server": the container, or folder, command and
 * first port (one command often starts several servers).
 */
export function recentKey(row: ServerRow): string {
  if (row.docker) return `docker:${row.docker.containerId}`;
  if (row.launchdLabel) return `launchd:${row.launchdLabel}`;
  return `cmd:${row.cwd ?? ''}:${row.ports[0]?.port ?? ''}:${row.command ?? row.name}`;
}

/** Whether Jaffport has enough to start it again. */
export function canStartAgain(entry: RecentEntry): boolean {
  return !!(entry.containerId || entry.plist || (entry.cwd && entry.argv));
}

function toEntry(row: ServerRow, now: number): RecentEntry {
  return {
    key: recentKey(row),
    name: row.name,
    ports: row.ports.map((p) => p.port),
    ...(row.cwd ? { cwd: row.cwd } : {}),
    // Launch agents are only ever restarted through launchd.
    ...(row.argv && !row.launchdLabel ? { argv: row.argv } : {}),
    ...(row.command ? { command: row.command } : {}),
    ...(row.launchdLabel ? { launchdLabel: row.launchdLabel } : {}),
    ...(row.docker ? { containerId: row.docker.containerId } : {}),
    stoppedAt: now,
  };
}

/**
 * Adds servers that disappeared since the last scan and drops entries that are
 * running again. Newest first.
 */
export function updateRecent(
  recent: readonly RecentEntry[],
  previous: readonly ServerRow[],
  current: readonly ServerRow[],
  now: number,
): RecentEntry[] {
  const running = new Set(current.map(recentKey));
  const stopped = previous
    .filter((row) => !row.noise && row.canStop && !running.has(recentKey(row)))
    .map((row) => toEntry(row, now));
  const byKey = new Map<string, RecentEntry>();
  for (const entry of [...stopped, ...recent]) {
    if (running.has(entry.key)) continue;
    const known = byKey.get(entry.key);
    // The plist path is learned at stop time, possibly before the row disappears.
    if (!known) byKey.set(entry.key, entry);
    else if (entry.plist && !known.plist) byKey.set(entry.key, { ...known, plist: entry.plist });
  }
  return [...byKey.values()].slice(0, MAX_RECENT);
}

export function parseRecent(value: unknown): RecentEntry[] {
  if (!Array.isArray(value)) return [];
  const isStrings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  return (value as Partial<RecentEntry>[])
    .filter(
      (e): e is RecentEntry =>
        typeof (e as unknown) === 'object' &&
        (e as unknown) !== null &&
        typeof e.key === 'string' &&
        typeof e.name === 'string' &&
        Array.isArray(e.ports) &&
        typeof e.stoppedAt === 'number' &&
        (e.argv === undefined || isStrings(e.argv)) &&
        [e.cwd, e.plist, e.containerId].every((v) => v === undefined || typeof v === 'string'),
    )
    .slice(0, MAX_RECENT);
}
