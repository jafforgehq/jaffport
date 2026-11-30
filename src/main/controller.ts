import type { Actions, Leftover } from '../core/actions';
import { commandWithFolder, shellCommand } from '../core/command';
import type { Files } from '../core/files';
import { canStartAgain, updateRecent } from '../core/history';
import type { LauncherMemory } from '../core/launcher';
import { serializeMemory } from '../core/memory';
import { startInTerminal } from '../core/restart';
import type { ScanResult } from '../core/scanner';
import { scanInterval } from '../core/schedule';
import { catalog, parseSettings } from '../core/settings';
import type { Store } from '../core/store';
import type { System } from '../core/system';
import { findSites } from '../core/valet';
import { createWatcher } from '../core/watch';
import type { Action } from '../shared/ipc';
import type { ChainLink, RecentEntry, ServerRow, Settings, Site, ViewState } from '../shared/types';
import { rowMenu, type MenuItem } from './menu';

/** Everything the controller needs from the operating system shell. */
export interface Platform {
  copy(text: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  notify(title: string, body: string): void;
  getLoginItem(): boolean;
  setLoginItem(enabled: boolean): void;
  showMenu(items: MenuItem[]): void;
  /** Replaces the global shortcut. False when it is already taken. */
  setShortcut(accelerator: string): boolean;
  lanHost(): string | undefined;
  hide(): void;
  quit(): void;
  publish(state: ViewState): void;
}

export interface ControllerDeps {
  engine: {
    system: System;
    files: Files;
    scan: () => Promise<ScanResult>;
    actions: Actions;
  };
  stores: {
    settings: Store<Settings>;
    recent: Store<RecentEntry[]>;
    memory: Store<[string, ChainLink[]][]>;
  };
  memory: LauncherMemory;
  platform: Platform;
  home: string;
  scriptsDirectory: string;
  version: string;
  /** Only an installed app can register itself to launch at login. */
  canLaunchAtLogin: boolean;
  now: () => number;
}

const POWER_CHECK_MS = 60_000;

export function createController(deps: ControllerDeps) {
  const { engine, stores, platform, memory } = deps;
  const watcher = createWatcher();
  const { os } = engine.system;
  const { editors, terminals } = catalog(os);

  let servers: ServerRow[] = [];
  let sites: Site[] = [];
  let warnings: string[] = [];
  let loaded = false;
  let error: string | undefined;
  let message: string | undefined;
  let leftover: Leftover | undefined;
  const busy = new Set<string>();
  const stubborn = new Set<string>();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let scanning: Promise<void> | undefined;
  /** Bumped by every stop, so a scan that started earlier is thrown away. */
  let generation = 0;
  let running = false;
  let panelOpen = false;
  let locked = false;
  let lowPower = false;
  let powerCheckedAt = -Infinity;
  let savedMemory = '';

  const settings = () => stores.settings.get();

  function state(): ViewState {
    const lanHost = platform.lanHost();
    return {
      loaded,
      servers,
      sites,
      recent: stores.recent.get().map((e) => ({ ...e, canStart: canStartAgain(e) })),
      warnings,
      ...(error ? { error } : {}),
      ...(message ? { message } : {}),
      busy: [...busy],
      stubborn: [...stubborn],
      ...(leftover ? { leftover: { pid: leftover.pid, name: leftover.name } } : {}),
      settings: settings(),
      launchAtLogin: platform.getLoginItem(),
      askLaunchAtLogin: deps.canLaunchAtLogin && !settings().launchAtLoginAsked,
      ...(lanHost ? { lanHost } : {}),
      version: deps.version,
      os,
    };
  }

  const publish = () => platform.publish(state());

  async function checkPower(): Promise<void> {
    if (deps.now() - powerCheckedAt < POWER_CHECK_MS) return;
    powerCheckedAt = deps.now();
    try {
      lowPower = await engine.system.lowPower();
    } catch {
      lowPower = false;
    }
  }

  function saveMemory(): void {
    const entries = serializeMemory(memory);
    const text = JSON.stringify(entries);
    if (text !== savedMemory) stores.memory.set(entries);
    savedMemory = text;
  }

  function applyScan(result: ScanResult): void {
    // Before the first scan `servers` is empty, so this only prunes what is running again.
    const recent = updateRecent(stores.recent.get(), servers, result.servers, deps.now());
    if (JSON.stringify(recent) !== JSON.stringify(stores.recent.get())) stores.recent.set(recent);
    servers = result.servers;
    warnings = result.warnings;
    sites = findSites(deps.home, engine.files);
    loaded = true;
    for (const id of stubborn) if (!servers.some((s) => s.id === id)) stubborn.delete(id);
    for (const port of watcher.observe(settings().watchedPorts, servers)) {
      platform.notify(`Port ${port} is down`, 'Nothing is listening on it any more.');
    }
    saveMemory();
  }

  /** Withdraws "Stop It Too" once the watcher has work again or has exited. */
  async function checkLeftover(): Promise<void> {
    const offered = leftover;
    if (offered && !(await engine.actions.isIdle(offered)) && leftover === offered) {
      leftover = undefined;
    }
  }

  async function scanOnce(): Promise<void> {
    await checkPower();
    for (;;) {
      const started = generation;
      try {
        const result = await engine.scan();
        if (started !== generation) continue;
        applyScan(result);
        await checkLeftover();
        error = undefined;
      } catch (failure) {
        // Keep the previous lists: a failed scan says nothing about the servers.
        error = (failure as Error).message;
      }
      return;
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    if (!running) return;
    const delay = scanInterval({
      panelOpen,
      locked,
      lowPower,
      refreshSeconds: settings().refreshSeconds,
    });
    timer = setTimeout(() => void refresh(), delay);
  }

  /** Scans now. Calls made while a scan is running share its result. */
  function refresh(): Promise<void> {
    scanning ??= scanOnce().finally(() => {
      scanning = undefined;
      publish();
      schedule();
    });
    return scanning;
  }

  const row = (id: string) => servers.find((s) => s.id === id);

  /** Marks a row busy while `work` runs, reports failures, then rescans. */
  async function working(id: string, work: () => Promise<void>): Promise<void> {
    if (busy.has(id)) return;
    busy.add(id);
    message = undefined;
    publish();
    try {
      await work();
    } catch (failure) {
      message = (failure as Error).message;
    }
    busy.delete(id);
    generation++;
    publish();
    await refresh();
  }

  async function stop(target: ServerRow, force: boolean): Promise<void> {
    await working(target.id, async () => {
      const outcome = await engine.actions.stop(target, { force });
      stubborn.delete(target.id);
      if (outcome.status === 'still-running') stubborn.add(target.id);
      if (outcome.status === 'refused') message = outcome.reason;
      if (outcome.status !== 'stopped') return;

      watcher.forget(target.ports.map((p) => p.port));
      leftover = outcome.leftover;
      const remaining = servers.filter((s) => s.id !== target.id);
      // A deliberate stop is always recorded, even for a row hidden as noise.
      const stopped = [{ ...target, noise: false }];
      let recent = updateRecent(stores.recent.get(), stopped, remaining, deps.now());
      const { plist } = outcome;
      if (plist) {
        recent = recent.map((e) => (e.launchdLabel === target.launchdLabel ? { ...e, plist } : e));
      }
      stores.recent.set(recent);
      servers = remaining;
    });
  }

  async function startAgain(key: string): Promise<void> {
    const entry = stores.recent.get().find((e) => e.key === key);
    if (!entry) return;
    await working(key, async () => {
      if (!(await engine.actions.startService(entry))) {
        await startInTerminal(entry, {
          system: engine.system,
          directory: deps.scriptsDirectory,
          terminal: settings().terminal,
        });
      }
      message = `Starting ${entry.name}…`;
    });
  }

  function updateSettings(patch: Partial<Settings>): void {
    const next = parseSettings({ ...settings(), ...patch }, os);
    if (next.shortcut !== settings().shortcut && !platform.setShortcut(next.shortcut)) {
      message = `${next.shortcut} is already used by another app.`;
      platform.setShortcut(settings().shortcut);
      next.shortcut = settings().shortcut;
    }
    stores.settings.set(next);
    schedule();
  }

  function urlFor(target: ServerRow): string | undefined {
    const binding = target.ports[0];
    if (!binding) return undefined;
    // `localhost` reaches loopback and wildcard binds; anything else needs its address.
    const local = binding.addresses.find((a) => /^(\*|0\.0\.0\.0|::|::1|127\.0\.0\.1)$/.test(a));
    const [first = 'localhost'] = binding.addresses;
    const host = local ? 'localhost' : first.includes(':') ? `[${first}]` : first;
    return `http://${host}:${binding.port}`;
  }

  async function perform(action: Action): Promise<void> {
    switch (action.type) {
      case 'stop': {
        const target = row(action.id);
        if (target) await stop(target, action.force);
        return;
      }
      case 'restartContainer': {
        const containerId = row(action.id)?.docker?.containerId;
        if (containerId) {
          await working(action.id, () => engine.actions.docker('restart', containerId));
        }
        return;
      }
      case 'open': {
        const target = row(action.id);
        const url = target && urlFor(target);
        if (url) await platform.openUrl(url);
        return;
      }
      case 'editor':
      case 'terminal': {
        const target = row(action.id);
        const editing = action.type === 'editor';
        const path = editing ? (target?.project?.root ?? target?.cwd) : target?.cwd;
        const chosen = editing ? editors[settings().editor] : terminals[settings().terminal];
        if (path && chosen) await engine.system.openApp(chosen.app, path);
        return;
      }
      case 'copy': {
        const target = row(action.id);
        // Only ever quoted text: raw process text could run something when pasted.
        if (!target?.argv) return;
        const { cwd, argv } = target;
        await platform.copy(
          action.withFolder && cwd ? commandWithFolder(cwd, argv) : shellCommand(argv),
        );
        message = 'Copied.';
        return;
      }
      case 'menu': {
        const target = row(action.id);
        if (!target) return;
        platform.showMenu(
          rowMenu(target, {
            settings: settings(),
            editor: editors[settings().editor]?.label ?? 'Editor',
            terminal: terminals[settings().terminal]?.label ?? 'Terminal',
            stubborn: stubborn.has(target.id),
          }),
        );
        return;
      }
      case 'watch': {
        const others = settings().watchedPorts.filter((p) => p !== action.port);
        updateSettings({ watchedPorts: action.on ? [...others, action.port] : others });
        return;
      }
      case 'startAgain':
        return startAgain(action.key);
      case 'forget':
        stores.recent.set(stores.recent.get().filter((e) => e.key !== action.key));
        return;
      case 'openSite': {
        const site = sites.find((s) => s.name === action.name);
        if (site) await platform.openUrl(site.url);
        return;
      }
      case 'settings':
        updateSettings(action.patch);
        return;
      case 'loginItem':
        platform.setLoginItem(action.enabled);
        updateSettings({ launchAtLoginAsked: true });
        return;
      case 'stopLeftover': {
        const target = leftover;
        if (!target) return;
        leftover = undefined;
        await working(`leftover:${target.pid}`, async () => {
          const outcome = await engine.actions.stopLeftover(target);
          if (outcome.status === 'refused') message = outcome.reason;
          if (outcome.status === 'still-running') message = `${target.name} is still running.`;
        });
        return;
      }
      case 'dismissLeftover':
        leftover = undefined;
        return;
      case 'dismissMessage':
        message = undefined;
        return;
      case 'refresh':
        return refresh();
      case 'hide':
        platform.hide();
        return;
      case 'quit':
        platform.quit();
        return;
    }
  }

  return {
    state,
    refresh,
    start(): Promise<void> {
      running = true;
      if (!platform.setShortcut(settings().shortcut)) {
        message = `${settings().shortcut} is already used by another app.`;
      }
      return refresh();
    },
    dispose(): void {
      running = false;
      clearTimeout(timer);
    },
    async dispatch(action: Action): Promise<void> {
      try {
        await perform(action);
      } catch (failure) {
        message = (failure as Error).message;
      }
      publish();
    },
    setPanelOpen(open: boolean): void {
      panelOpen = open;
      if (!open) message = undefined;
      if (open && running) void refresh();
      else schedule();
    },
    setLocked(value: boolean): void {
      locked = value;
      if (!value && running) void refresh();
      else schedule();
    },
  };
}

export type Controller = ReturnType<typeof createController>;
