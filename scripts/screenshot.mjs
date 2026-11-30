// Renders the README screenshots from made-up data, never from this machine.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from '@playwright/test';

const now = Date.now();
const link = (name, kind, alive = true) => ({ pid: 1, name, kind, alive });
const server = (port, name, framework, launcher, extra = {}) => ({
  id: `p:${port}`,
  kind: 'process',
  name,
  pid: 4000 + (port % 1000),
  ports: [{ port, addresses: ['127.0.0.1'] }],
  exposure: 'local',
  framework: { name: framework, category: 'web' },
  launcher: { guessed: false, chain: [], ...launcher },
  cwd: `/Users/sam/code/${name}`,
  command: 'npm run dev',
  argv: ['npm', 'run', 'dev'],
  noise: false,
  canStop: true,
  ...extra,
});

const state = {
  loaded: true,
  servers: [
    server(
      3000,
      'storefront',
      'Next.js',
      {
        kind: 'agent',
        name: 'Claude Code',
        chain: [
          link('Ghostty', 'terminal'),
          link('Claude Code', 'agent'),
          link('npm run dev', 'process', false),
        ],
      },
      { project: { name: 'storefront', root: '/Users/sam/code/storefront', branch: 'checkout' } },
    ),
    server(5173, 'design-system', 'Vite', { kind: 'editor', name: 'VS Code' }),
    server(5432, 'shop-db-1', 'PostgreSQL', { kind: 'docker', name: 'Compose: shop' }),
    server(
      8000,
      'billing-api',
      'Django',
      { kind: 'terminal', name: 'iTerm', guessed: true },
      {
        exposure: 'network',
        ports: [{ port: 8000, addresses: ['*'] }],
      },
    ),
  ],
  sites: [],
  recent: [
    {
      key: 'r',
      name: 'docs',
      ports: [4321],
      cwd: '/Users/sam/code/docs',
      stoppedAt: now - 12 * 60_000,
      canStart: true,
    },
  ],
  warnings: [],
  busy: [],
  stubborn: [],
  settings: { hideNoise: true, watchedPorts: [5432], terminal: 'terminal', editor: 'vscode' },
  launchAtLogin: false,
  askLaunchAtLogin: false,
  version: '0.1.0',
};

const userData = mkdtempSync(join(tmpdir(), 'jaffport-shot-'));
const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, JAFFPORT_E2E: '1', JAFFPORT_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.locator('#filter').waitFor();
  // Replace what the scanner sends with the demo data.
  await app.evaluate(({ BrowserWindow }, demo) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    const send = webContents.send.bind(webContents);
    webContents.send = (channel) => send(channel, demo);
    webContents.send('jaffport:state');
  }, state);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((dark) => {
      document.body.style.background = dark ? '#222226' : '#f4f4f6';
    }, scheme === 'dark');
    const row = page.locator('[data-key="row:p:3000"]');
    await row.waitFor();
    if ((await row.getAttribute('aria-expanded')) === 'false') await row.click();
    await page.locator('#filter').focus();
    await page.screenshot({ path: `docs/images/panel-${scheme}.png` });
  }
} finally {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
}
