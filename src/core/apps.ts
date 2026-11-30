import type { LauncherKind, ProcessInfo } from '../shared/types';
import { basename } from './command';

export interface KnownApp {
  name: string;
  kind: Exclude<LauncherKind, 'unknown'>;
}

interface AppRule extends KnownApp {
  /** Against the executable path or name. */
  exe?: RegExp;
  /** Against the whole command line, for tools that run inside a runtime. */
  command?: RegExp;
  /** `__CFBundleIdentifier` values. */
  bundle?: string[];
  /** `TERM_PROGRAM` value. */
  term?: string;
}

const APPS: AppRule[] = [
  // Coding agents first: they usually run inside a terminal or editor.
  {
    name: 'Claude Code',
    kind: 'agent',
    exe: /(^|\/)claude$|\/claude(-code)?\/versions\//,
    command: /@anthropic-ai\/claude-code/,
  },
  {
    name: 'Claude',
    kind: 'agent',
    exe: /\/Claude\.app\/Contents\/MacOS\/Claude$/,
    bundle: ['com.anthropic.claudefordesktop'],
  },
  { name: 'Codex', kind: 'agent', exe: /(^|\/)codex$|\/Codex\.app\//, command: /@openai\/codex/ },
  { name: 'Gemini CLI', kind: 'agent', exe: /(^|\/)gemini$/, command: /@google\/gemini-cli/ },
  { name: 'Aider', kind: 'agent', exe: /(^|\/)aider$/, command: /(\/bin\/|-m )aider\b/ },
  { name: 'opencode', kind: 'agent', exe: /(^|\/)opencode$/ },
  { name: 'Goose', kind: 'agent', exe: /(^|\/)goose$|\/Goose\.app\// },
  { name: 'Cursor Agent', kind: 'agent', exe: /(^|\/)cursor-agent$/ },
  { name: 'Amp', kind: 'agent', exe: /(^|\/)amp$/, command: /@sourcegraph\/amp/ },
  { name: 'Copilot CLI', kind: 'agent', exe: /(^|\/)copilot$/, command: /@github\/copilot/ },
  { name: 'Orca', kind: 'agent', exe: /\/Orca( Agents)?\.app\//, bundle: ['com.stablyai.orca'] },
  // Editors
  {
    name: 'VS Code',
    kind: 'editor',
    exe: /\/Visual Studio Code( - Insiders)?\.app\/|\/(share\/code|visual-studio-code)(-insiders)?\/code(-insiders)?$|\/\.vscode-server\//,
    bundle: ['com.microsoft.VSCode'],
    term: 'vscode',
  },
  {
    name: 'Cursor',
    kind: 'editor',
    exe: /\/Cursor\.app\/|\/(share\/cursor|opt\/[Cc]ursor)\/cursor$|\/\.mount_[Cc]ursor/,
    bundle: ['com.todesktop.230313mzl4w4u92'],
  },
  {
    name: 'Windsurf',
    kind: 'editor',
    exe: /\/Windsurf\.app\/|\/windsurf\/windsurf$/,
    bundle: ['com.exafunction.windsurf'],
  },
  {
    name: 'Zed',
    kind: 'editor',
    exe: /\/Zed( Preview)?\.app\/|\/zed-editor$|\/zed\.app\/libexec\//,
    bundle: ['dev.zed.Zed'],
    term: 'zed',
  },
  {
    name: 'Xcode',
    kind: 'editor',
    exe: /\/Xcode(-beta)?\.app\/Contents\/MacOS\//,
    bundle: ['com.apple.dt.Xcode'],
  },
  { name: 'Sublime Text', kind: 'editor', exe: /\/Sublime Text\.app\/|(^|\/)sublime_text$/ },
  { name: 'Nova', kind: 'editor', exe: /\/Nova\.app\//, bundle: ['com.panic.Nova'] },
  { name: 'IntelliJ IDEA', kind: 'editor', exe: /\/IntelliJ IDEA[^/]*\.app\/|\/bin\/idea(64)?$/ },
  { name: 'WebStorm', kind: 'editor', exe: /\/WebStorm[^/]*\.app\/|\/bin\/webstorm(64)?$/ },
  { name: 'PyCharm', kind: 'editor', exe: /\/PyCharm[^/]*\.app\/|\/bin\/pycharm(64)?$/ },
  { name: 'PhpStorm', kind: 'editor', exe: /\/PhpStorm[^/]*\.app\/|\/bin\/phpstorm(64)?$/ },
  { name: 'RubyMine', kind: 'editor', exe: /\/RubyMine[^/]*\.app\/|\/bin\/rubymine(64)?$/ },
  { name: 'GoLand', kind: 'editor', exe: /\/GoLand[^/]*\.app\/|\/bin\/goland(64)?$/ },
  { name: 'Android Studio', kind: 'editor', exe: /\/Android Studio\.app\/|\/android-studio\// },
  // Terminals and multiplexers
  {
    name: 'Terminal',
    kind: 'terminal',
    exe: /\/Terminal\.app\//,
    bundle: ['com.apple.Terminal'],
    term: 'Apple_Terminal',
  },
  {
    name: 'iTerm',
    kind: 'terminal',
    exe: /\/iTerm\.app\/|(^|\/)iTermServer/,
    bundle: ['com.googlecode.iterm2'],
    term: 'iTerm.app',
  },
  {
    name: 'Ghostty',
    kind: 'terminal',
    exe: /\/Ghostty\.app\//,
    bundle: ['com.mitchellh.ghostty'],
    term: 'ghostty',
  },
  {
    name: 'Warp',
    kind: 'terminal',
    exe: /\/Warp\.app\//,
    bundle: ['dev.warp.Warp-Stable'],
    term: 'WarpTerminal',
  },
  { name: 'kitty', kind: 'terminal', exe: /(^|\/)kitty$/, bundle: ['net.kovidgoyal.kitty'] },
  { name: 'Alacritty', kind: 'terminal', exe: /(^|\/)alacritty$/i, bundle: ['org.alacritty'] },
  { name: 'WezTerm', kind: 'terminal', exe: /(^|\/)wezterm(-gui)?$/i, term: 'WezTerm' },
  { name: 'Hyper', kind: 'terminal', exe: /\/Hyper\.app\//, term: 'Hyper' },
  {
    name: 'tmux',
    kind: 'terminal',
    exe: /(^|\/)tmux( |:|$)/,
    command: /^tmux(:| |$)/,
    term: 'tmux',
  },
  { name: 'screen', kind: 'terminal', exe: /(^|\/)screen$/i },
  { name: 'Zellij', kind: 'terminal', exe: /(^|\/)zellij$/ },
  {
    name: 'GNOME Terminal',
    kind: 'terminal',
    exe: /(^|\/)gnome-terminal(-server)?$/,
  },
  { name: 'GNOME Console', kind: 'terminal', exe: /(^|\/)kgx$/ },
  { name: 'Ptyxis', kind: 'terminal', exe: /(^|\/)ptyxis(-agent)?$/ },
  { name: 'Konsole', kind: 'terminal', exe: /(^|\/)konsole$/ },
  { name: 'Xfce Terminal', kind: 'terminal', exe: /(^|\/)xfce4-terminal$/ },
  { name: 'Tilix', kind: 'terminal', exe: /(^|\/)tilix$/ },
  { name: 'Terminator', kind: 'terminal', command: /(^|\/)terminator( |$)/ },
  { name: 'foot', kind: 'terminal', exe: /(^|\/)foot(server)?$/ },
  { name: 'xterm', kind: 'terminal', exe: /(^|\/)xterm$/ },
  { name: 'Ghostty', kind: 'terminal', exe: /(^|\/)ghostty$/ },
  // Containers
  {
    name: 'Docker',
    kind: 'docker',
    exe: /\/Docker\.app\/|\/OrbStack\.app\/|\/Rancher Desktop\.app\/|(^|\/)(com\.docker\.[a-z.]+|dockerd|docker-proxy|containerd|rootlesskit|rootlessport|slirp4netns|pasta(\.avx2)?|conmon|vpnkit|colima|limactl|gvproxy|podman)$/,
  },
];

const strip = ({ name, kind }: AppRule): KnownApp => ({ name, kind });

/** Identifies a running process as a known tool, or any other `.app` bundle. */
export function knownApp(info: ProcessInfo): KnownApp | undefined {
  const rule = APPS.find((r) => r.exe?.test(info.exe) || r.command?.test(info.command));
  if (rule) return strip(rule);
  const bundle = /\/([^/]+)\.app\/Contents\//.exec(info.exe)?.[1];
  // `Python.app` is how Homebrew and python.org package the interpreter.
  return bundle && bundle !== 'Python' ? { name: bundle, kind: 'app' } : undefined;
}

export function appByBundle(bundle: string): KnownApp | undefined {
  const rule = APPS.find((r) => r.bundle?.includes(bundle));
  return rule && strip(rule);
}

export function appByTerm(term: string): KnownApp | undefined {
  const rule = APPS.find((r) => r.term === term);
  return rule && strip(rule);
}

/** Helper processes that add nothing to a launcher chain. */
export function isPlumbing(info: ProcessInfo): boolean {
  return /^(login|disclaimer|env|sudo|xargs|nohup|systemd|init|gnome-shell|plasmashell)$/.test(
    basename(info.exe),
  );
}
