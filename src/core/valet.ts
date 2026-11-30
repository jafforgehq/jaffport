import type { Site } from '../shared/types';
import type { Files } from './files';

const CONFIGS = [
  '.config/valet/config.json',
  'Library/Application Support/Herd/config/valet/config.json',
];

/** Sites served by Laravel Valet or Herd: every folder in the configured paths. */
export function findSites(home: string, files: Files): Site[] {
  const sites = new Map<string, Site>();
  for (const config of CONFIGS) {
    const text = files.read(`${home}/${config}`);
    if (!text) continue;
    let value: { paths?: unknown; tld?: unknown };
    try {
      value = (JSON.parse(text) ?? {}) as typeof value;
    } catch {
      continue;
    }
    const tld =
      typeof value.tld === 'string' && /^[a-z0-9.-]+$/i.test(value.tld) ? value.tld : 'test';
    const paths = Array.isArray(value.paths) ? value.paths : [];
    for (const parent of paths.filter((p): p is string => typeof p === 'string')) {
      for (const folder of files.directories(parent)) {
        const name = `${folder.toLowerCase()}.${tld}`;
        if (!/^[a-z0-9._-]+$/.test(name) || sites.has(name)) continue;
        sites.set(name, { name, url: `http://${name}`, path: `${parent}/${folder}` });
      }
    }
  }
  return [...sites.values()].sort((a, b) => a.name.localeCompare(b.name));
}
