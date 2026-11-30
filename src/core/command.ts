import type { ProcessInfo, ProcessTable } from '../shared/types';

export type Exists = (path: string) => boolean;

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Quotes one argument for a POSIX shell (including zsh's `=cmd` and `~` expansion). */
export function shellQuote(token: string): string {
  if (/^[A-Za-z0-9_@%+:,./-][A-Za-z0-9_@%+=:,./-]*$/.test(token)) return token;
  return `'${token.replaceAll("'", "'\\''")}'`;
}

export function shellCommand(argv: readonly string[]): string {
  return argv.map(shellQuote).join(' ');
}

export function commandWithFolder(cwd: string, argv: readonly string[]): string {
  return `cd ${shellQuote(cwd)} && ${shellCommand(argv)}`;
}

/** Rewritten process titles such as `postgres: writer` or `next-server (v15)`. */
function isTitle(command: string): boolean {
  return /^[^/\s]+: /.test(command) || /^[^/]*\(/.test(command);
}

/**
 * Splits a `ps` command line back into arguments. `ps` loses the quoting, so
 * paths with spaces are re-joined when they exist on disk. Returns undefined
 * when the text is not a command that could be run again.
 */
export function splitCommand(command: string, exe: string, exists: Exists): string[] | undefined {
  const text = command.trim();
  if (!text) return undefined;
  const startsWithExe = exe.startsWith('/') && (text === exe || text.startsWith(`${exe} `));
  if (!startsWithExe && isTitle(text)) return undefined;

  const rest = startsWithExe ? text.slice(exe.length).trim() : text;
  const words = rest ? rest.split(/\s+/) : [];
  const argv = startsWithExe ? [exe] : [];
  for (let i = 0; i < words.length; i++) {
    let word = words[i] ?? '';
    if (word.startsWith('/') && !exists(word)) {
      for (let end = i + 1; end < words.length; end++) {
        const joined = words.slice(i, end + 1).join(' ');
        if (exists(joined)) {
          word = joined;
          i = end;
          break;
        }
      }
    }
    argv.push(word);
  }
  return argv;
}

const RUNNERS =
  /^(npm|pnpm|yarn|bun|npx|bunx|nodemon|foreman|overmind|honcho|make|just|cargo|go|poetry|uv|pipenv|bundle|mix|turbo|concurrently|air|watchexec)$/;

const SHELLS = /^-?(sh|bash|zsh|fish|dash)$/;

/** True for `npm run dev` and `node /usr/local/bin/nodemon app.js` alike. */
export function runnerName(info: ProcessInfo): string | undefined {
  const [first = '', second = ''] = info.command.split(/\s+/);
  const head = basename(first);
  if (RUNNERS.test(head)) return head;
  if (/^(node|bun|ruby|python[\d.]*)$/i.test(head)) {
    const script = basename(second)
      .replace(/\.(c|m)?js$/, '')
      .replace(/-cli$/, '');
    if (RUNNERS.test(script)) return script;
  }
  return undefined;
}

export function isShell(info: ProcessInfo): boolean {
  return SHELLS.test(basename(info.command.split(/\s+/)[0] ?? ''));
}

/** A shell running one command for a parent (`sh -c vite`), not a prompt. */
export function isShellWrapper(info: ProcessInfo): boolean {
  return isShell(info) && /\s-[a-z]*c\b/.test(info.command);
}

/** The process a person actually typed: the outermost runner above `pid`. */
export function typedProcess(pid: number, table: ProcessTable): ProcessInfo | undefined {
  let typed = table.get(pid);
  let current = typed;
  const seen = new Set<number>();
  while (current && current.ppid > 1 && !seen.has(current.ppid)) {
    seen.add(current.ppid);
    current = table.get(current.ppid);
    if (!current) break;
    if (runnerName(current)) typed = current;
    else if (!isShellWrapper(current)) break;
  }
  return typed;
}
