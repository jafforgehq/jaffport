/** One listening TCP socket as reported by the system. */
export interface Listener {
  pid: number;
  address: string;
  port: number;
}

export interface ProcessInfo {
  pid: number;
  ppid: number;
  uid: number;
  /** `ps` start time. Together with the pid it identifies a process across reuse. */
  startedAt: string;
  /** Arguments joined by spaces, as `ps` reports them. May be a rewritten process title. */
  command: string;
  /** Executable path or name, from `ps -o comm`. */
  exe: string;
}

export type ProcessTable = ReadonlyMap<number, ProcessInfo>;

export type LauncherKind =
  'agent' | 'editor' | 'terminal' | 'docker' | 'launchd' | 'app' | 'unknown';

export interface ChainLink {
  pid: number;
  name: string;
  kind: LauncherKind | 'process';
  alive: boolean;
}

export interface Launcher {
  kind: LauncherKind;
  name: string;
  /** True when inferred after the parent chain was already gone. */
  guessed: boolean;
  /** Outermost first. Does not include the server process itself. */
  chain: ChainLink[];
}

export interface Project {
  name: string;
  root: string;
  branch?: string;
}

export type Category = 'web' | 'backend' | 'database' | 'tool' | 'runtime';

export interface Framework {
  name: string;
  category: Category;
}

export interface PortBinding {
  port: number;
  addresses: string[];
}

export interface DockerInfo {
  containerId: string;
  container: string;
  image: string;
  composeProject?: string;
}

export interface ServerRow {
  /** Stable while the process or container lives. */
  id: string;
  kind: 'process' | 'docker';
  name: string;
  pid?: number;
  startedAt?: string;
  ports: PortBinding[];
  /** `network` when any address is reachable from other devices. */
  exposure: 'local' | 'network';
  project?: Project;
  framework?: Framework;
  launcher: Launcher;
  cwd?: string;
  /** What a person typed (`npm run dev`), not the child that owns the socket. */
  command?: string;
  /** `command` split for safe quoting. Absent when it cannot be replayed. */
  argv?: string[];
  launchdLabel?: string;
  docker?: DockerInfo;
  /** System or desktop-app listener, hidden by default. */
  noise: boolean;
  /** False for other users' processes. */
  canStop: boolean;
}

export interface Site {
  name: string;
  url: string;
  path: string;
}

export interface Snapshot {
  servers: ServerRow[];
  sites: Site[];
  /** Non-fatal problems, shown to the user. */
  warnings: string[];
}

export interface RecentEntry {
  key: string;
  name: string;
  ports: number[];
  cwd?: string;
  argv?: string[];
  command?: string;
  launchdLabel?: string;
  containerId?: string;
  /** Launch agent file, needed to load it again. */
  plist?: string;
  stoppedAt: number;
}

export type EditorId = 'vscode' | 'cursor' | 'windsurf' | 'zed' | 'sublime' | 'xcode';
export type TerminalId = 'terminal' | 'iterm' | 'ghostty' | 'warp';

export interface Settings {
  hideNoise: boolean;
  /** Seconds between scans while the panel is closed. */
  refreshSeconds: number;
  editor: EditorId;
  terminal: TerminalId;
  shortcut: string;
  launchAtLoginAsked: boolean;
  watchedPorts: number[];
}
