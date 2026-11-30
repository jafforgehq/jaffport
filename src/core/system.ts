import type { Listener, ProcessInfo, ProcessTable, TerminalId } from '../shared/types';
import type { EnvHints } from './parsers/env';

export type Os = 'darwin' | 'linux';

/** A listening socket whose process cannot be seen, because someone else owns it. */
export interface UnownedListener {
  uid: number;
  /** The user's name, or their id. */
  owner: string;
  address: string;
  port: number;
}

export interface Sockets {
  listeners: Listener[];
  unowned: UnownedListener[];
}

/** Everything that differs between operating systems. */
export interface System {
  os: Os;
  processTable(): Promise<ProcessTable>;
  /** Rejects when ports cannot be listed at all; lesser problems go into `warnings`. */
  listeners(warnings: string[]): Promise<Sockets>;
  isListening(pid: number): Promise<boolean>;
  cwds(pids: readonly number[]): Promise<Map<number, string>>;
  envHints(pids: readonly number[]): Promise<Map<number, EnvHints>>;
  /** Pid to name, for processes that are the main process of a managed service. */
  services(processes: readonly ProcessInfo[]): Promise<Map<number, string>>;
  /** What `startService` needs later, or undefined when the process should be signalled. */
  serviceHandle(label: string): Promise<string | undefined>;
  stopService(label: string): Promise<void>;
  startService(handle: string): Promise<void>;
  /** The command a person would type to start a stopped service again. */
  serviceStartCommand: (handle: string) => string;
  /** Opens a folder in an editor or terminal. */
  openApp(app: string, path: string): Promise<void>;
  restartScript(cwd: string, argv: readonly string[]): string;
  scriptExtension: string;
  runInTerminal(terminal: TerminalId, script: string): Promise<void>;
  lowPower(): Promise<boolean>;
}

const DOCKER_PATHS = [
  '/usr/local/bin/docker',
  '/opt/homebrew/bin/docker',
  '~/.orbstack/bin/docker',
  '~/.docker/bin/docker',
  '~/.rd/bin/docker',
  '/opt/podman/bin/podman',
  '/opt/homebrew/bin/podman',
  '/usr/bin/docker',
  '/snap/bin/docker',
  '/usr/bin/podman',
];

/** Apps started from a desktop have a bare PATH, so look in the usual places. */
export function findDocker(home: string, exists: (path: string) => boolean): string | undefined {
  return DOCKER_PATHS.map((path) => path.replace('~', home)).find(exists);
}
