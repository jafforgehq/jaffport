import type { ChainLink, Launcher, ProcessInfo, ProcessTable } from '../shared/types';
import { appByBundle, appByTerm, isPlumbing, knownApp, type KnownApp } from './apps';
import { basename, isShell, isShellWrapper, isTitle, runnerName } from './command';
import type { EnvHints } from './parsers/env';

/** Chains seen while parents were alive, keyed by {@link processKey}. */
export type LauncherMemory = Map<string, ChainLink[]>;

export function processKey(info: ProcessInfo): string {
  return `${info.pid}:${info.startedAt}`;
}

function toLink(info: ProcessInfo): ChainLink | undefined {
  const app = knownApp(info);
  if (app) return { pid: info.pid, name: app.name, kind: app.kind, alive: true };
  if (isShell(info) || isPlumbing(info)) return undefined;
  const name = runnerName(info)
    ? info.command.replace(/^\S*\//, '').slice(0, 60)
    : basename(info.exe);
  return { pid: info.pid, name, kind: 'process', alive: true };
}

/**
 * The process a person actually typed: the outermost runner above `pid`. Only
 * shell wrappers are passed through on the way, except for a server that renamed
 * itself (`next-server`), whose own command is useless: its parents are searched
 * up to a prompt or an app such as a terminal or agent.
 */
export function typedProcess(pid: number, table: ProcessTable): ProcessInfo | undefined {
  let typed = table.get(pid);
  const seen = new Set<number>([pid]);
  const renamed = !!typed && isTitle(typed.command);
  let parent = typed?.ppid;
  while (parent !== undefined && parent > 1 && !seen.has(parent)) {
    seen.add(parent);
    const info = table.get(parent);
    if (!info || knownApp(info) || (isShell(info) && !isShellWrapper(info))) break;
    if (runnerName(info)) typed = info;
    else if (!renamed && !isShellWrapper(info)) break;
    parent = info.ppid;
  }
  return typed;
}

/** Ancestors of `pid`, outermost first, without shells and repeated apps. */
export function ancestorChain(pid: number, table: ProcessTable): ChainLink[] {
  const chain: ChainLink[] = [];
  const seen = new Set<number>([pid]);
  let parent = table.get(pid)?.ppid;
  while (parent !== undefined && parent > 1 && !seen.has(parent)) {
    seen.add(parent);
    const info = table.get(parent);
    if (!info) break;
    const link = toLink(info);
    if (link) {
      // `Claude Helper` under `Claude Helper` under `Claude` is one step.
      if (chain[0]?.name === link.name) chain[0] = link;
      else chain.unshift(link);
    }
    parent = info.ppid;
  }
  return chain;
}

/** The link worth naming: the nearest agent, else terminal or editor, else the outermost app. */
function primary(chain: readonly ChainLink[]): ChainLink | undefined {
  const nearest = (...kinds: ChainLink['kind'][]) =>
    chain.findLast((link) => kinds.includes(link.kind));
  return (
    nearest('agent') ?? nearest('terminal', 'editor') ?? chain.find((l) => l.kind !== 'process')
  );
}

function launcherFrom(chain: ChainLink[], guessed: boolean): Launcher | undefined {
  const main = primary(chain);
  if (!main || main.kind === 'process') return undefined;
  return { kind: main.kind, name: main.name, guessed, chain };
}

function fromEnvironment(env: EnvHints): KnownApp | undefined {
  if (env.CLAUDECODE) return { name: 'Claude Code', kind: 'agent' };
  if (env.CODEX_SANDBOX) return { name: 'Codex', kind: 'agent' };
  if (env.CURSOR_AGENT) return { name: 'Cursor Agent', kind: 'agent' };
  if (env.GEMINI_CLI) return { name: 'Gemini CLI', kind: 'agent' };
  return (
    (env.TERM_PROGRAM ? appByTerm(env.TERM_PROGRAM) : undefined) ??
    (env.__CFBundleIdentifier ? appByBundle(env.__CFBundleIdentifier) : undefined)
  );
}

export function detectLauncher(
  pid: number,
  table: ProcessTable,
  context: { launchdLabel?: string; env?: EnvHints; memory: LauncherMemory },
): Launcher {
  const info = table.get(pid);
  const chain = ancestorChain(pid, table);
  const { launchdLabel, env, memory } = context;
  if (launchdLabel) return { kind: 'launchd', name: launchdLabel, guessed: false, chain };
  if (!info) return { kind: 'unknown', name: 'Unknown', guessed: true, chain };

  const key = processKey(info);
  const remembered = memory.get(key);
  // The outermost remembered parent has gone from the chain: keep what we saw.
  if (remembered?.[0] && !chain.some((link) => link.pid === remembered[0]?.pid)) {
    const replay = remembered.map((link) => ({ ...link, alive: table.has(link.pid) }));
    const launcher = launcherFrom(replay, false);
    if (launcher) return launcher;
  }

  const live = launcherFrom(chain, false);
  if (live) {
    memory.set(key, chain);
    return live;
  }

  const own = knownApp(info);
  if (own) return { kind: own.kind, name: own.name, guessed: false, chain };

  const guess = env && fromEnvironment(env);
  if (guess) return { kind: guess.kind, name: guess.name, guessed: true, chain };
  return { kind: 'unknown', name: chain.at(-1)?.name ?? 'Unknown', guessed: true, chain };
}

/** True when only the environment could say what started this process. */
export function needsEnvironment(pid: number, table: ProcessTable): boolean {
  const info = table.get(pid);
  return !!info && !knownApp(info) && !launcherFrom(ancestorChain(pid, table), false);
}
