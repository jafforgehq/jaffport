import type { RecentEntry, ServerRow, Site } from '../shared/types';

/** Every word of the query must appear somewhere in the text. */
function matches(query: string, ...parts: (string | number | undefined)[]): boolean {
  const text = parts.join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export const matchServer = (query: string, s: ServerRow) =>
  matches(
    query,
    s.name,
    ...s.ports.map((p) => p.port),
    s.framework?.name,
    s.launcher.name,
    s.cwd,
    s.command,
    s.project?.branch,
    s.docker?.image,
    s.docker?.composeProject,
  );

export const matchSite = (query: string, s: Site) => matches(query, s.name, s.path);

export const matchRecent = (query: string, e: RecentEntry) =>
  matches(query, e.name, ...e.ports, e.cwd, e.command);

export function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, '~');
}

export function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
