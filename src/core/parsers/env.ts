/**
 * The only environment variables Jaffport ever keeps. They identify the app that
 * started a process. Everything else, secrets included, is discarded here.
 */
export const ENV_KEYS = [
  'TERM_PROGRAM',
  '__CFBundleIdentifier',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CODEX_SANDBOX',
  'CURSOR_AGENT',
  'GEMINI_CLI',
] as const;

export type EnvHints = Partial<Record<(typeof ENV_KEYS)[number], string>>;

/** Parses `ps -Eww -o pid=,command=`, where the environment follows the arguments. */
export function parseEnvHints(output: string): Map<number, EnvHints> {
  const result = new Map<number, EnvHints>();
  for (const line of output.split('\n')) {
    const pid = /^\s*(\d+)\s/.exec(line)?.[1];
    if (!pid) continue;
    const hints: EnvHints = {};
    for (const key of ENV_KEYS) {
      // The last occurrence wins: the environment is printed after the arguments.
      const value = [...line.matchAll(new RegExp(` ${key}=([^ ]*)`, 'g'))].at(-1)?.[1];
      if (value !== undefined) hints[key] = value;
    }
    if (Object.keys(hints).length > 0) result.set(Number(pid), hints);
  }
  return result;
}
