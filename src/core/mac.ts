import type { ProcessTable, TerminalId } from '../shared/types';
import { basename, shellQuote } from './command';
import type { Runner } from './exec';
import { parseEnvHints } from './parsers/env';
import { parseLaunchctl, parsePlistPath } from './parsers/launchctl';
import { parseCwds, parseListeners } from './parsers/lsof';
import { parseNetstat } from './parsers/netstat';
import { parseProcesses } from './parsers/ps';
import { restartScript } from './restart';
import { isLowPowerMode } from './schedule';
import { catalog } from './settings';
import type { System } from './system';

export const BIN = {
  lsof: '/usr/sbin/lsof',
  netstat: '/usr/sbin/netstat',
  ps: '/bin/ps',
  launchctl: '/bin/launchctl',
  pmset: '/usr/bin/pmset',
  open: '/usr/bin/open',
} as const;

/** macOS, read through the tools it ships with. */
export function macSystem({ run, uid }: { run: Runner; uid: number }): System {
  async function command(file: string, args: string[], failure?: string): Promise<void> {
    const result = await run(file, args);
    if (result.code !== 0) {
      throw new Error(
        failure ?? (result.stderr.trim() || `${basename(file)} exited with ${result.code}`),
      );
    }
  }

  async function processTable(): Promise<ProcessTable> {
    const [ps, comm] = await Promise.all([
      run(BIN.ps, ['-axww', '-o', 'pid=,ppid=,uid=,lstart=,command=']),
      run(BIN.ps, ['-axww', '-o', 'pid=,comm=']),
    ]);
    const table = parseProcesses(ps.stdout, comm.stdout);
    if (table.size === 0) throw new Error('Could not read the process list.');
    return table;
  }

  return {
    os: 'darwin',
    processTable,

    async listeners(warnings) {
      const [lsof, netstat] = await Promise.allSettled([
        run(BIN.lsof, ['-nP', '+c0', '-iTCP', '-sTCP:LISTEN', '-Fpn']),
        run(BIN.netstat, ['-anv', '-p', 'tcp']),
      ]);
      // lsof exits 1 both for "nothing found" and for failures; stderr tells them apart.
      const lsofOk =
        lsof.status === 'fulfilled' &&
        (lsof.value.code === 0 || lsof.value.stdout !== '' || lsof.value.stderr === '');
      if (!lsofOk) throw new Error('Could not list listening ports (lsof failed).');
      const own = parseListeners(lsof.value.stdout);
      if (netstat.status === 'rejected' || netstat.value.code !== 0) {
        warnings.push('Servers owned by other users may be missing (netstat failed).');
        return { listeners: own, unowned: [] };
      }
      const all = parseNetstat(netstat.value.stdout);
      // An unfamiliar format must not pass for "nobody else is listening".
      if (all.length === 0 && netstat.value.stdout.includes('LISTEN')) {
        warnings.push('Servers owned by other users may be missing (unfamiliar netstat output).');
      }
      const seen = new Set(own.map((l) => l.pid));
      return { listeners: [...own, ...all.filter((l) => !seen.has(l.pid))], unowned: [] };
    },

    async isListening(pid) {
      const args = ['-a', '-nP', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fpn'];
      return parseListeners((await run(BIN.lsof, args)).stdout).some((l) => l.pid === pid);
    },

    async cwds(pids) {
      const args = ['-a', '-nP', '-d', 'cwd', '-p', pids.join(','), '-Fn'];
      return parseCwds((await run(BIN.lsof, args)).stdout);
    },

    async envHints(pids) {
      const args = ['-Eww', '-o', 'pid=,command=', '-p', pids.join(',')];
      return parseEnvHints((await run(BIN.ps, args)).stdout);
    },

    async services() {
      try {
        return parseLaunchctl((await run(BIN.launchctl, ['list'])).stdout);
      } catch {
        return new Map();
      }
    },

    async serviceHandle(label) {
      return parsePlistPath((await run(BIN.launchctl, ['print', `gui/${uid}/${label}`])).stdout);
    },
    stopService: (label) => command(BIN.launchctl, ['bootout', `gui/${uid}/${label}`]),
    startService: (plist) => command(BIN.launchctl, ['bootstrap', `gui/${uid}`, plist]),
    serviceStartCommand: (plist) => `launchctl bootstrap gui/$(id -u) ${shellQuote(plist)}`,

    openApp: (app, path) =>
      command(BIN.open, ['-a', app, path], `Could not open ${app}. Is it installed?`),

    restartScript,
    scriptExtension: 'command',

    async runInTerminal(terminal: TerminalId, script) {
      const { terminals } = catalog('darwin');
      const chosen = terminals[terminal];
      const app = chosen?.runsScripts ? chosen.app : 'Terminal';
      const result = await run(BIN.open, ['-a', app, script]);
      if (result.code !== 0) throw new Error(result.stderr.trim() || `Could not open ${app}.`);
    },

    async lowPower() {
      return isLowPowerMode((await run(BIN.pmset, ['-g'])).stdout);
    },
  };
}
