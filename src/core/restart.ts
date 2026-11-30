import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { RecentEntry, TerminalId } from '../shared/types';
import { shellCommand, shellQuote } from './command';
import type { Runner } from './exec';
import { TERMINALS } from './settings';
import { BIN } from './system';

/**
 * An interactive login shell, so version managers set up in `.zshrc` are on the
 * PATH. The window stays open if the command fails.
 */
export function restartScript(cwd: string, argv: readonly string[]): string {
  return `#!/bin/zsh -il
cd -- ${shellQuote(cwd)} || exit 1
${shellCommand(argv)}
`;
}

/** Runs a stopped server's command again in the user's terminal. */
export async function startInTerminal(
  entry: RecentEntry,
  options: { run: Runner; directory: string; terminal: TerminalId },
): Promise<void> {
  const { cwd, argv, key } = entry;
  if (!cwd || !argv?.length) throw new Error('The command for this server is not known.');
  mkdirSync(options.directory, { recursive: true });
  const name = createHash('sha256').update(key).digest('hex').slice(0, 16);
  const path = join(options.directory, `${name}.command`);
  writeFileSync(path, restartScript(cwd, argv));
  chmodSync(path, 0o700);
  const terminal = TERMINALS[options.terminal];
  const app = terminal.runsScripts ? terminal.app : TERMINALS.terminal.app;
  const result = await options.run(BIN.open, ['-a', app, path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Could not open ${app}.`);
}
