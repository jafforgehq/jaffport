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
  /** Start time. Together with the pid it identifies a process across reuse. */
  startedAt: string;
  /** Arguments joined by spaces. May be a rewritten process title. */
  command: string;
  /** Executable path or name. */
  exe: string;
  /** The exact arguments, where the system provides them (Linux). */
  argv?: string[];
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
  /** `command` split for safe quoting. Absent when it is not a real command. */
  argv?: string[];
  /** The listening process itself, re-checked before it is signalled. */
  exe?: string;
  processCommand?: string;
  /** Why Jaffport will not stop it. */
  locked?: string;
  /** The launch agent (macOS) or systemd user service (Linux) this process is. */
  launchdLabel?: string;
  docker?: DockerInfo;
  /** System or desktop-app listener, hidden by default. */
  noise: boolean;
  /** False for other users' processes, the system itself and container engines. */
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
  /** What starting the service again needs: a launch agent file or a unit name. */
  plist?: string;
  stoppedAt: number;
}

export type EditorId = 'vscode' | 'cursor' | 'windsurf' | 'zed' | 'sublime' | 'xcode';
export type TerminalId =
  'terminal' | 'iterm' | 'ghostty' | 'warp' | 'gnome' | 'konsole' | 'xfce' | 'kitty' | 'alacritty';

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

export interface RecentView extends RecentEntry {
  canStart: boolean;
}

/** Everything the panel shows. Sent from the main process after every change. */
export interface ViewState {
  /** False until the first scan finishes. */
  loaded: boolean;
  servers: ServerRow[];
  sites: Site[];
  recent: RecentView[];
  warnings: string[];
  /** The last scan failed; the lists are from the one before. */
  error?: string;
  /** Result of the last action. */
  message?: string;
  /** Row ids being stopped or restarted. */
  busy: string[];
  /** Row ids that ignored a polite stop. */
  stubborn: string[];
  leftover?: { pid: number; name: string };
  settings: Settings;
  launchAtLogin: boolean;
  askLaunchAtLogin: boolean;
  os: 'darwin' | 'linux';
  /** This computer's address on the local network. */
  lanHost?: string;
  version: string;
}
