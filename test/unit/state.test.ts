import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createRunner } from '../../src/core/exec';
import { realFiles } from '../../src/core/files';
import {
  canStartAgain,
  MAX_RECENT,
  parseRecent,
  recentKey,
  updateRecent,
} from '../../src/core/history';
import { restartScript, startInTerminal } from '../../src/core/restart';
import { macSystem } from '../../src/core/mac';
import { isLowPowerMode, scanInterval } from '../../src/core/schedule';
import { DEFAULT_SETTINGS, isShortcut, parseSettings } from '../../src/core/settings';
import { jsonStore } from '../../src/core/store';
import { findSites } from '../../src/core/valet';
import { createWatcher } from '../../src/core/watch';
import type { RecentEntry, ServerRow } from '../../src/shared/types';
import { fakeFiles } from './fakes';

const dir = mkdtempSync(join(tmpdir(), 'jaffport-unit-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const server = (port: number, extra: Partial<ServerRow> = {}): ServerRow => ({
  id: `p:${port}`,
  kind: 'process',
  name: `s${port}`,
  ports: [{ port, addresses: ['*'] }],
  exposure: 'network',
  launcher: { kind: 'unknown', name: 'Unknown', guessed: true, chain: [] },
  cwd: `/p/${port}`,
  command: 'npm start',
  argv: ['npm', 'start'],
  noise: false,
  canStop: true,
  ...extra,
});

describe('exec', () => {
  it('returns output and exit codes without a shell', async () => {
    const run = createRunner();
    expect(await run('/bin/echo', ['$(id)'])).toMatchObject({ code: 0, stdout: '$(id)\n' });
    expect((await run('/usr/bin/false', [])).code).toBe(1);
  });

  it('rejects missing programs and timeouts', async () => {
    await expect(createRunner()('/nope', [])).rejects.toThrow();
    await expect(createRunner(50)('/bin/sleep', ['5'])).rejects.toThrow();
  });
});

describe('realFiles', () => {
  it('reads small files and lists directories', () => {
    mkdirSync(join(dir, 'sites', 'one'), { recursive: true });
    writeFileSync(join(dir, 'sites', 'file'), 'x');
    symlinkSync(join(dir, 'sites', 'one'), join(dir, 'sites', 'link'));
    symlinkSync(join(dir, 'gone'), join(dir, 'sites', 'broken'));
    writeFileSync(join(dir, 'big'), 'x'.repeat(1_000_001));
    expect(realFiles.exists(dir)).toBe(true);
    expect(realFiles.read(join(dir, 'sites', 'file'))).toBe('x');
    expect(realFiles.read(join(dir, 'big'))).toBeUndefined();
    expect(realFiles.read(dir)).toBeUndefined();
    expect(realFiles.read(join(dir, 'gone'))).toBeUndefined();
    expect(realFiles.directories(join(dir, 'sites')).sort()).toEqual(['link', 'one']);
    expect(realFiles.directories(join(dir, 'gone'))).toEqual([]);
  });
});

describe('jsonStore', () => {
  const parse = (v: unknown) => (typeof v === 'number' ? v : 7);

  it('persists privately and reloads', () => {
    const path = join(dir, 'deep', 'n.json');
    const store = jsonStore(path, parse);
    expect(store.get()).toBe(7);
    store.set(9);
    expect(jsonStore(path, parse).get()).toBe(9);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, 'utf8')).toBe('9');
  });

  it('survives a damaged file', () => {
    const path = join(dir, 'damaged.json');
    writeFileSync(path, '{');
    expect(jsonStore(path, parse).get()).toBe(7);
  });
});

describe('settings', () => {
  it('replaces anything invalid with defaults', () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings({
        hideNoise: 'no',
        refreshSeconds: 0,
        editor: 'toString',
        terminal: 5,
        shortcut: 'a',
        launchAtLoginAsked: 1,
        watchedPorts: 'x',
      }),
    ).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and cleans watched ports', () => {
    const parsed = parseSettings({
      hideNoise: false,
      refreshSeconds: 10,
      editor: 'zed',
      terminal: 'ghostty',
      shortcut: '',
      launchAtLoginAsked: true,
      watchedPorts: [3000, 80, 3000, 0, 70000, 1.5, '1'],
    });
    expect(parsed).toMatchObject({ editor: 'zed', shortcut: '', watchedPorts: [80, 3000] });
  });

  it('validates shortcuts', () => {
    expect(isShortcut('Command+Shift+F12')).toBe(true);
    expect(['J', 'Command+', 'Hyper+J', 'Command+JJ'].some(isShortcut)).toBe(false);
  });
});

describe('recently stopped', () => {
  it('records what disappeared, newest first, and drops what returned', () => {
    const first = updateRecent([], [server(1), server(2)], [server(2)], 100);
    expect(first.map((e) => e.name)).toEqual(['s1']);
    const second = updateRecent(first, [server(2)], [], 200);
    expect(second.map((e) => e.name)).toEqual(['s2', 's1']);
    expect(updateRecent(second, [], [server(1)], 300).map((e) => e.name)).toEqual(['s2']);
  });

  it('ignores noise and other users', () => {
    const rows = [server(1, { noise: true }), server(2, { canStop: false })];
    expect(updateRecent([], rows, [], 1)).toEqual([]);
  });

  it('keeps a plist learned while stopping', () => {
    const row = server(1, { launchdLabel: 'x' });
    const [entry] = updateRecent([], [row], [], 1);
    expect(entry?.argv).toBeUndefined();
    const merged = updateRecent([{ ...entry!, plist: '/x.plist' }], [row], [], 2);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.plist).toBe('/x.plist');
  });

  it('keys containers by id and stays bounded', () => {
    const docker = { containerId: 'c', container: 'c', image: 'i' };
    expect(recentKey(server(1, { docker }))).toBe('docker:c');
    const { cwd: _c, command: _m, ...bare } = server(1);
    expect(recentKey(bare)).toBe('cmd::1:s1');
    const many = Array.from({ length: 30 }, (_, i) => server(i + 1));
    expect(updateRecent([], many, [], 1)).toHaveLength(MAX_RECENT);
    expect(updateRecent([], [server(1, { docker })], [], 1)[0]?.containerId).toBe('c');
  });

  it('knows what can be started again', () => {
    const entry = { key: 'k', name: 'n', ports: [], stoppedAt: 1 };
    expect(canStartAgain(entry)).toBe(false);
    expect(canStartAgain({ ...entry, cwd: '/a' })).toBe(false);
    expect(canStartAgain({ ...entry, cwd: '/a', argv: ['x'] })).toBe(true);
    expect(canStartAgain({ ...entry, containerId: 'c' })).toBe(true);
    expect(canStartAgain({ ...entry, plist: '/p' })).toBe(true);
  });

  it('discards damaged entries', () => {
    const good = { key: 'k', name: 'n', ports: [1], stoppedAt: 1 };
    expect(parseRecent([good, null, { ...good, argv: [1] }, { ...good, cwd: 3 }, {}])).toEqual([
      good,
    ]);
    expect(parseRecent('x')).toEqual([]);
  });
});

describe('watched ports', () => {
  it('reports a port once, after two missed scans', () => {
    const watcher = createWatcher();
    const up = [server(3000)];
    expect(watcher.observe([3000], up)).toEqual([]);
    expect(watcher.observe([3000], [])).toEqual([]);
    expect(watcher.observe([3000], [])).toEqual([3000]);
    expect(watcher.observe([3000], [])).toEqual([]);
  });

  it('ignores restarts, ports never seen, unwatched and forgotten ports', () => {
    const watcher = createWatcher();
    const up = [server(1), server(2)];
    watcher.observe([1, 2, 3], up);
    watcher.observe([1, 2, 3], []);
    expect(watcher.observe([1, 2, 3], [server(1)])).toEqual([2]);
    watcher.forget([1]);
    expect([watcher.observe([1], []), watcher.observe([1], [])]).toEqual([[], []]);
    watcher.observe([1], up);
    watcher.observe([], []);
    watcher.observe([1], []);
    expect(watcher.observe([1], [])).toEqual([]);
  });
});

describe('schedule', () => {
  const base = { panelOpen: false, lowPower: false, locked: false, refreshSeconds: 5 };
  it('slows down when nobody is looking', () => {
    expect(scanInterval(base)).toBe(5000);
    expect(scanInterval({ ...base, panelOpen: true })).toBe(1500);
    expect(scanInterval({ ...base, lowPower: true })).toBe(15000);
    expect(scanInterval({ ...base, panelOpen: true, locked: true })).toBe(60000);
  });

  it('reads low power mode from pmset', () => {
    expect(isLowPowerMode(' lowpowermode         1\n')).toBe(true);
    expect(isLowPowerMode(' powermode            1\n')).toBe(true);
    expect(isLowPowerMode(' lowpowermode         0\n')).toBe(false);
  });
});

describe('Valet and Herd sites', () => {
  it('lists folders from both configurations without duplicates', () => {
    const files = fakeFiles({
      '/h/.config/valet/config.json': JSON.stringify({ tld: 'dev.test', paths: ['/h/Sites', 4] }),
      '/h/Library/Application Support/Herd/config/valet/config.json': JSON.stringify({
        paths: ['/h/Herd'],
        tld: 'bad tld!',
      }),
      '/h/Sites/Blog/index.php': '',
      '/h/Sites/bad name/x': '',
      '/h/Herd/shop/x': '',
    });
    expect(findSites('/h', files)).toEqual([
      { name: 'blog.dev.test', url: 'http://blog.dev.test', path: '/h/Sites/Blog' },
      { name: 'shop.test', url: 'http://shop.test', path: '/h/Herd/shop' },
    ]);
  });

  it.each(['', '{', 'null', '{"paths":"x"}'])('ignores the configuration %j', (text) => {
    expect(findSites('/h', fakeFiles({ '/h/.config/valet/config.json': text }))).toEqual([]);
  });
});

describe('start again', () => {
  const entry: RecentEntry = {
    key: 'k',
    name: 'n',
    ports: [],
    stoppedAt: 1,
    cwd: '/Users/a/My App',
    argv: ['npm', 'run', 'dev; rm -rf /'],
  };

  it('quotes everything it writes', () => {
    expect(restartScript(entry.cwd!, entry.argv!)).toBe(
      "#!/bin/zsh -il\ncd -- '/Users/a/My App' || exit 1\nnpm run 'dev; rm -rf /'\n",
    );
  });

  const runner = (code = 0, stderr = '') => vi.fn(async () => ({ code, stdout: '', stderr }));
  const mac = (run: ReturnType<typeof runner>) => macSystem({ run, uid: 501 });

  it('writes an executable script and opens it in the chosen terminal', async () => {
    const run = runner();
    const directory = join(dir, 'scripts');
    await startInTerminal(entry, { system: mac(run), directory, terminal: 'iterm' });
    const [file, args] = run.mock.calls[0] as unknown as [string, string[]];
    expect(file).toBe('/usr/bin/open');
    expect(args.slice(0, 2)).toEqual(['-a', 'iTerm']);
    expect(args[2]).toMatch(/\.command$/);
    expect(statSync(args[2]!).mode & 0o777).toBe(0o700);
  });

  it('uses Terminal when the chosen app cannot run scripts', async () => {
    const run = runner();
    await startInTerminal(entry, { system: mac(run), directory: dir, terminal: 'warp' });
    expect(run).toHaveBeenCalledWith('/usr/bin/open', ['-a', 'Terminal', expect.any(String)]);
  });

  it('explains failures', async () => {
    const options = { directory: dir, terminal: 'terminal' as const };
    const start = (what: RecentEntry, stderr: string) =>
      startInTerminal(what, { ...options, system: mac(runner(1, stderr)) });
    const { argv: _argv, ...unknown } = entry;
    await expect(start(unknown, '')).rejects.toThrow('not known');
    await expect(start(entry, 'no app')).rejects.toThrow('no app');
    await expect(start(entry, '')).rejects.toThrow('Could not open');
  });
});
