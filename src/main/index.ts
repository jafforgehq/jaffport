import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEngine } from '../core/engine';
import { parseRecent } from '../core/history';
import { parseMemory } from '../core/memory';
import { parseSettings } from '../core/settings';
import { jsonStore } from '../core/store';
import { BIN } from '../core/system';
import { CHANNEL, parseAction } from '../shared/ipc';
import { createController, type Platform } from './controller';
import { lanAddress, panelPosition } from './position';

const SIZE = { width: 420, height: 560 };
const page = join(__dirname, 'renderer', 'index.html');

// Test hooks, never honoured by an installed app.
const testing = !app.isPackaged && process.env.JAFFPORT_E2E === '1';
if (!app.isPackaged && process.env.JAFFPORT_USER_DATA) {
  app.setPath('userData', process.env.JAFFPORT_USER_DATA);
}

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(main);

function main(): void {
  app.dock?.hide();
  session.defaultSession.setPermissionRequestHandler((_c, _p, allow) => allow(false));

  const icon = nativeImage.createFromPath(join(__dirname, 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);
  tray.setToolTip('Jaffport');

  const window = new BrowserWindow({
    ...SIZE,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    vibrancy: 'popover',
    visualEffectState: 'active',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const show = () => {
    const bounds = tray.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    const { x, y } = panelPosition(bounds, SIZE, workArea);
    window.setPosition(x, y, false);
    window.show();
    window.focus();
  };
  const toggle = () => (window.isVisible() ? window.hide() : show());

  const userData = app.getPath('userData');
  const memoryStore = jsonStore(join(userData, 'launchers.json'), parseMemory);
  const memory = new Map(memoryStore.get());
  const engine = createEngine({
    home: homedir(),
    uid: process.getuid?.() ?? -1,
    selfPid: process.pid,
    memory,
  });

  const platform: Platform = {
    copy: (text) => clipboard.writeText(text),
    openUrl: (url) => shell.openExternal(url),
    async openWith(name, path) {
      const result = await engine.run(BIN.open, ['-a', name, path]);
      if (result.code !== 0) throw new Error(`Could not open ${name}. Is it installed?`);
    },
    notify: (title, body) => new Notification({ title, body }).show(),
    getLoginItem: () => app.getLoginItemSettings().openAtLogin,
    setLoginItem: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
    showMenu(items) {
      Menu.buildFromTemplate(
        items.map((item) =>
          item === 'separator'
            ? { type: 'separator' as const }
            : { label: item.label, click: () => void controller.dispatch(item.action) },
        ),
      ).popup({ window });
    },
    setShortcut(accelerator) {
      globalShortcut.unregisterAll();
      if (!accelerator || testing) return true;
      return globalShortcut.register(accelerator, toggle);
    },
    lanHost: () => lanAddress(networkInterfaces()),
    hide: () => window.hide(),
    quit: () => app.quit(),
    publish(state) {
      if (window.isDestroyed()) return;
      const count = state.servers.filter((s) => !s.noise).length;
      tray.setTitle(count > 0 ? ` ${count}` : '', { fontType: 'monospacedDigit' });
      window.webContents.send(CHANNEL.state, state);
    },
  };

  const controller = createController({
    engine,
    stores: {
      settings: jsonStore(join(userData, 'settings.json'), parseSettings),
      recent: jsonStore(join(userData, 'recent.json'), parseRecent),
      memory: memoryStore,
    },
    memory,
    platform,
    home: homedir(),
    scriptsDirectory: join(userData, 'scripts'),
    version: app.getVersion(),
    canLaunchAtLogin: app.isPackaged,
    now: Date.now,
  });

  const pageUrl = pathToFileURL(page).href;
  const trusted = (url: string | undefined) => url === pageUrl;
  ipcMain.handle(CHANNEL.state, (event) =>
    trusted(event.senderFrame?.url) ? controller.state() : undefined,
  );
  ipcMain.handle(CHANNEL.action, async (event, value: unknown) => {
    const action = trusted(event.senderFrame?.url) ? parseAction(value) : undefined;
    if (action) await controller.dispatch(action);
  });

  tray.on('click', toggle);
  tray.on('right-click', () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Jaffport', click: show },
        { type: 'separator' },
        { label: 'Quit Jaffport', click: () => app.quit() },
      ]),
    ),
  );
  window.on('show', () => controller.setPanelOpen(true));
  window.on('hide', () => controller.setPanelOpen(false));
  window.on('blur', () => {
    if (!testing) window.hide();
  });
  app.on('second-instance', show);
  app.on('will-quit', () => {
    controller.dispose();
    globalShortcut.unregisterAll();
  });
  powerMonitor.on('lock-screen', () => controller.setLocked(true));
  powerMonitor.on('suspend', () => controller.setLocked(true));
  powerMonitor.on('unlock-screen', () => controller.setLocked(false));
  powerMonitor.on('resume', () => controller.setLocked(false));

  void window.loadFile(page).then(async () => {
    await controller.start();
    if (testing) show();
  });
}
