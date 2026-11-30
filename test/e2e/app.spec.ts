import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { killAll, launch, makeProject } from '../integration/helpers';

const NAME = 'jaffport-e2e-fixture';
const project = makeProject(NAME);
const userData = mkdtempSync(join(tmpdir(), 'jaffport-e2e-'));
let app: ElectronApplication;

test.beforeAll(async () => {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, JAFFPORT_E2E: '1', JAFFPORT_USER_DATA: userData },
  });
});

test.afterAll(async () => {
  await app.close();
  killAll();
  project.cleanup();
  rmSync(userData, { recursive: true, force: true });
});

test('finds a new server, stops it and starts listing it as stopped', async () => {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  const server = await launch(project.root, ['server.js']);
  await page.getByRole('searchbox', { name: 'Filter servers' }).fill(NAME);
  const row = page.locator('li.row', { hasText: NAME });
  await expect(row).toContainText(String(server.port));

  await row.getByRole('button', { expanded: false }).click();
  await expect(row).toContainText('My Café Project');

  // Only ever the fixture's own button: other servers on this machine are real.
  await page.getByRole('button', { name: `Stop ${NAME}`, exact: true }).click();
  await expect(page.getByText('Recently stopped (1)')).toBeVisible();
  await expect(page.getByRole('button', { name: `Start ${NAME} again` })).toBeVisible();
  await expect.poll(() => server.child.exitCode ?? server.child.signalCode).not.toBeNull();
  expect(errors).toEqual([]);
});

test('keeps the page locked down', async () => {
  const page = await app.firstWindow();
  expect(await page.evaluate(() => typeof (window as { require?: unknown }).require)).toBe(
    'undefined',
  );
  expect(
    await page.evaluate(() => Object.keys((window as { jaffport?: object }).jaffport ?? {})),
  ).toEqual(['getState', 'onState', 'dispatch']);
});

test('opens settings and returns', async () => {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Watched ports')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Watched ports')).toBeHidden();
});
