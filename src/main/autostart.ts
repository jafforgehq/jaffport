import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { App } from 'electron';
import type { Os } from '../core/system';

/** One argument of a desktop entry's `Exec` line. */
function quote(value: string): string {
  // Encode once for both the Exec argument and the desktop-entry string.
  // A literal backslash needs four backslashes in the file.
  const escaped = value.replace(/["`$\\%]/g, (char) => {
    if (char === '%') return '%%';
    if (char === '\\') return '\\\\\\\\';
    return '\\\\' + char;
  });
  return `"${escaped}"`;
}

export function autostartEntry(executable: string): string {
  return `[Desktop Entry]
Type=Application
Name=Jaffport
Comment=See and stop local servers
Exec=${quote(executable)}
Terminal=false
`;
}

/**
 * What to start at login. `APPIMAGE` counts only when Jaffport itself runs from that
 * image: it is inherited by anything started inside someone else's AppImage.
 */
export function loginExecutable(environment: NodeJS.ProcessEnv, execPath: string): string {
  const { APPIMAGE, APPDIR } = environment;
  return APPIMAGE && APPDIR && execPath.startsWith(`${APPDIR}/`) ? APPIMAGE : execPath;
}

/** Launch at login: a login item on macOS, an XDG autostart file on Linux. */
export function loginItem(options: {
  os: Os;
  app: Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>;
  executable: string;
  configHome: string;
}): { get: () => boolean; set: (enabled: boolean) => void } {
  const { app, os } = options;
  if (os === 'darwin') {
    return {
      get: () => app.getLoginItemSettings().openAtLogin,
      set: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
    };
  }
  const path = join(options.configHome, 'autostart', 'jaffport.desktop');
  return {
    get: () => existsSync(path),
    set(enabled) {
      if (!enabled) return rmSync(path, { force: true });
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, autostartEntry(options.executable));
    },
  };
}
