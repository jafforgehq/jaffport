import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StopOutcome } from '../../src/core/actions';
import type { ScanResult } from '../../src/core/scanner';
import { macSystem } from '../../src/core/mac';
import { parseSettings } from '../../src/core/settings';
import type { Store } from '../../src/core/store';
import { parseMemory, serializeMemory } from '../../src/core/memory';
import { createController, type Platform } from '../../src/main/controller';
import { rowMenu } from '../../src/main/menu';
import { lanAddress, panelPosition } from '../../src/main/position';
import { parseAction, type Action } from '../../src/shared/ipc';
import type { ChainLink, RecentEntry, ServerRow, Settings } from '../../src/shared/types';
import { fakeFiles } from './fakes';

const scripts = mkdtempSync(join(tmpdir(), 'jaffport-ctl-'));
afterAll(() => rmSync(scripts, { recursive: true, force: true }));
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const server = (port: number, extra: Partial<ServerRow> = {}): ServerRow => ({
  id: `p:${port}`,
  kind: 'process',
  name: `s${port}`,
  pid: port,
  startedAt: 'now',
  ports: [{ port, addresses: ['127.0.0.1'] }],
  exposure: 'local',
  launcher: { kind: 'terminal', name: 'Ghostty', guessed: false, chain: [] },
  project: { name: 'p', root: '/p' },
  cwd: '/p/app',
  command: 'npm start',
  argv: ['npm', 'start'],
  noise: false,
  canStop: true,
  ...extra,
});

function memoryStore<T>(initial: T): Store<T> & { writes: number } {
  let value = initial;
  return {
    writes: 0,
    get: () => value,
    set(next) {
      value = next;
      this.writes++;
    },
  };
}

function setup(initial: ServerRow[] = [server(3000)], settings: Partial<Settings> = {}) {
  const world = {
    servers: initial,
    warnings: [] as string[],
    failure: undefined as string | undefined,
    outcome: { status: 'stopped' } as StopOutcome,
    power: ' lowpowermode 0',
    shortcutTaken: '',
    time: 0,
  };
  const scan = vi.fn(async (): Promise<ScanResult> => {
    if (world.failure) throw new Error(world.failure);
    return { servers: world.servers, warnings: world.warnings };
  });
  const actions = {
    stop: vi.fn(async (row: ServerRow) => {
      if (world.outcome.status === 'stopped') {
        world.servers = world.servers.filter((s) => s.id !== row.id);
      }
      return world.outcome;
    }),
    stopLeftover: vi.fn(async () => world.outcome),
    isIdle: vi.fn(async () => true),
    startService: vi.fn(async (_entry: RecentEntry) => false),
    docker: vi.fn(async () => {}),
  };
  const run = vi.fn(async () => ({ code: 0, stdout: world.power, stderr: '' }));
  const platform = {
    copy: vi.fn(async () => {}),
    openUrl: vi.fn(async () => {}),
    notify: vi.fn(),
    getLoginItem: vi.fn(() => false),
    setLoginItem: vi.fn(),
    showMenu: vi.fn(),
    setShortcut: vi.fn((a: string) => a !== world.shortcutTaken),
    lanHost: vi.fn((): string | undefined => '10.0.0.2'),
    hide: vi.fn(),
    quit: vi.fn(),
    publish: vi.fn(),
  } satisfies Platform;
  const stores = {
    settings: memoryStore(parseSettings(settings)),
    recent: memoryStore<RecentEntry[]>([]),
    memory: memoryStore<[string, ChainLink[]][]>([]),
  };
  const memory = new Map<string, ChainLink[]>();
  const openApp = vi.fn(async () => {});
  const controller = createController({
    engine: {
      system: { ...macSystem({ run, uid: 501 }), openApp },
      files: fakeFiles({
        '/h/.config/valet/config.json': '{"paths":["/h/Sites"]}',
        '/h/Sites/blog/x': '',
      }),
      scan,
      actions: actions,
    },
    stores,
    memory,
    platform,
    home: '/h',
    scriptsDirectory: scripts,
    version: '9.9.9',
    canLaunchAtLogin: true,
    now: () => world.time,
  });
  const send = (action: Action) => controller.dispatch(action);
  return { world, scan, actions, run, openApp, platform, stores, memory, controller, send };
}

describe('scanning', () => {
  it('publishes servers and sites after the first scan', async () => {
    const t = setup();
    expect(t.controller.state().loaded).toBe(false);
    await t.controller.start();
    expect(t.platform.publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        loaded: true,
        servers: [server(3000)],
        sites: [expect.objectContaining({ name: 'blog.test' })],
        lanHost: '10.0.0.2',
        version: '9.9.9',
        askLaunchAtLogin: true,
      }),
    );
    t.controller.dispose();
  });

  it('keeps scanning on a timer, faster while the panel is open', async () => {
    const t = setup();
    await t.controller.start();
    await vi.advanceTimersByTimeAsync(4999);
    expect(t.scan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.scan).toHaveBeenCalledTimes(2);
    t.controller.setPanelOpen(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.scan).toHaveBeenCalledTimes(4);
    t.controller.setPanelOpen(false);
    t.controller.setLocked(true);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(t.scan).toHaveBeenCalledTimes(4);
    t.controller.setLocked(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.scan).toHaveBeenCalledTimes(5);
    t.controller.dispose();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(t.scan).toHaveBeenCalledTimes(5);
  });

  it('slows down in Low Power Mode and tolerates pmset failing', async () => {
    const t = setup();
    t.world.power = ' lowpowermode 1';
    await t.controller.start();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(t.scan).toHaveBeenCalledTimes(1);
    t.run.mockRejectedValue(new Error('x'));
    t.world.time = 120_000;
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.scan).toHaveBeenCalledTimes(3);
    t.controller.dispose();
  });

  it('shares one scan between overlapping requests', async () => {
    const t = setup();
    await Promise.all([t.controller.refresh(), t.controller.refresh()]);
    expect(t.scan).toHaveBeenCalledTimes(1);
  });

  it('keeps the old list and stays silent when a scan fails', async () => {
    const t = setup([server(3000)], { watchedPorts: [3000] });
    await t.controller.refresh();
    t.world.failure = 'lsof failed';
    await t.controller.refresh();
    await t.controller.refresh();
    await t.controller.refresh();
    expect(t.controller.state()).toMatchObject({ error: 'lsof failed', recent: [] });
    expect(t.controller.state().servers).toHaveLength(1);
    expect(t.platform.notify).not.toHaveBeenCalled();
    t.world.failure = undefined;
    await t.controller.refresh();
    expect(t.controller.state().error).toBeUndefined();
  });

  it('records servers that stop on their own and notifies watched ports', async () => {
    const t = setup([server(3000)], { watchedPorts: [3000] });
    await t.controller.refresh();
    t.world.servers = [];
    await t.controller.refresh();
    await t.controller.refresh();
    expect(t.controller.state().recent).toEqual([
      expect.objectContaining({ name: 's3000', canStart: true }),
    ]);
    expect(t.platform.notify).toHaveBeenCalledExactlyOnceWith(
      'Port 3000 is down',
      expect.any(String),
    );
    expect(t.stores.recent.writes).toBe(1);
  });

  it('drops saved entries that are running again at launch', async () => {
    const t = setup();
    t.stores.recent.set([
      { key: 'cmd:/p/app:3000:npm start', name: 'old', ports: [], stoppedAt: 1 },
    ]);
    await t.controller.refresh();
    expect(t.controller.state().recent).toEqual([]);
  });

  it('saves launcher memory only when it changes', async () => {
    const t = setup();
    t.memory.set('1:a', []);
    await t.controller.refresh();
    await t.controller.refresh();
    expect(t.stores.memory.writes).toBe(1);
  });
});

describe('stopping', () => {
  it('stops, remembers and does not call it an outage', async () => {
    const t = setup([server(3000)], { watchedPorts: [3000] });
    await t.controller.refresh();
    await t.send({ type: 'stop', id: 'p:3000', force: false });
    await t.controller.refresh();
    await t.controller.refresh();
    expect(t.controller.state().servers).toEqual([]);
    expect(t.controller.state().recent).toHaveLength(1);
    expect(t.platform.notify).not.toHaveBeenCalled();
  });

  it('offers force stop when ignored, and clears it once gone', async () => {
    const t = setup();
    await t.controller.refresh();
    t.world.outcome = { status: 'still-running' };
    await t.send({ type: 'stop', id: 'p:3000', force: false });
    expect(t.controller.state().stubborn).toEqual(['p:3000']);
    t.world.servers = [];
    await t.controller.refresh();
    expect(t.controller.state().stubborn).toEqual([]);
  });

  it('shows why a stop was refused or failed', async () => {
    const t = setup();
    await t.controller.refresh();
    t.world.outcome = { status: 'refused', reason: 'nope' };
    await t.send({ type: 'stop', id: 'p:3000', force: false });
    expect(t.controller.state().message).toBe('nope');
    t.actions.stop.mockRejectedValueOnce(new Error('boom'));
    await t.send({ type: 'stop', id: 'p:3000', force: false });
    expect(t.controller.state()).toMatchObject({ message: 'boom', busy: [] });
    await t.send({ type: 'dismissMessage' });
    expect(t.controller.state().message).toBeUndefined();
  });

  it('marks the row busy and ignores a second click', async () => {
    const t = setup();
    await t.controller.refresh();
    let finish = (_o: StopOutcome) => {};
    t.actions.stop.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = t.send({ type: 'stop', id: 'p:3000', force: false });
    await t.send({ type: 'stop', id: 'p:3000', force: false });
    expect(t.controller.state().busy).toEqual(['p:3000']);
    finish({ status: 'gone' });
    await first;
    expect(t.actions.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps the launch agent file for starting again', async () => {
    const t = setup([server(6379, { launchdLabel: 'redis' })]);
    await t.controller.refresh();
    t.world.outcome = { status: 'stopped', plist: '/r.plist' };
    await t.send({ type: 'stop', id: 'p:6379', force: false });
    await t.controller.refresh();
    expect(t.controller.state().recent[0]).toMatchObject({ plist: '/r.plist', canStart: true });
  });

  it('throws away a scan that started before the stop finished', async () => {
    const t = setup();
    await t.controller.refresh();
    let release = () => {};
    const stale = { servers: [server(3000)], warnings: [] };
    t.scan.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(stale))));
    const slow = t.controller.refresh();
    await vi.advanceTimersByTimeAsync(0);
    const stopping = t.send({ type: 'stop', id: 'p:3000', force: false });
    await vi.advanceTimersByTimeAsync(0);
    release();
    await Promise.all([slow, stopping]);
    expect(t.controller.state().servers).toEqual([]);
    expect(t.controller.state().recent).toHaveLength(1);
  });

  it('can stop the leftover watcher, or leave it', async () => {
    const t = setup([server(1), server(2)]);
    await t.controller.refresh();
    const leftover = { pid: 7, startedAt: 'x', exe: 'n', command: 'n', name: 'nodemon' };
    t.world.outcome = { status: 'stopped', leftover };
    await t.send({ type: 'stop', id: 'p:1', force: false });
    expect(t.controller.state().leftover).toEqual({ pid: 7, name: 'nodemon' });
    t.world.outcome = { status: 'still-running' };
    await t.send({ type: 'stopLeftover' });
    expect(t.actions.stopLeftover).toHaveBeenCalledWith(leftover);
    expect(t.controller.state()).toMatchObject({ message: 'nodemon is still running.' });
    expect(t.controller.state().leftover).toBeUndefined();

    t.world.outcome = { status: 'stopped', leftover };
    await t.send({ type: 'stop', id: 'p:2', force: false });
    t.world.outcome = { status: 'refused', reason: 'no' };
    await t.send({ type: 'stopLeftover' });
    expect(t.controller.state().message).toBe('no');
    await t.send({ type: 'stopLeftover' });
    await t.send({ type: 'dismissLeftover' });
    expect(t.actions.stopLeftover).toHaveBeenCalledTimes(2);
  });
});

describe('stale offers and hidden rows', () => {
  it('withdraws Stop It Too when the watcher gets work again', async () => {
    const t = setup([server(1)]);
    await t.controller.refresh();
    const leftover = { pid: 7, startedAt: 'x', exe: 'n', command: 'n', name: 'nodemon' };
    t.world.outcome = { status: 'stopped', leftover };
    await t.send({ type: 'stop', id: 'p:1', force: false });
    expect(t.controller.state().leftover).toBeDefined();
    t.actions.isIdle.mockResolvedValue(false);
    await t.controller.refresh();
    expect(t.controller.state().leftover).toBeUndefined();
  });

  it('remembers a hidden row that was stopped on purpose', async () => {
    const t = setup([server(1, { noise: true })]);
    await t.controller.refresh();
    await t.send({ type: 'stop', id: 'p:1', force: false });
    await t.controller.refresh();
    expect(t.controller.state().recent).toHaveLength(1);
  });
});

describe('other actions', () => {
  const docker = { containerId: 'c1', container: 'db', image: 'postgres' };

  it('starts a stopped server in the terminal', async () => {
    const t = setup();
    await t.controller.refresh();
    t.world.servers = [];
    await t.controller.refresh();
    const key = t.controller.state().recent[0]?.key ?? '';
    await t.send({ type: 'startAgain', key });
    expect(t.run).toHaveBeenCalledWith('/usr/bin/open', ['-a', 'Terminal', expect.any(String)]);
    expect(t.controller.state().message).toBe('Starting s3000…');
    t.run.mockClear();
    t.actions.startService.mockResolvedValueOnce(true);
    await t.send({ type: 'startAgain', key });
    expect(t.run).not.toHaveBeenCalledWith('/usr/bin/open', expect.anything());
    await t.send({ type: 'startAgain', key: 'missing' });
    await t.send({ type: 'forget', key });
    expect(t.controller.state().recent).toEqual([]);
  });

  it('restarts containers', async () => {
    const t = setup([server(5432, { docker }), server(1)]);
    await t.controller.refresh();
    await t.send({ type: 'restartContainer', id: 'p:5432' });
    await t.send({ type: 'restartContainer', id: 'p:1' });
    expect(t.actions.docker).toHaveBeenCalledExactlyOnceWith('restart', 'c1');
  });

  it.each([
    [['127.0.0.1'], 'http://localhost:80'],
    [['*'], 'http://localhost:80'],
    [['192.168.1.4'], 'http://192.168.1.4:80'],
    [['fd00::1'], 'http://[fd00::1]:80'],
  ])('opens %j as %s', async (addresses, url) => {
    const t = setup([server(80, { ports: [{ port: 80, addresses }] })]);
    await t.controller.refresh();
    await t.send({ type: 'open', id: 'p:80' });
    expect(t.platform.openUrl).toHaveBeenCalledWith(url);
  });

  it('opens the editor at the project and the terminal at the folder', async () => {
    const t = setup([server(1)], { editor: 'zed', terminal: 'iterm' });
    await t.controller.refresh();
    await t.send({ type: 'editor', id: 'p:1' });
    await t.send({ type: 'terminal', id: 'p:1' });
    expect(t.openApp.mock.calls).toEqual([
      ['Zed', '/p'],
      ['iTerm', '/p/app'],
    ]);
    t.openApp.mockRejectedValueOnce(new Error('no Zed'));
    await t.send({ type: 'editor', id: 'p:1' });
    expect(t.controller.state().message).toBe('no Zed');
  });

  it('copies commands, quoted', async () => {
    const { argv: _argv, ...titled } = server(2, { command: 'x; rm -rf /' });
    const t = setup([server(1, { cwd: '/a b' }), titled]);
    await t.controller.refresh();
    await t.send({ type: 'copy', id: 'p:1', withFolder: true });
    await t.send({ type: 'copy', id: 'p:1', withFolder: false });
    await t.send({ type: 'copy', id: 'p:2', withFolder: true });
    expect(t.platform.copy.mock.calls).toEqual([["cd '/a b' && npm start"], ['npm start']]);
  });

  it('ignores ids that do not exist', async () => {
    const t = setup([{ ...server(1), ports: [] }]);
    await t.controller.refresh();
    for (const type of ['open', 'editor', 'terminal', 'menu', 'restartContainer'] as const) {
      await t.send({ type, id: 'nope' });
    }
    await t.send({ type: 'open', id: 'p:1' });
    await t.send({ type: 'copy', id: 'nope', withFolder: false });
    await t.send({ type: 'stop', id: 'nope', force: true });
    await t.send({ type: 'openSite', name: 'nope' });
    expect(t.platform.openUrl).not.toHaveBeenCalled();
    expect(t.openApp).not.toHaveBeenCalled();
    expect(t.platform.showMenu).not.toHaveBeenCalled();
    expect(t.actions.stop).not.toHaveBeenCalled();
  });

  it('opens sites, menus, and handles window actions', async () => {
    const t = setup();
    await t.controller.refresh();
    await t.send({ type: 'openSite', name: 'blog.test' });
    expect(t.platform.openUrl).toHaveBeenCalledWith('http://blog.test');
    await t.send({ type: 'menu', id: 'p:3000' });
    expect(t.platform.showMenu).toHaveBeenCalled();
    await t.send({ type: 'hide' });
    await t.send({ type: 'quit' });
    await t.send({ type: 'refresh' });
    expect(t.platform.hide).toHaveBeenCalled();
    expect(t.platform.quit).toHaveBeenCalled();
    expect(t.scan).toHaveBeenCalledTimes(2);
  });

  it('watches ports and saves settings', async () => {
    const t = setup();
    await t.send({ type: 'watch', port: 80, on: true });
    await t.send({ type: 'watch', port: 22, on: true });
    await t.send({ type: 'watch', port: 80, on: false });
    await t.send({ type: 'settings', patch: { hideNoise: false } });
    expect(t.stores.settings.get()).toMatchObject({ watchedPorts: [22], hideNoise: false });
    await t.send({ type: 'loginItem', enabled: true });
    expect(t.platform.setLoginItem).toHaveBeenCalledWith(true);
    expect(t.controller.state().askLaunchAtLogin).toBe(false);
  });

  it('keeps the old shortcut when the new one is taken', async () => {
    const t = setup();
    t.world.shortcutTaken = 'Command+K';
    await t.send({ type: 'settings', patch: { shortcut: 'Command+K' } });
    expect(t.stores.settings.get().shortcut).toBe('Control+Alt+Command+J');
    expect(t.platform.setShortcut).toHaveBeenLastCalledWith('Control+Alt+Command+J');
    expect(t.controller.state().message).toContain('already used');
    await t.send({ type: 'settings', patch: { shortcut: 'Command+L' } });
    expect(t.stores.settings.get().shortcut).toBe('Command+L');
  });

  it('says when the shortcut is unavailable at launch', async () => {
    const t = setup();
    t.world.shortcutTaken = 'Control+Alt+Command+J';
    await t.controller.start();
    expect(t.controller.state().message).toContain('already used');
    t.controller.setPanelOpen(false);
    expect(t.controller.state().message).toBeUndefined();
    t.controller.dispose();
  });
});

describe('row menu', () => {
  const context = {
    settings: parseSettings({ watchedPorts: [2] }),
    editor: 'Zed',
    terminal: 'iTerm',
    stubborn: false,
  };
  const labels = (row: ServerRow, stubborn = false) =>
    rowMenu(row, { ...context, stubborn }).map((i) => (i === 'separator' ? '-' : i.label));

  it('offers what applies to the row', () => {
    expect(labels(server(1))).toEqual([
      'Open in Browser',
      'Copy Command',
      'Copy Command with Folder',
      'Open in Zed',
      'Open in iTerm',
      '-',
      'Watch Port 1',
      '-',
      'Stop',
    ]);
    expect(labels(server(2), true)).toEqual(
      expect.arrayContaining(['Stop Watching Port 2', 'Force Stop']),
    );
  });

  it('leaves out what does not', () => {
    const { cwd: _c, command: _m, argv: _a, project: _p, ...bare } = server(1);
    const database = { name: 'PostgreSQL', category: 'database' as const };
    expect(labels({ ...bare, canStop: false, framework: database })).toEqual(['-', 'Watch Port 1']);
    const container = { ...bare, docker: { containerId: 'c', container: 'c', image: 'i' } };
    expect(labels(container)).toContain('Restart Container');
    const { cwd: _c2, ...noFolder } = server(1);
    expect(labels(noFolder)).not.toContain('Copy Command with Folder');
  });
});

describe('IPC validation', () => {
  it('accepts well formed actions', () => {
    for (const action of [
      { type: 'stop', id: 'a', force: false },
      { type: 'watch', port: 1, on: true },
      { type: 'settings', patch: {} },
      { type: 'quit' },
    ]) {
      expect(parseAction(action)).toEqual(action);
    }
  });

  it.each([
    null,
    'quit',
    [],
    {},
    { type: 'toString' },
    { type: 'exec', command: 'rm' },
    { type: 'stop', id: 'a' },
    { type: 'stop', id: 5, force: false },
    { type: 'open', id: '' },
    { type: 'watch', port: 70000, on: true },
    { type: 'settings', patch: [] },
  ])('rejects %j', (value) => {
    expect(parseAction(value)).toBeUndefined();
  });
});

describe('panel placement', () => {
  const area = { x: 0, y: 25, width: 1000, height: 800 };
  it('centres under the icon and stays on screen', () => {
    const at = (x: number) =>
      panelPosition({ x, y: 0, width: 20, height: 25 }, { width: 400 }, area);
    expect(at(500)).toEqual({ x: 310, y: 29 });
    expect(at(990).x).toBe(592);
    expect(at(0).x).toBe(8);
  });

  it('picks the LAN address, preferring en interfaces', () => {
    const v4 = (address: string, internal = false) => ({ family: 'IPv4', internal, address });
    expect(
      lanAddress({
        lo0: [v4('127.0.0.1', true)],
        utun3: [v4('10.8.0.2')],
        en1: [v4('169.254.1.1')],
        en0: [{ family: 'IPv6', internal: false, address: 'fe80::1' }, v4('192.168.1.9')],
      }),
    ).toBe('192.168.1.9');
    expect(lanAddress({ x: undefined })).toBeUndefined();
  });
});

describe('launcher memory file', () => {
  it('round-trips and drops damaged entries', () => {
    const link = { pid: 1, name: 'a', kind: 'agent', alive: true } as const;
    const entries = serializeMemory(new Map([['k', [link]]]));
    expect(parseMemory([...entries, ['x'], [1, []], ['y', [null]], 'z'])).toEqual(entries);
    expect(parseMemory({})).toEqual([]);
  });
});
