import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Store<T> {
  get(): T;
  set(value: T): void;
}

/**
 * A small JSON file. Reads once, writes atomically, and falls back to the default
 * when the file is missing or damaged. Private to the user: command lines may
 * contain secrets.
 */
export function jsonStore<T>(path: string, parse: (value: unknown) => T): Store<T> {
  let current: T;
  try {
    current = parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    current = parse(undefined);
  }
  return {
    get: () => current,
    set(value) {
      current = value;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    },
  };
}
