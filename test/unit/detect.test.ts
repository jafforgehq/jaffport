import { describe, expect, it } from 'vitest';
import { appByBundle, appByTerm, knownApp } from '../../src/core/apps';
import { detectFramework, FRAMEWORK_COUNT } from '../../src/core/frameworks';
import { detectLauncher, needsEnvironment, type LauncherMemory } from '../../src/core/launcher';
import { isNoise } from '../../src/core/noise';
import { findProject } from '../../src/core/project';
import { fakeFiles, proc, table } from './fakes';

const home = '/Users/a';

describe('findProject', () => {
  const files = fakeFiles({
    '/Users/a/shop/package.json': JSON.stringify({
      name: 'shop-web',
      dependencies: { next: '1' },
      devDependencies: { vite: '1' },
    }),
    '/Users/a/shop/.git/HEAD': 'ref: refs/heads/feature/cart\n',
    '/Users/a/shop/src/index.js': '',
    '/Users/a/shop/node_modules/.bin/vite': '',
    '/Users/a/api/Gemfile': '',
    '/Users/a/tree/.git': 'gitdir: ../repo/.git/worktrees/tree\n',
    '/Users/a/repo/.git/worktrees/tree/HEAD': '0123456789abcdef\n',
    '/Users/a/bad/package.json': '{nope',
    '/Users/a/headless/.git/config': '',
    '/opt/homebrew/lib/package.json': '{}',
    '/Users/a/package.json': '{}',
  });
  const find = (cwd: string | undefined, argv: string[] = []) =>
    findProject({ cwd, argv, home }, files);

  it('walks up to the nearest marker and reads name, branch and dependencies', () => {
    expect(find('/Users/a/shop/src')).toEqual({
      project: { name: 'shop-web', root: '/Users/a/shop', branch: 'feature/cart' },
      dependencies: ['next', 'vite'],
    });
  });

  it('uses the folder name without a package name', () => {
    expect(find('/Users/a/api')?.project).toEqual({ name: 'api', root: '/Users/a/api' });
    expect(find('/Users/a/bad')?.project.name).toBe('bad');
  });

  it('follows worktree pointers and shortens a detached head', () => {
    expect(find('/Users/a/tree')?.project.branch).toBe('0123456');
    expect(find('/Users/a/headless')?.project.branch).toBeUndefined();
  });

  it('falls back to the script path when the working directory is / or home', () => {
    for (const cwd of ['/', home, undefined]) {
      expect(find(cwd, ['node', '/Users/a/shop/node_modules/.bin/vite'])?.project.name).toBe(
        'shop-web',
      );
    }
    expect(find('/', ['node', '/Users/a/shop/src/index.js'])?.project.name).toBe('shop-web');
  });

  it('never treats home or installed software as a project', () => {
    expect(find(home)).toBeUndefined();
    expect(
      find('/', ['node', '/opt/homebrew/lib/x.js', 'relative.js', '/missing/x']),
    ).toBeUndefined();
    expect(find('/Users/a/none')).toBeUndefined();
  });
});

describe('detectFramework', () => {
  const detect = (command: string, exe = 'node', deps: string[] = [], file = '') =>
    detectFramework({ commands: [command], exe, dependencies: deps, hasFile: (f) => f === file })
      ?.name;

  it('knows about a hundred tools', () => {
    expect(FRAMEWORK_COUNT).toBeGreaterThanOrEqual(100);
  });

  it.each([
    ['node /p/node_modules/.bin/vite', 'Vite'],
    ['next-server (v15.1.0)', 'Next.js'],
    ['node /p/node_modules/next/dist/server/lib/start-server.js', 'Next.js'],
    ['/opt/homebrew/opt/postgresql@16/bin/postgres -D /var', 'PostgreSQL'],
    ['/opt/homebrew/bin/redis-server 127.0.0.1:6379', 'Redis'],
    ['mongod --config /etc/mongod.conf', 'MongoDB'],
    ['python manage.py runserver 8000', 'Django'],
    ['/venv/bin/python /venv/bin/uvicorn app:app --reload', 'Uvicorn'],
    ['python3 -m http.server 8000', 'Python HTTP server'],
    ['ruby bin/rails server', 'Rails'],
    ['php artisan serve', 'Laravel'],
    ['php -S localhost:8000', 'PHP server'],
    ['hugo server -D', 'Hugo'],
    ['java -cp x org.elasticsearch.bootstrap.Elasticsearch', 'Elasticsearch'],
    ['nginx: master process', 'nginx'],
    ['/usr/local/bin/ollama serve', 'Ollama'],
    ['mkdocs serve', 'MkDocs'],
    ['node /p/node_modules/.bin/serve dist', 'serve'],
  ])('reads %j as %s', (command, name) => {
    expect(detect(command)).toBe(name);
  });

  it('does not match a tool name inside another word', () => {
    expect(detect('node /p/invite.js')).toBe('Node.js');
    expect(detect('/usr/bin/revault-agent', '/usr/bin/revault-agent')).toBeUndefined();
  });

  it('uses dependencies only for JavaScript runtimes, then project files, then the runtime', () => {
    expect(detect('node server.js', '/usr/local/bin/node', ['express'])).toBe('Express');
    expect(detect('python app.py', 'python3.12', ['express'])).toBe('Python');
    expect(detect('python app.py', 'Python', [], 'manage.py')).toBe('Django');
    expect(detect('./server', '/p/server', ['express'], 'manage.py')).toBeUndefined();
  });
});

describe('known apps', () => {
  it('identifies agents, editors, terminals and other bundles', () => {
    const app = (exe: string) => knownApp(proc(1, 0, exe, { exe }));
    expect(app('/Users/a/.local/share/claude/versions/2.1.0')?.name).toBe('Claude Code');
    expect(app('/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper')?.name).toBe(
      'VS Code',
    );
    expect(app('/Applications/Ghostty.app/Contents/MacOS/ghostty')?.kind).toBe('terminal');
    expect(app('/Applications/Figma.app/Contents/MacOS/Figma')).toEqual({
      name: 'Figma',
      kind: 'app',
    });
    expect(app('/Frameworks/Python.app/Contents/MacOS/Python')).toBeUndefined();
    expect(app('node')).toBeUndefined();
  });

  it('looks apps up by environment values', () => {
    expect(appByTerm('Apple_Terminal')?.name).toBe('Terminal');
    expect(appByBundle('com.googlecode.iterm2')?.name).toBe('iTerm');
    expect(appByTerm('nothing')).toBeUndefined();
    expect(appByBundle('nothing')).toBeUndefined();
  });
});

describe('detectLauncher', () => {
  const ghostty = proc(100, 1, '/Applications/Ghostty.app/Contents/MacOS/ghostty', {
    exe: '/Applications/Ghostty.app/Contents/MacOS/ghostty',
  });
  const login = proc(101, 100, '/usr/bin/login -flp a', { exe: '/usr/bin/login' });
  const zsh = proc(102, 101, '-zsh');
  const claude = proc(103, 102, 'claude', { exe: '/Users/a/.local/bin/claude' });
  const npm = proc(104, 103, 'npm run dev', { exe: 'node' });
  const server = proc(105, 104, 'node vite', { exe: 'node' });
  const full = table(ghostty, login, zsh, claude, npm, server);

  it('names the nearest agent and shows the chain without shells', () => {
    const launcher = detectLauncher(105, full, { memory: new Map() });
    expect(launcher).toMatchObject({ kind: 'agent', name: 'Claude Code', guessed: false });
    expect(launcher.chain.map((l) => l.name)).toEqual(['Ghostty', 'Claude Code', 'npm run dev']);
  });

  it('names the terminal when no agent is involved', () => {
    const t = table(ghostty, proc(102, 100, '-zsh'), proc(105, 102, 'node x'));
    expect(detectLauncher(105, t, { memory: new Map() }).name).toBe('Ghostty');
  });

  it('remembers the chain after parents exit', () => {
    const memory: LauncherMemory = new Map();
    detectLauncher(105, full, { memory });
    const orphan = table(ghostty, proc(105, 1, 'node vite', { exe: 'node' }));
    const launcher = detectLauncher(105, orphan, { memory });
    expect(launcher).toMatchObject({ name: 'Claude Code', guessed: false });
    expect(launcher.chain.map((l) => l.alive)).toEqual([true, false, false]);
  });

  it('does not reuse memory for a different process with the same pid', () => {
    const memory: LauncherMemory = new Map();
    detectLauncher(105, full, { memory });
    const reused = table(proc(105, 1, 'node other', { startedAt: 'Sat Nov 21 10:00:00 2026' }));
    expect(detectLauncher(105, reused, { memory }).kind).toBe('unknown');
  });

  it('prefers a launch agent label', () => {
    const t = table(proc(105, 1, 'redis-server'));
    expect(
      detectLauncher(105, t, { launchdLabel: 'homebrew.mxcl.redis', memory: new Map() }),
    ).toMatchObject({ kind: 'launchd', name: 'homebrew.mxcl.redis' });
  });

  it.each([
    [{ CLAUDECODE: '1', TERM_PROGRAM: 'ghostty' }, 'Claude Code'],
    [{ CODEX_SANDBOX: 'seatbelt' }, 'Codex'],
    [{ CURSOR_AGENT: '1' }, 'Cursor Agent'],
    [{ GEMINI_CLI: '1' }, 'Gemini CLI'],
    [{ TERM_PROGRAM: 'iTerm.app' }, 'iTerm'],
    [{ __CFBundleIdentifier: 'com.microsoft.VSCode' }, 'VS Code'],
  ])('guesses an orphan from %j and says so', (env, name) => {
    const t = table(proc(105, 1, 'node x'));
    expect(detectLauncher(105, t, { env, memory: new Map() })).toMatchObject({
      name,
      guessed: true,
    });
  });

  it('is honest when nothing is known', () => {
    const memory: LauncherMemory = new Map();
    expect(detectLauncher(105, table(proc(105, 1, 'node x')), { memory }).name).toBe('Unknown');
    expect(detectLauncher(105, table(), { memory }).name).toBe('Unknown');
    const t = table(proc(9, 1, '/p/supervisor'), proc(105, 9, 'node x'));
    expect(detectLauncher(105, t, { memory })).toMatchObject({
      kind: 'unknown',
      name: 'supervisor',
    });
  });

  it('treats an app that listens itself as its own launcher', () => {
    const t = table(proc(100, 1, ghostty.exe, { exe: ghostty.exe }));
    expect(detectLauncher(100, t, { memory: new Map() }).name).toBe('Ghostty');
  });

  it('asks for the environment only when the chain says nothing', () => {
    expect(needsEnvironment(105, full)).toBe(false);
    expect(needsEnvironment(105, table(proc(105, 1, 'node x')))).toBe(true);
    expect(needsEnvironment(100, table(ghostty))).toBe(false);
    expect(needsEnvironment(1, table())).toBe(false);
  });
});

describe('isNoise', () => {
  const info = (exe: string) => proc(1, 0, exe, { exe });
  it('hides macOS services and desktop apps but never databases', () => {
    expect(isNoise(info('/System/Library/CoreServices/ControlCenter'), undefined)).toBe(true);
    expect(isNoise(info('/usr/libexec/rapportd'), undefined)).toBe(true);
    expect(isNoise(info('/Applications/Spotify.app/Contents/MacOS/Spotify'), undefined)).toBe(true);
    expect(
      isNoise(info('/Applications/Postgres.app/Contents/Versions/16/bin/postgres'), {
        name: 'PostgreSQL',
        category: 'database',
      }),
    ).toBe(false);
    expect(
      isNoise(info('/Applications/Docker.app/Contents/MacOS/com.docker.backend'), undefined),
    ).toBe(false);
    expect(isNoise(info('/usr/local/bin/node'), undefined)).toBe(false);
  });
});
