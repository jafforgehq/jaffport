import { execFile } from 'node:child_process';

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * For tools whose output is parsed: English dates and messages, but UTF-8 text so
 * that non-ASCII folder names survive. `LC_ALL` alone, because `ps` and `lsof`
 * fall back to escaping when categories are mixed.
 */
const QUERY_LOCALE = { LC_ALL: 'en_US.UTF-8' };

/** Runs a program without a shell. Rejects when it cannot start or times out. */
export type Runner = (file: string, args: readonly string[]) => Promise<Result>;

export function createRunner(timeoutMs = 5000, environment?: NodeJS.ProcessEnv): Runner {
  return (file, args) =>
    new Promise((resolve, reject) => {
      execFile(
        file,
        [...args],
        {
          timeout: timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
          env: environment ?? { ...process.env, ...QUERY_LOCALE },
        },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number')
            reject(new Error(error.message, { cause: error }));
          else resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
        },
      );
    });
}
