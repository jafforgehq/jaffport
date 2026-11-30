import type { EditorId, Settings, TerminalId } from '../shared/types';

export const EDITORS: Record<EditorId, { label: string; app: string }> = {
  vscode: { label: 'VS Code', app: 'Visual Studio Code' },
  cursor: { label: 'Cursor', app: 'Cursor' },
  windsurf: { label: 'Windsurf', app: 'Windsurf' },
  zed: { label: 'Zed', app: 'Zed' },
  sublime: { label: 'Sublime Text', app: 'Sublime Text' },
  xcode: { label: 'Xcode', app: 'Xcode' },
};

export const TERMINALS: Record<TerminalId, { label: string; app: string; runsScripts: boolean }> = {
  terminal: { label: 'Terminal', app: 'Terminal', runsScripts: true },
  iterm: { label: 'iTerm', app: 'iTerm', runsScripts: true },
  ghostty: { label: 'Ghostty', app: 'Ghostty', runsScripts: true },
  // Warp opens folders but does not run script files handed to it.
  warp: { label: 'Warp', app: 'Warp', runsScripts: false },
};

export const REFRESH_CHOICES = [2, 5, 10, 30] as const;

export const DEFAULT_SETTINGS: Settings = {
  hideNoise: true,
  refreshSeconds: 5,
  editor: 'vscode',
  terminal: 'terminal',
  shortcut: 'Control+Alt+Command+J',
  launchAtLoginAsked: false,
  watchedPorts: [],
};

/** An Electron accelerator with at least one modifier, or empty to disable. */
export function isShortcut(value: string): boolean {
  if (value === '') return true;
  return /^((Command|Control|Alt|Shift)\+)+([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space)$/.test(value);
}

export function isPort(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 65535;
}

/** Accepts anything (an old or hand-edited file) and returns valid settings. */
export function parseSettings(value: unknown): Settings {
  const input = (typeof value === 'object' && value !== null ? value : {}) as Partial<
    Record<keyof Settings, unknown>
  >;
  const pick = <K extends keyof Settings>(key: K, valid: (v: unknown) => boolean): Settings[K] =>
    valid(input[key]) ? (input[key] as Settings[K]) : DEFAULT_SETTINGS[key];
  const isBoolean = (v: unknown) => typeof v === 'boolean';
  const isKeyOf = (record: object) => (v: unknown) =>
    typeof v === 'string' && Object.hasOwn(record, v);

  return {
    hideNoise: pick('hideNoise', isBoolean),
    refreshSeconds: pick('refreshSeconds', (v) => REFRESH_CHOICES.some((c) => c === v)),
    editor: pick('editor', isKeyOf(EDITORS)),
    terminal: pick('terminal', isKeyOf(TERMINALS)),
    shortcut: pick('shortcut', (v) => typeof v === 'string' && isShortcut(v)),
    launchAtLoginAsked: pick('launchAtLoginAsked', isBoolean),
    watchedPorts: Array.isArray(input.watchedPorts)
      ? [...new Set(input.watchedPorts.filter(isPort))].sort((a, b) => a - b)
      : [],
  };
}
