// Regressions for the pre-release review. Each test failed before its fix.
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/run';
import { createActions } from '../../src/core/actions';
import { createRunner } from '../../src/core/exec';
import { recentKey, updateRecent } from '../../src/core/history';
import { typedProcess } from '../../src/core/launcher';
import { macSystem } from '../../src/core/mac';
import { parseNetstat } from '../../src/core/parsers/netstat';
import { protection } from '../../src/core/protect';
import { createScanner } from '../../src/core/scanner';
import type { ProcessInfo, ServerRow } from '../../src/shared/types';
import { fakeFiles, fakeRunner, proc, START, table, type Machine } from './fakes';

const BACKEND = '/Applications/Docker.app/Contents/MacOS/com.docker.backend';
const engine = proc(20, 1, BACKEND, { exe: BACKEND });
const system = proc(20, 1, '/System/Library/CoreServices/ControlCenter');

function actions(processes: ProcessInfo[], listening: number[] = []) {
  // launchd is always there, so the process list is never empty.
  const machine: Machine = {
    processes: [proc(1, 0, 'launchd'), ...processes],
    sockets: listening.map((pid) => [pid, '*', 80]),
  };
  const { run, calls } = fakeRunner(machine);
  const kill = vi.fn((pid: number) => {
    machine.processes = machine.processes.filter((p) => p.pid !== pid);
  });
  return {
    machine,
    calls,
    kill,
    ...createActions({
      run,
      files: fakeFiles({}),
      home: '/Users/a',
      uid: 501,
      selfPid: 90,
      kill,
      sleep: async () => {},
    }),
  };
}

const row = (info: ProcessInfo, extra: Partial<ServerRow> = {}): ServerRow => ({
  id: 'x',
  kind: 'process',
  name: 'x',
  pid: info.pid,
  startedAt: info.startedAt,
  exe: info.exe,
  processCommand: info.command,
  ports: [{ port: 3000, addresses: ['*'] }],
  exposure: 'network',
  launcher: { kind: 'unknown', name: 'Unknown', guessed: true, chain: [] },
  noise: false,
  canStop: true,
  ...extra,
});

describe('processes that must never be signalled', () => {
  it.each([
    ['the Docker engine', engine],
    [
      "Colima's port forwarder",
      proc(20, 1, 'ssh -F /Users/a/.colima/_lima/colima/ssh.config', { exe: '/usr/bin/ssh' }),
    ],
    ['a macOS service', system],
    ['a system daemon', proc(20, 1, '/usr/libexec/rapportd')],
  ])('refuses %s even if asked to force it', async (_label, info) => {
    expect(protection(info)).toBeDefined();
    const a = actions([info]);
    expect((await a.stop(row(info), { force: true })).status).toBe('refused');
    expect(a.kill).not.toHaveBeenCalled();
  });

  it('leaves ordinary servers and ssh tunnels alone', () => {
    expect(protection(proc(20, 1, 'node server.js'))).toBeUndefined();
    expect(protection(proc(20, 1, 'ssh -L 80:x:80 host', { exe: '/usr/bin/ssh' }))).toBeUndefined();
  });

  it('lists them as not stoppable, with the reason', async () => {
    const { run } = fakeRunner({ processes: [engine], sockets: [[20, '*', 6443]] });
    const scan = createScanner({
      run,
      files: fakeFiles({}),
      home: '/Users/a',
      uid: 501,
      selfPid: 90,
      memory: new Map(),
    });
    const [only] = (await scan()).servers;
    expect(only?.canStop).toBe(false);
    expect(only?.locked).toContain('container');
  });

  it('will not unload an Apple launch agent', async () => {
    const info = proc(20, 1, '/opt/x');
    const a = actions([info]);
    expect((await a.stop(row(info, { launchdLabel: 'com.apple.x' }))).status).toBe('refused');
    expect(a.kill).not.toHaveBeenCalled();
  });
});

describe('identity check', () => {
  const info = proc(20, 1, 'node server.js');

  it('refuses a process that replaced itself since the scan', async () => {
    const a = actions([proc(20, 1, 'vim notes', { startedAt: START })]);
    expect((await a.stop(row(info))).status).toBe('refused');
    expect(a.kill).not.toHaveBeenCalled();
  });

  it('checks before unloading a launch agent', async () => {
    const a = actions([proc(20, 1, 'node server.js', { startedAt: 'Sat Nov 21 1:00:00 2026' })]);
    expect(await a.stop(row(info, { launchdLabel: 'my.agent' }))).toEqual({ status: 'gone' });
    expect(a.calls.some((c) => c.includes('bootout'))).toBe(false);
  });
});

describe('stop it too', () => {
  const watcher = proc(15, 1, 'node /p/node_modules/.bin/nodemon app.js');
  const child = proc(20, 15, 'node app.js');

  it('is not offered for a parent that serves a port itself', async () => {
    const a = actions([watcher, child], [15]);
    expect(await a.stop(row(child))).toEqual({ status: 'stopped' });
  });

  it('is not offered for a program that is not a watcher', async () => {
    const a = actions([proc(15, 1, 'node api.js'), child]);
    expect(await a.stop(row(child))).toEqual({ status: 'stopped' });
  });

  it('refuses once the watcher has work again', async () => {
    const a = actions([watcher, child]);
    const outcome = await a.stop(row(child));
    if (outcome.status !== 'stopped' || !outcome.leftover) throw new Error('no offer');
    expect(await a.isIdle(outcome.leftover)).toBe(true);
    a.machine.processes.push(proc(77, 15, 'node app.js'));
    expect(await a.isIdle(outcome.leftover)).toBe(false);
    a.kill.mockClear();
    expect((await a.stopLeftover(outcome.leftover)).status).toBe('refused');
    expect(a.kill).not.toHaveBeenCalled();
    a.machine.processes = [proc(1, 0, 'launchd'), watcher];
    expect(await a.stopLeftover(outcome.leftover)).toEqual({ status: 'stopped' });
  });
});

describe('text encoding', () => {
  it('asks tools for UTF-8 text in English', async () => {
    const out = (await createRunner()('/usr/bin/env', [])).stdout;
    expect(out).toContain('LC_ALL=en_US.UTF-8');
  });

  it('gives launched apps the untouched environment', async () => {
    const run = createRunner(5000, { MARK: '1' });
    expect((await run('/usr/bin/env', [])).stdout).toBe('MARK=1\n');
  });
});

describe('typed command', () => {
  it('climbs past intermediate processes to the runner', () => {
    const t = table(
      proc(10, 1, '-zsh'),
      proc(20, 10, 'npm run dev'),
      proc(30, 20, 'sh -c next dev'),
      proc(40, 30, 'node /p/node_modules/.bin/next dev'),
      proc(50, 40, 'next-server (v15.0.0)'),
    );
    expect(typedProcess(50, t)?.pid).toBe(20);
  });

  it('does not climb past another program for a command that can be replayed', () => {
    const t = table(
      proc(10, 1, 'npm run test'),
      proc(20, 10, 'node /p/runner.js'),
      proc(30, 20, 'node server.js'),
    );
    expect(typedProcess(30, t)?.pid).toBe(30);
  });

  it('stops at an app or a prompt', () => {
    const t = table(
      proc(5, 1, 'make agents'),
      proc(10, 5, 'claude', { exe: '/usr/local/bin/claude' }),
      proc(20, 10, 'node x.js'),
    );
    expect(typedProcess(20, t)?.pid).toBe(20);
  });
});

describe('recently stopped', () => {
  const a = row(proc(1, 0, 'x'), { cwd: '/p', command: 'npm run dev' });
  const b = { ...a, ports: [{ port: 4000, addresses: ['*'] }] };

  it('tells sibling servers apart by port', () => {
    expect(recentKey(a)).not.toBe(recentKey(b));
    expect(updateRecent([], [a, b], [b], 1)).toHaveLength(1);
  });
});

describe('older netstat', () => {
  it('reads numeric pid columns', () => {
    const line =
      'tcp4       0      0  127.0.0.1.5432   *.*   LISTEN   131072 131072    812      0 0x0100 0x00000006';
    expect(parseNetstat(line)).toEqual([{ pid: 812, address: '127.0.0.1', port: 5432 }]);
  });

  it('warns when listeners exist but none can be read', async () => {
    const { run } = fakeRunner({
      processes: [proc(1, 0, 'x')],
      sockets: [],
      netstat: 'tcp4 0 0 *.80 *.* LISTEN unknown format',
    });
    const scan = createScanner({
      run,
      files: fakeFiles({}),
      home: '/h',
      uid: 501,
      selfPid: 90,
      memory: new Map(),
    });
    expect((await scan()).warnings).toEqual([expect.stringContaining('other users')]);
  });
});

describe('command line', () => {
  const cli = async (args: string[], servers: ServerRow[], plist?: string) => {
    const out: string[] = [];
    const stop = vi.fn(async () => ({
      status: 'stopped' as const,
      ...(plist ? { plist } : {}),
    }));
    const code = await runCli(args, {
      scan: async () => ({ servers, warnings: [] }),
      stop,
      out: (t) => out.push(t),
      err: (t) => out.push(t),
      version: '1',
      home: '/h',
      startCommand: macSystem({ run: createRunner(), uid: 1 }).serviceStartCommand,
    });
    return { code, stop, text: out.join('\n') };
  };
  const app = row(proc(1, 0, 'x'), { noise: true });

  it('confirms an app with --yes, which never means SIGKILL', async () => {
    expect((await cli(['stop', '3000'], [app])).text).toContain('--yes');
    expect((await cli(['stop', '3000', '--force'], [app])).code).toBe(1);
    const yes = await cli(['stop', '3000', '--yes'], [app]);
    expect(yes.stop).toHaveBeenCalledWith(app, { force: false });
  });

  it('says how to load an unloaded launch agent again', async () => {
    const result = await cli(['stop', '3000'], [row(proc(1, 0, 'x'))], '/a b/x.plist');
    expect(result.text).toContain("launchctl bootstrap gui/$(id -u) '/a b/x.plist'");
  });
});
