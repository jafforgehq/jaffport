import { readdirSync, readFileSync, readlinkSync } from 'node:fs';

/** The reads the Linux backend needs, so tests can describe a machine in memory. */
export interface ProcFs {
  /** Undefined when the file is missing or belongs to someone else. */
  read(path: string): string | undefined;
  /** Where a symbolic link points, or undefined. */
  link(path: string): string | undefined;
  /** Entry names, or none when the folder cannot be read. */
  list(path: string): string[];
}

function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    // Processes exit while being read, and others are private.
    return otherwise;
  }
}

export const realProcFs: ProcFs = {
  read: (path) => attempt<string | undefined>(() => readFileSync(path, 'utf8'), undefined),
  link: (path) => attempt<string | undefined>(() => readlinkSync(path), undefined),
  list: (path) => attempt<string[]>(() => readdirSync(path), []),
};
