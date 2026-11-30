import type { Listener, ProcessInfo, TerminalId } from '../shared/types';
import { basename, shellCommand, shellQuote } from './command';
import type { Runner } from './exec';
import { parseEnviron, type EnvHints } from './parsers/env';
import {
  parseCmdline,
  parseMainPids,
  parsePasswd,
  parseProcNet,
  parseStat,
  parseUid,
  parseUserService,
} from './parsers/proc';
import type { ProcFs } from './procfs';
import { catalog } from './settings';
import type { System, UnownedListener } from './system';

/** Starts a program that keeps running on its own. Rejects when it cannot be started. */
export type Launch = (file: string, args: readonly string[], cwd?: string) => Promise<void>;

export interface LinuxDeps {
  run: Runner;
  /** For stopping a service, which waits until it has exited. */
  slowRun?: Runner;
  launch: Launch;
  proc: ProcFs;
  uid: number;
  /** The user's shell, from `$SHELL`. */
  shell?: string | undefined;
}

const SYSTEMCTL = '/usr/bin/systemctl';
/** What the kernel appends to a link whose target was removed. */
const DELETED = / \(deleted\)$/;

/** How each terminal is told which folder to open, and which script to run. */
const TERMINAL_ARGUMENTS: Record<
  string,
  { folder: (path: string) => string[]; script: (path: string) => string[] }
> = {
  'x-terminal-emulator': { folder: () => [], script: (s) => ['-e', s] },
  'gnome-terminal': { folder: (p) => [`--working-directory=${p}`], script: (s) => ['--', s] },
  konsole: { folder: (p) => ['--workdir', p], script: (s) => ['-e', s] },
  'xfce4-terminal': { folder: (p) => [`--working-directory=${p}`], script: (s) => ['-x', s] },
  ghostty: { folder: (p) => [`--working-directory=${p}`], script: (s) => ['-e', s] },
  kitty: { folder: (p) => ['--directory', p], script: (s) => [s] },
  alacritty: { folder: (p) => ['--working-directory', p], script: (s) => ['-e', s] },
};

/** Tried in order for "System default", which only Debian-based systems define. */
const DEFAULT_TERMINALS = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal'];

/**
 * An interactive login shell, so version managers set up in the shell's startup file
 * are on the PATH. The window stays open if the command fails.
 */
export function linuxRestartScript(cwd: string, argv: readonly string[], shell?: string): string {
  // Only shells that read this script the same way.
  const interpreter = shell && /\/(bash|zsh)$/.test(shell) ? shell : '/bin/bash';
  return `#!${interpreter} -il
cd -- ${shellQuote(cwd)} || exit 1
${shellCommand(argv)}
code=$?
if [ "$code" -ne 0 ]; then
  echo "The command exited with status $code. Press Return to close."
  read -r _
fi
`;
}

/** Linux, read from `/proc`. No external tools are needed to look. */
export function linuxSystem(deps: LinuxDeps): System {
  const { run, launch, proc, uid } = deps;
  const slowRun = deps.slowRun ?? run;

  const pids = () => proc.list('/proc').filter((name) => /^\d+$/.test(name));

  function processInfo(pid: number, boot: string): ProcessInfo | undefined {
    const stat = parseStat(proc.read(`/proc/${pid}/stat`) ?? '');
    const owner = parseUid(proc.read(`/proc/${pid}/status`) ?? '');
    if (!stat || owner === undefined) return undefined;
    const argv = parseCmdline(proc.read(`/proc/${pid}/cmdline`) ?? '');
    const command = argv.join(' ') || `[${stat.comm}]`;
    // Only readable for your own processes.
    const link = proc.link(`/proc/${pid}/exe`)?.replace(DELETED, '');
    const [first = ''] = argv;
    // One string with spaces is a rewritten title, not an argument list.
    const exact = argv.length > 1 || (argv.length === 1 && !first.includes(' '));
    return {
      pid,
      ppid: stat.ppid,
      uid: owner,
      startedAt: `${boot}+${stat.startTicks}`,
      command,
      exe: link ?? (first.startsWith('/') && exact ? first : stat.comm),
      ...(exact ? { argv } : {}),
    };
  }

  /**
   * Which process holds each socket, for the processes this user may inspect.
   * shortcut: reads every descriptor synchronously; move off the main thread if a
   * busy machine makes the panel stutter.
   */
  function socketHolders(wanted: ReadonlySet<string>, among = pids()): Map<string, number[]> {
    const holders = new Map<string, number[]>();
    for (const pid of among) {
      for (const fd of proc.list(`/proc/${pid}/fd`)) {
        const inode = /^socket:\[(\d+)\]$/.exec(proc.link(`/proc/${pid}/fd/${fd}`) ?? '')?.[1];
        if (!inode || !wanted.has(inode)) continue;
        const list = holders.get(inode) ?? [];
        if (!list.includes(Number(pid))) holders.set(inode, [...list, Number(pid)]);
      }
    }
    return holders;
  }

  function sockets() {
    const tables = ['/proc/net/tcp', '/proc/net/tcp6'].map((path) => proc.read(path));
    if (tables.every((text) => text === undefined)) {
      throw new Error('Could not list listening ports (/proc/net is unreadable).');
    }
    return tables.flatMap((text) => parseProcNet(text ?? ''));
  }

  async function systemctl(runner: Runner, ...args: string[]): Promise<void> {
    const result = await runner(SYSTEMCTL, ['--user', ...args]);
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || `systemctl exited with ${result.code}`);
    }
  }

  /** Starts the first of `candidates` that exists. */
  async function launchFirst(
    candidates: readonly string[],
    args: (app: string) => string[],
    cwd?: string,
  ): Promise<void> {
    for (const app of candidates) {
      try {
        await launch(app, args(app), cwd);
        return;
      } catch {
        // Not installed: try the next one.
      }
    }
    throw new Error(`Could not open ${candidates.join(' or ')}. Is it installed?`);
  }

  const terminalCandidates = (app: string) =>
    app === 'x-terminal-emulator' ? DEFAULT_TERMINALS : [app];

  return {
    os: 'linux',

    processTable() {
      // Unlike the boot time, this id does not move when the clock is set.
      const boot = proc.read('/proc/sys/kernel/random/boot_id')?.trim() ?? '';
      const table = new Map<number, ProcessInfo>();
      for (const pid of pids()) {
        const info = processInfo(Number(pid), boot);
        if (info) table.set(info.pid, info);
      }
      return table.size > 0
        ? Promise.resolve(table)
        : Promise.reject(new Error('Could not read the process list.'));
    },

    listeners() {
      return new Promise((resolve) => {
        const open = sockets();
        const holders = socketHolders(new Set(open.map((s) => s.inode)));
        const users = parsePasswd(proc.read('/etc/passwd') ?? '');
        const listeners: Listener[] = [];
        const unowned: UnownedListener[] = [];
        for (const { inode, address, port, uid: owner } of open) {
          const held = holders.get(inode);
          if (held) listeners.push(...held.map((pid) => ({ pid, address, port })));
          else {
            unowned.push({ uid: owner, owner: users.get(owner) ?? String(owner), address, port });
          }
        }
        resolve({ listeners, unowned });
      });
    },

    isListening(pid) {
      const wanted = new Set(sockets().map((s) => s.inode));
      return Promise.resolve(socketHolders(wanted, [String(pid)]).size > 0);
    },

    cwds(wanted) {
      return Promise.resolve(
        new Map(
          wanted.flatMap((pid) => {
            const cwd = proc.link(`/proc/${pid}/cwd`)?.replace(DELETED, '');
            return cwd ? [[pid, cwd] as const] : [];
          }),
        ),
      );
    },

    envHints(wanted) {
      const result = new Map<number, EnvHints>();
      for (const pid of wanted) {
        const hints = parseEnviron(proc.read(`/proc/${pid}/environ`) ?? '');
        if (Object.keys(hints).length > 0) result.set(pid, hints);
      }
      return Promise.resolve(result);
    },

    async services(processes) {
      const units = new Set(
        processes
          .filter((p) => p.uid === uid)
          .flatMap((p) => parseUserService(proc.read(`/proc/${p.pid}/cgroup`) ?? '', uid) ?? []),
      );
      if (units.size === 0) return new Map();
      try {
        const properties = ['Id', 'MainPID', 'FragmentPath'].map((p) => `--property=${p}`);
        const args = ['--user', 'show', ...properties, ...units];
        return parseMainPids((await run(SYSTEMCTL, args)).stdout);
      } catch {
        return new Map();
      }
    },

    // `services` only reports units with their own file, so each can be started again.
    serviceHandle: (unit) => Promise.resolve(unit),
    stopService: (unit) => systemctl(slowRun, 'stop', unit),
    startService: (unit) => systemctl(run, 'start', unit),
    serviceStartCommand: (unit) => `systemctl --user start ${shellQuote(unit)}`,

    openApp(app, path) {
      const terminal = TERMINAL_ARGUMENTS[basename(app)];
      return terminal
        ? launchFirst(
            terminalCandidates(app),
            (name) => TERMINAL_ARGUMENTS[name]?.folder(path) ?? [],
            path,
          )
        : launchFirst([app], () => [path]);
    },

    restartScript: (cwd, argv) => linuxRestartScript(cwd, argv, deps.shell),
    scriptExtension: 'sh',

    runInTerminal(id: TerminalId, script) {
      const app = catalog('linux').terminals[id]?.app ?? 'x-terminal-emulator';
      return launchFirst(
        terminalCandidates(app),
        (name) => TERMINAL_ARGUMENTS[name]?.script(script) ?? ['-e', script],
      );
    },

    lowPower() {
      const profile = proc.read('/sys/firmware/acpi/platform_profile');
      return Promise.resolve(profile?.trim() === 'low-power');
    },
  };
}
