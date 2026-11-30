// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../../src/preload';
import { createApp } from '../../src/renderer/app';
import { ago, matchServer, shortPath } from '../../src/renderer/filter';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import type { Action } from '../../src/shared/ipc';
import type { ServerRow, ViewState } from '../../src/shared/types';

const server = (port: number, extra: Partial<ServerRow> = {}): ServerRow => ({
  id: `p:${port}`,
  kind: 'process',
  name: `app${port}`,
  pid: port,
  ports: [{ port, addresses: ['127.0.0.1'] }],
  exposure: 'local',
  framework: { name: 'Vite', category: 'web' },
  launcher: {
    kind: 'agent',
    name: 'Claude Code',
    guessed: false,
    chain: [
      { pid: 1, name: 'Ghostty', kind: 'terminal', alive: true },
      { pid: 2, name: 'npm run dev', kind: 'process', alive: false },
    ],
  },
  cwd: '/Users/a/shop',
  command: 'npm run dev',
  argv: ['npm', 'run', 'dev'],
  noise: false,
  canStop: true,
  ...extra,
});

const base: ViewState = {
  loaded: true,
  servers: [server(3000)],
  sites: [],
  recent: [],
  warnings: [],
  busy: [],
  stubborn: [],
  settings: DEFAULT_SETTINGS,
  launchAtLogin: false,
  askLaunchAtLogin: false,
  version: '1.0.0',
  os: 'darwin',
};

let dispose = () => {};
afterEach(() => dispose());

async function mount(initial: Partial<ViewState> = {}) {
  const sent: Action[] = [];
  let push = (_s: ViewState) => {};
  const api: Api = {
    getState: async () => ({ ...base, ...initial }),
    onState: (listener) => (push = listener),
    dispatch: vi.fn(async (a: Action) => void sent.push(a)),
  };
  document.body.replaceChildren();
  ({ dispose } = createApp(document.body, api, () => 600_000));
  await Promise.resolve();
  await Promise.resolve();
  const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const key = (k: string) => $(`[data-key="${k}"]`) as HTMLButtonElement;
  const text = () => document.body.textContent;
  const press = (k: string, target: Element = document.body) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const type = (value: string) => {
    const filter = $('#filter') as HTMLInputElement;
    filter.value = value;
    filter.dispatchEvent(new Event('input'));
  };
  const update = (next: Partial<ViewState>) => push({ ...base, ...next });
  return { sent, $, key, text, press, type, update };
}

describe('filter helpers', () => {
  it('matches every word against any field', () => {
    expect(matchServer('vite 3000', server(3000))).toBe(true);
    expect(matchServer('CLAUDE shop', server(3000))).toBe(true);
    expect(matchServer('vite 4000', server(3000))).toBe(false);
  });

  it('formats paths and ages', () => {
    expect(shortPath('/Users/me/x')).toBe('~/x');
    expect(shortPath('/opt/x')).toBe('/opt/x');
    expect([0, 5 * 60_000, 3 * 3_600_000, 50 * 3_600_000].map((d) => ago(0, d))).toEqual([
      'just now',
      '5 min ago',
      '3 h ago',
      '2 d ago',
    ]);
  });
});

describe('panel', () => {
  it('lists servers with who started them', async () => {
    const t = await mount();
    expect(t.text()).toContain('Running (1)');
    expect(t.text()).toContain('Vite · Claude Code');
    expect(t.$('.badge.lan')).toBeNull();
  });

  it('treats server names as text, never markup', async () => {
    await mount({ servers: [server(1, { name: '<img src=x onerror=alert(1)>' })] });
    expect(document.querySelector('img')).toBeNull();
  });

  it.each([
    [{ kind: 'terminal', name: 'iTerm', guessed: true, chain: [] }, 'Probably iTerm'],
    [{ kind: 'unknown', name: 'Unknown', guessed: true, chain: [] }, 'Unknown launcher'],
    [{ kind: 'unknown', name: 'pm2', guessed: true, chain: [] }, 'via pm2'],
  ] as const)('labels launcher %j', async (launcher, label) => {
    const t = await mount({ servers: [server(1, { launcher: { ...launcher, chain: [] } })] });
    expect(t.text()).toContain(label);
  });

  it('shows details and sends row actions', async () => {
    const t = await mount({
      lanHost: '10.0.0.2',
      servers: [
        server(3000, {
          exposure: 'network',
          project: { name: 'x', root: '/Users/a/shop', branch: 'main' },
          ports: [{ port: 3000, addresses: ['::'] }],
        }),
      ],
    });
    t.key('row:p:3000').click();
    expect(t.text()).toContain('[::]:3000');
    expect(t.text()).toContain('http://10.0.0.2:3000');
    expect(t.text()).toContain('~/shop');
    expect(t.$('.exited').textContent).toBe('npm run dev');
    for (const k of ['open', 'editor', 'term', 'copy']) t.key(`${k}:p:3000`).click();
    t.key('watch:p:3000:3000').click();
    t.key('stop:p:3000').click();
    t.$('.row').dispatchEvent(new Event('contextmenu', { cancelable: true }));
    expect(t.sent).toEqual([
      { type: 'open', id: 'p:3000' },
      { type: 'editor', id: 'p:3000' },
      { type: 'terminal', id: 'p:3000' },
      { type: 'copy', id: 'p:3000', withFolder: true },
      { type: 'watch', port: 3000, on: true },
      { type: 'stop', id: 'p:3000', force: false },
      { type: 'menu', id: 'p:3000' },
    ]);
    t.key('row:p:3000').click();
    expect(t.$('.details')).toBeNull();
  });

  it('explains containers, guesses and other users', async () => {
    const { cwd: _c, command: _m, argv: _a, pid: _p, ...bare } = server(5432);
    const t = await mount({
      servers: [
        {
          ...bare,
          framework: { name: 'PostgreSQL', category: 'database' },
          docker: { containerId: 'c', container: 'db', image: 'postgres:16' },
          launcher: { kind: 'docker', name: 'Docker', guessed: false, chain: [] },
        },
        server(80, {
          canStop: false,
          locked: 'It belongs to another user.',
          launcher: { kind: 'terminal', name: 'iTerm', guessed: true, chain: [] },
        }),
      ],
      busy: ['p:5432'],
      settings: { ...DEFAULT_SETTINGS, watchedPorts: [5432] },
    });
    t.key('row:p:5432').click();
    t.key('row:p:80').click();
    expect(t.text()).toContain('postgres:16');
    expect(t.text()).toContain('Unwatch 5432');
    expect(t.text()).toContain('Best guess');
    expect(t.text()).toContain('belongs to another user');
    expect(t.key('stop:p:80')).toBeNull();
    expect(t.key('open:p:5432')).toBeNull();
    expect(t.key('stop:p:5432').textContent).toBe('Stopping…');
    expect(t.key('restart:p:5432').disabled).toBe(true);
    t.update({
      servers: [server(1, { docker: { containerId: 'c', container: 'db', image: 'i' } })],
    });
    t.key('row:p:1').click();
    t.key('restart:p:1').click();
    expect(t.sent.at(-1)).toEqual({ type: 'restartContainer', id: 'p:1' });
  });

  it('offers force stop for a stubborn server', async () => {
    const t = await mount({ stubborn: ['p:3000'] });
    expect(t.key('stop:p:3000').textContent).toBe('Force Stop');
    t.key('stop:p:3000').click();
    expect(t.sent).toEqual([{ type: 'stop', id: 'p:3000', force: true }]);
  });

  it('hides noise until asked, but finds it by filtering', async () => {
    const t = await mount({ servers: [server(1), server(5000, { noise: true })] });
    expect(t.text()).not.toContain('app5000');
    expect(t.text()).toContain('1 system and app listener');
    t.key('hidden:toggle').click();
    expect(t.text()).toContain('app5000');
    t.key('hidden:toggle').click();
    t.type('5000');
    expect(t.text()).toContain('app5000');
    expect(t.text()).not.toContain('app1');
  });

  it('shows all listeners when hiding is off', async () => {
    const t = await mount({
      servers: [server(1, { noise: true })],
      settings: { ...DEFAULT_SETTINGS, hideNoise: false },
    });
    expect(t.text()).toContain('app1');
    expect(t.$('footer')).toBeNull();
  });

  it.each<[Partial<ViewState>, string]>([
    [{ loaded: false, servers: [] }, 'Looking for servers…'],
    [{ servers: [] }, 'No servers are running.'],
  ])('has an empty state (%#)', async (state, message) => {
    expect((await mount(state)).text()).toContain(message);
  });

  it('says when nothing matches', async () => {
    const t = await mount();
    t.type('zzz');
    expect(t.text()).toContain('Nothing matches “zzz”.');
  });

  it('opens a single matching site with Return', async () => {
    const sites = ['blog', 'shop'].map((n) => ({
      name: `${n}.test`,
      url: `http://${n}.test`,
      path: `/Users/a/${n}`,
    }));
    const t = await mount({ sites });
    expect(t.text()).toContain('Sites (2)');
    expect(t.key('site:blog.test')).toBeNull();
    t.key('sites:toggle').click();
    t.key('site:shop.test').click();
    t.press('Enter', t.$('#filter'));
    t.type('blog');
    t.press('Enter', t.$('#filter'));
    expect(t.sent).toEqual([
      { type: 'openSite', name: 'shop.test' },
      { type: 'openSite', name: 'blog.test' },
    ]);
  });

  it('lists recently stopped servers', async () => {
    const recent = [
      { key: 'a', name: 'old', ports: [80], stoppedAt: 0, canStart: true, cwd: '/Users/a/o' },
      { key: 'b', name: 'gone', ports: [81], stoppedAt: 0, canStart: false },
    ];
    const t = await mount({ recent });
    expect(t.text()).toContain('10 min ago · ~/o');
    expect(t.key('start:b')).toBeNull();
    t.key('start:a').click();
    t.key('forget:b').click();
    expect(t.sent).toEqual([
      { type: 'startAgain', key: 'a' },
      { type: 'forget', key: 'b' },
    ]);
    t.update({ recent, busy: ['a'] });
    expect(t.key('start:a').textContent).toBe('Starting…');
  });

  it('shows banners and their actions', async () => {
    const t = await mount({
      error: 'scan broke',
      warnings: ['partial'],
      askLaunchAtLogin: true,
      leftover: { pid: 7, name: 'nodemon' },
      message: 'Copied.',
    });
    expect(t.text()).toContain('scan broke');
    expect(t.text()).toContain('partial');
    for (const k of ['login:yes', 'login:no', 'leftover:stop', 'leftover:keep', 'message:close']) {
      t.key(k).click();
    }
    expect(t.sent.map((a) => a.type)).toEqual([
      'loginItem',
      'loginItem',
      'stopLeftover',
      'dismissLeftover',
      'dismissMessage',
    ]);
  });

  it('keeps focus across updates and skips identical ones', async () => {
    const t = await mount();
    t.key('row:p:3000').focus();
    const before = t.key('row:p:3000');
    t.update({});
    expect(t.key('row:p:3000')).toBe(before);
    t.update({ servers: [server(3000), server(4000)] });
    expect(document.activeElement).toBe(t.key('row:p:3000'));
  });

  it('moves between rows with the arrow keys', async () => {
    const t = await mount({ servers: [server(1), server(2)] });
    t.$('#filter').focus();
    t.press('ArrowDown');
    t.press('ArrowDown');
    t.press('ArrowDown');
    expect(document.activeElement).toBe(t.key('row:p:2'));
    t.press('ArrowUp');
    t.press('ArrowUp');
    expect(document.activeElement).toBe(t.$('#filter'));
    t.update({ servers: [] });
    t.press('ArrowDown');
  });

  it('backs out one step with Escape', async () => {
    const t = await mount();
    t.$('.gear').click();
    t.press('Escape');
    expect(t.$('.settings')).toBeNull();
    t.type('x');
    t.press('Escape');
    expect((t.$('#filter') as HTMLInputElement).value).toBe('');
    expect(t.sent).toEqual([]);
    t.press('Escape');
    expect(t.sent).toEqual([{ type: 'hide' }]);
  });
});

describe('settings', () => {
  const change = (target: HTMLElement, value: string | boolean) => {
    const element = target as HTMLInputElement;
    if (typeof value === 'boolean') element.checked = value;
    else element.value = value;
    element.dispatchEvent(new Event('change'));
  };

  it('sends each change', async () => {
    const t = await mount({
      settings: { ...DEFAULT_SETTINGS, terminal: 'warp', watchedPorts: [80] },
    });
    t.$('.gear').click();
    expect(t.text()).toContain('“Start” uses Terminal instead.');
    change(t.$('[data-key="hideNoise"]'), false);
    change(t.$('[data-key="login"]'), true);
    change(t.$('[data-key="refresh"]'), '10');
    change(t.$('[data-key="editor"]'), 'zed');
    change(t.$('[data-key="terminal"]'), 'iterm');
    change(t.$('[data-key="shortcut"]'), ' Command+K ');
    change(t.$('[data-key="shortcut"]'), 'nonsense');
    t.key('unwatch:80').click();
    const port = t.$('[data-key="port"]') as HTMLInputElement;
    for (const value of ['abc', '3000']) {
      port.value = value;
      t.$('form').dispatchEvent(new Event('submit', { cancelable: true }));
    }
    t.key('quit').click();
    expect(t.sent).toEqual([
      { type: 'settings', patch: { hideNoise: false } },
      { type: 'loginItem', enabled: true },
      { type: 'settings', patch: { refreshSeconds: 10 } },
      { type: 'settings', patch: { editor: 'zed' } },
      { type: 'settings', patch: { terminal: 'iterm' } },
      { type: 'settings', patch: { shortcut: 'Command+K' } },
      { type: 'watch', port: 80, on: false },
      { type: 'watch', port: 3000, on: true },
      { type: 'quit' },
    ]);
    t.key('done').click();
    expect(t.$('.settings')).toBeNull();
  });

  it('does not wipe a field while it is being typed into', async () => {
    const t = await mount();
    t.$('.gear').click();
    const port = t.$('[data-key="port"]') as HTMLInputElement;
    port.focus();
    port.value = '30';
    t.update({ message: 'hello' });
    expect((t.$('[data-key="port"]') as HTMLInputElement).value).toBe('30');
    t.$('.gear').click();
    expect(t.$('.settings')).toBeNull();
  });
});
