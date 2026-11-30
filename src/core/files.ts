import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';

/** The few filesystem reads detection needs, so tests can use an in-memory tree. */
export interface Files {
  exists(path: string): boolean;
  /** Undefined when the file is missing, unreadable or larger than 1 MB. */
  read(path: string): string | undefined;
  /** Names of the directories (and links to directories) inside `path`. */
  directories(path: string): string[];
}

const MAX_BYTES = 1_000_000;

export const realFiles: Files = {
  exists: (path) => existsSync(path),
  read(path) {
    try {
      const stat = statSync(path);
      return stat.isFile() && stat.size <= MAX_BYTES ? readFileSync(path, 'utf8') : undefined;
    } catch {
      return undefined;
    }
  },
  directories(path) {
    try {
      return readdirSync(path).filter((name) => {
        try {
          return statSync(`${path}/${name}`).isDirectory();
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  },
};
