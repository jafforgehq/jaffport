import { execFile } from 'node:child_process';

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program without a shell. Rejects when it cannot start or times out. */
export type Runner = (file: string, args: readonly string[]) => Promise<Result>;

export function createRunner(timeoutMs = 5000): Runner {
  return (file, args) =>
    new Promise((resolve, reject) => {
      execFile(
        file,
        [...args],
        {
          timeout: timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
          // Stable date and number formats for the parsers.
          env: { ...process.env, LC_ALL: 'C' },
        },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number')
            reject(new Error(error.message, { cause: error }));
          else resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
        },
      );
    });
}
