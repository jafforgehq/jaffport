import type { Actions, StopOutcome } from '../core/actions';
import type { ScanResult } from '../core/scanner';
import type { ServerRow } from '../shared/types';
import { isPort } from '../core/settings';

export const USAGE = `jaffport: see and stop the servers running on this computer

Usage:
  jaffport list [--json] [--all]    List servers (--all includes system and app listeners)
  jaffport stop <port> [--force]    Stop the server on a port (--force sends SIGKILL)
  jaffport stop <port> --yes        Also stop a listener that belongs to a desktop app
  jaffport --version
  jaffport --help`;

export interface CliDeps {
  scan: () => Promise<ScanResult>;
  stop: Actions['stop'];
  out: (text: string) => void;
  err: (text: string) => void;
  version: string;
  home: string;
  /** The command that starts a stopped service again. */
  startCommand: (handle: string) => string;
}

/** Process titles are untrusted text: strip anything that could drive the terminal. */
export function printable(text: string): string {
  return text.replace(/\p{Cc}|\p{Cf}/gu, ' ');
}

export function formatTable(servers: readonly ServerRow[], home: string): string {
  const rows = [
    ['PORT', 'NAME', 'FRAMEWORK', 'STARTED BY', 'PID', 'FOLDER'],
    ...servers.map((s) => [
      s.ports.map((p) => p.port).join(',') + (s.exposure === 'network' ? '*' : ''),
      s.name,
      s.framework?.name ?? '-',
      (s.launcher.guessed && s.launcher.kind !== 'unknown' ? 'probably ' : '') + s.launcher.name,
      s.pid?.toString() ?? (s.docker ? 'docker' : '-'),
      s.cwd?.startsWith(home) ? `~${s.cwd.slice(home.length)}` : (s.cwd ?? '-'),
    ]),
  ].map((row) => row.map(printable));
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => r[i]?.length ?? 0))) ?? [];
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

function describe(outcome: StopOutcome, startCommand: CliDeps['startCommand']): [number, string] {
  switch (outcome.status) {
    case 'stopped':
      if (outcome.plist) {
        return [0, `Stopped its service. Start it again with:\n  ${startCommand(outcome.plist)}`];
      }
      return [
        0,
        outcome.leftover
          ? `Stopped. Its parent ${outcome.leftover.name} (pid ${outcome.leftover.pid}) is still running.`
          : 'Stopped.',
      ];
    case 'gone':
      return [0, 'It had already exited.'];
    case 'still-running':
      return [1, 'Still running. Use --force to kill it.'];
    case 'refused':
      return [1, outcome.reason];
  }
}

/** Returns the exit code: 0 success, 1 failure, 2 wrong usage. */
export async function runCli(args: readonly string[], deps: CliDeps): Promise<number> {
  const { out, err } = deps;
  const flags = new Set(args.filter((a) => a.startsWith('-')));
  const [command, operand, ...extra] = args.filter((a) => !a.startsWith('-'));
  const only = (...allowed: string[]) => [...flags].every((f) => allowed.includes(f));
  const usage = () => {
    err(USAGE);
    return 2;
  };

  if (flags.has('--help') || flags.has('-h')) {
    out(USAGE);
    return 0;
  }
  if (flags.has('--version') || flags.has('-v')) {
    out(deps.version);
    return 0;
  }

  try {
    if (command === 'list' && operand === undefined && only('--json', '--all')) {
      const { servers, warnings } = await deps.scan();
      const shown = flags.has('--all') ? servers : servers.filter((s) => !s.noise);
      warnings.forEach(err);
      if (flags.has('--json')) out(JSON.stringify(shown, null, 2));
      else out(shown.length ? formatTable(shown, deps.home) : 'No servers are running.');
      return 0;
    }

    if (
      command === 'stop' &&
      operand !== undefined &&
      extra.length === 0 &&
      only('--force', '--yes')
    ) {
      const port = Number(operand);
      if (!/^\d+$/.test(operand) || !isPort(port)) return usage();
      const { servers } = await deps.scan();
      const matches = servers.filter((s) => s.ports.some((p) => p.port === port));
      const [match, second] = matches;
      if (!match) {
        err(`Nothing is listening on port ${port}.`);
        return 1;
      }
      if (second) {
        err(`More than one server uses port ${port}; stop it from the app:`);
        err(formatTable(matches, deps.home));
        return 1;
      }
      // An app's listener is probably not what was meant. Locked rows are refused anyway.
      if (match.noise && match.canStop && !flags.has('--yes')) {
        err(`${printable(match.name)} belongs to a desktop app. Add --yes to stop it.`);
        return 1;
      }
      const outcome = await deps.stop(match, { force: flags.has('--force') });
      const [code, message] = describe(outcome, deps.startCommand);
      (code === 0 ? out : err)(message.split('\n').map(printable).join('\n'));
      return code;
    }
    return usage();
  } catch (error) {
    err((error as Error).message);
    return 1;
  }
}
