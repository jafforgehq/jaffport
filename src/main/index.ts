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
import { launchDetached } from '../core/launch';
import { parseMemory } from '../core/memory';
import { parseSettings } from '../core/settings';
import { jsonStore } from '../core/store';
import type { Os } from '../core/system';
import { CHANNEL, parseAction } from '../shared/ipc';
import { loginExecutable, loginItem } from './autostart';
import { createController, type Platform } from './controller';
import { lanAddress, panelPosition } from './position';

const SIZE = { width: 420, height: 560 };
const page = join(__dirname, 'renderer', 'index.html');
const os: Os = process.platform === 'linux' ? 'linux' : 'darwin';
const isMac = os === 'darwin';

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

  // macOS tints a template image itself; Linux panels need a coloured one.
  const iconName = isMac ? 'trayTemplate.png' : 'trayLinux.png';
  const icon = nativeImage.createFromPath(join(__dirname, 'assets', iconName));
  if (isMac) icon.setTemplateImage(true);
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
    ...(isMac
      ? { vibrancy: 'popover' as const, visualEffectState: 'active' as const }
      : { backgroundColor: '#242427' }),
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
    // Linux indicators report no position.
    const { workArea } = bounds.width
      ? screen.getDisplayMatching(bounds)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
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
    os,
  });
  const login = loginItem({
    os,
    app,
    executable: loginExecutable(process.env, process.execPath),
    configHome: process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
  });

  const platform: Platform = {
    copy: (text) => clipboard.writeText(text),
    // On Linux the browser must not inherit an AppImage's libraries.
    openUrl: isMac
      ? (url) => shell.openExternal(url)
      : (url) => launchDetached(process.env)('xdg-open', [url]),
    notify: (title, body) => new Notification({ title, body }).show(),
    getLoginItem: login.get,
    setLoginItem: login.set,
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
      if (isMac) tray.setTitle(count > 0 ? ` ${count}` : '', { fontType: 'monospacedDigit' });
      else tray.setToolTip(count > 0 ? `Jaffport: ${count} running` : 'Jaffport');
      window.webContents.send(CHANNEL.state, state);
    },
  };

  const controller = createController({
    engine,
    stores: {
      settings: jsonStore(join(userData, 'settings.json'), (value) => parseSettings(value, os)),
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

  const trayMenu = Menu.buildFromTemplate([
    { label: 'Open Jaffport', click: show },
    { type: 'separator' },
    { label: 'Quit Jaffport', click: () => app.quit() },
  ]);
  tray.on('click', toggle);
  if (isMac) tray.on('right-click', () => tray.popUpContextMenu(trayMenu));
  // Most Linux indicators only show a menu and send no click events.
  else tray.setContextMenu(trayMenu);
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
