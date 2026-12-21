import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createActions } from '../../src/core/actions';
import { knownApp } from '../../src/core/apps';
import type { Result } from '../../src/core/exec';
import { cleanEnvironment, launchDetached } from '../../src/core/launch';
import { linuxRestartScript, linuxSystem } from '../../src/core/linux';
import { macSystem } from '../../src/core/mac';
import { isNoise } from '../../src/core/noise';
import { parseDockerPs } from '../../src/core/parsers/docker';
import { parseEnviron } from '../../src/core/parsers/env';
import {
  parseCmdline,
  parseMainPids,
  parsePasswd,
  parseProcNet,
  parseStat,
  parseUserService,
} from '../../src/core/parsers/proc';
import { realProcFs, type ProcFs } from '../../src/core/procfs';
import { isContainerForwarder, protection } from '../../src/core/protect';
import { createScanner } from '../../src/core/scanner';
import { catalog, parseSettings } from '../../src/core/settings';
import { autostartEntry, loginExecutable, loginItem } from '../../src/main/autostart';
import { lanAddress, panelPosition } from '../../src/main/position';
import type { ServerRow } from '../../src/shared/types';
import { fakeFiles, proc } from './fakes';

const temp = mkdtempSync(join(tmpdir(), 'jaffport-linux-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const HEADER =
  '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
const socket = (local: string, uid: number, inode: number, state = '0A') =>
  `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
const ANY6 = '00000000000000000000000000000000';

interface FakeProcess {
  pid: number;
  ppid?: number;
  uid?: number;
  argv: string[];
  exe?: string;
  comm?: string;
  cwd?: string;
  sockets?: number[];
  environ?: Record<string, string>;
  cgroup?: string;
}

/** `/proc` as the Linux backend reads it, built from a description of processes. */
function fakeProc(
  processes: FakeProcess[],
  sockets: string[] = [],
  extra: Record<string, string> = {},
): ProcFs {
  const files = new Map<string, string>(
    Object.entries({
      '/proc/sys/kernel/random/boot_id': 'boot-1\n',
      '/proc/net/tcp': [HEADER, ...sockets].join('\n'),
      '/etc/passwd': 'root:x:0:0::/root:/bin/sh\npostgres:x:114:120::/var/lib:/bin/sh\n',
      ...extra,
    }),
  );
  const links = new Map<string, string>();
  const folders = new Map<string, string[]>([['/proc', ['net', 'self']]]);
  for (const p of processes) {
    const base = `/proc/${p.pid}`;
    folders.get('/proc')?.push(String(p.pid));
    const rest = Array.from({ length: 20 }, () => '0');
    rest[0] = 'S';
    rest[1] = String(p.ppid ?? 1);
    rest[19] = String(p.pid * 10);
    files.set(`${base}/stat`, `${p.pid} (${p.comm ?? 'x) y'}) ${rest.join(' ')}`);
    const uid = p.uid ?? 1000;
    files.set(`${base}/status`, `Name:\tx\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
    files.set(`${base}/cmdline`, p.argv.length ? `${p.argv.join('\0')}\0` : '');
    if (p.environ) {
      const text = Object.entries(p.environ).map(([k, v]) => `${k}=${v}`);
      files.set(`${base}/environ`, text.join('\0'));
    }
    if (p.cgroup) files.set(`${base}/cgroup`, p.cgroup);
    if (p.exe) links.set(`${base}/exe`, p.exe);
    if (p.cwd) links.set(`${base}/cwd`, p.cwd);
    const fds = (p.sockets ?? []).map((inode, i) => {
      links.set(`${base}/fd/${i + 3}`, `socket:[${inode}]`);
      return String(i + 3);
    });
    links.set(`${base}/fd/0`, '/dev/null');
    folders.set(`${base}/fd`, ['0', ...fds]);
  }
  return {
    read: (path) => files.get(path),
    link: (path) => links.get(path),
    list: (path) => folders.get(path) ?? [],
  };
}

function runner(answers: (args: string[]) => Partial<Result> = () => ({})) {
  const calls: string[][] = [];
  const run = vi.fn(async (file: string, args: readonly string[]) => {
    calls.push([file, ...args]);
    return { code: 0, stdout: '', stderr: '', ...answers([...args]) };
  });
  return { run, calls };
}

function setup(
  proc: ProcFs,
  answers?: (args: string[]) => Partial<Result>,
  missing: string[] = [],
) {
  const { run, calls } = runner(answers);
  const launch = vi.fn(async (file: string) => {
    if (missing.includes(file)) throw new Error('ENOENT');
  });
  const system = linuxSystem({ run, launch, proc, uid: 1000, shell: '/usr/bin/zsh' });
  return { system, run, calls, launch };
}

describe('/proc parsers', () => {
  it('reads listening sockets with their addresses', () => {
    const text = [
      HEADER,
      socket('0100007F:0BB8', 1000, 11),
      socket('00000000:1F90', 0, 12),
      socket(`${ANY6}:0050`, 0, 13),
      socket('00000000000000000000000001000000:0051', 0, 14),
      socket('0000000000000000FFFF00000401A8C0:0052', 0, 15),
      socket('000000FD000000000000000001000000:0053', 0, 16),
      socket('0100007F:0BB9', 1000, 17, '01'),
      'garbage',
    ].join('\n');
    expect(parseProcNet(text).map((s) => [s.address, s.port, s.uid, s.inode])).toEqual([
      ['127.0.0.1', 3000, 1000, '11'],
      ['*', 8080, 0, '12'],
      ['*', 80, 0, '13'],
      ['::1', 81, 0, '14'],
      ['192.168.1.4', 82, 0, '15'],
      ['fd00::1', 83, 0, '16'],
    ]);
  });

  it('survives process names that contain brackets and spaces', () => {
    const rest = ['S', '7', ...Array.from({ length: 17 }, () => '0'), '999'].join(' ');
    expect(parseStat(`5 (a) (b c) ${rest}`)).toEqual({
      comm: 'a) (b c',
      ppid: 7,
      startTicks: '999',
    });
    expect(parseStat('')).toBeUndefined();
    expect(parseStat('5 (a) S')).toBeUndefined();
  });

  it('splits arguments without losing spaces inside them', () => {
    expect(parseCmdline('node\0/a b/server.js\0')).toEqual(['node', '/a b/server.js']);
    expect(parseCmdline('')).toEqual([]);
  });

  it('keeps real empty arguments but drops the padding of a rewritten title', () => {
    expect(parseCmdline('x\0--opt\0\0')).toEqual(['x', '--opt', '']);
    expect(parseCmdline('x\0\0')).toEqual(['x', '']);
    expect(parseCmdline('next-server (v15)\0\0')).toEqual(['next-server (v15)']);
    expect(parseCmdline('sshd\0\0\0\0')).toEqual(['sshd']);
  });

  it('keeps only the known environment variables', () => {
    expect(parseEnviron('SECRET=1\0TERM_PROGRAM=vscode\0CLAUDECODE=a=b\0')).toEqual({
      TERM_PROGRAM: 'vscode',
      CLAUDECODE: 'a=b',
    });
  });

  it('reads user names', () => {
    expect(parsePasswd('# note\nana:x:1001:1001::/h:/bin/sh\n').get(1001)).toBe('ana');
  });

  const cgroup = (path: string) => `0::/user.slice/user-1000.slice/user@1000.service/${path}\n`;

  it.each([
    [cgroup('app.slice/api.service'), 'api.service'],
    [cgroup('app.slice/app-api.service'), 'app-api.service'],
    [cgroup('app.slice/vte-spawn-1.scope'), undefined],
    [cgroup('init.scope'), undefined],
    ['0::/system.slice/nginx.service\n', undefined],
  ])('finds the user service in %j', (text, unit) => {
    expect(parseUserService(text, 1000)).toBe(unit);
  });

  it('reads the main processes of units that have their own file', () => {
    const unit = (id: string, pid: number, file: string) =>
      `Id=${id}\nMainPID=${pid}\nFragmentPath=${file}\n`;
    const output = [
      unit('a.service', 5, '/h/.config/systemd/user/a.service'),
      unit('idle.service', 0, '/usr/lib/systemd/user/idle.service'),
      unit('app-code.service', 6, '/run/user/1000/systemd/transient/app-code.service'),
      unit('x@autostart.service', 7, '/run/user/1000/systemd/generator.late/x.service'),
      unit('gone.service', 8, ''),
    ].join('\n');
    expect([...parseMainPids(output)]).toEqual([[5, 'a.service']]);
  });
});

describe('Linux processes and sockets', () => {
  it('builds the process table with exact arguments', async () => {
    const { system } = setup(
      fakeProc([
        { pid: 10, argv: ['node', '/a b/s.js'], exe: '/usr/bin/node (deleted)' },
        { pid: 11, ppid: 10, argv: ['next-server (v15)'], comm: 'next-server' },
        { pid: 12, uid: 0, argv: [], comm: 'kworker' },
        { pid: 13, uid: 0, argv: ['/usr/sbin/sshd', '-D'] },
      ]),
    );
    const table = await system.processTable();
    expect(table.get(10)).toEqual({
      pid: 10,
      ppid: 1,
      uid: 1000,
      startedAt: 'boot-1+100',
      command: 'node /a b/s.js',
      exe: '/usr/bin/node',
      argv: ['node', '/a b/s.js'],
    });
    expect(table.get(11)).toMatchObject({ exe: 'next-server', command: 'next-server (v15)' });
    expect(table.get(11)).not.toHaveProperty('argv');
    expect(table.get(12)).toMatchObject({ command: '[kworker]', exe: 'kworker' });
    expect(table.get(13)?.exe).toBe('/usr/sbin/sshd');
  });

  it('fails loudly when /proc cannot be read', async () => {
    const empty: ProcFs = { read: () => undefined, link: () => undefined, list: () => [] };
    const { system } = setup(empty);
    await expect(system.processTable()).rejects.toThrow('process list');
    await expect(system.listeners([])).rejects.toThrow('ports');
  });

  it('matches sockets to processes and reports the rest as unowned', async () => {
    const { system } = setup(
      fakeProc(
        [
          { pid: 10, argv: ['node'], sockets: [11] },
          { pid: 20, ppid: 10, argv: ['node'], sockets: [11] },
        ],
        [
          socket('0100007F:0BB8', 1000, 11),
          socket('00000000:1538', 114, 12),
          socket('00000000:1F90', 999, 13),
        ],
      ),
    );
    expect(await system.listeners([])).toEqual({
      listeners: [
        { pid: 10, address: '127.0.0.1', port: 3000 },
        { pid: 20, address: '127.0.0.1', port: 3000 },
      ],
      unowned: [
        { uid: 114, owner: 'postgres', address: '*', port: 5432 },
        { uid: 999, owner: '999', address: '*', port: 8080 },
      ],
    });
    expect(await system.isListening(10)).toBe(true);
    expect(await system.isListening(99)).toBe(false);
  });

  it('reads working folders, environment hints and power saving', async () => {
    const files = fakeProc(
      [
        { pid: 10, argv: ['x'], cwd: '/h/app', environ: { CLAUDECODE: '1', TOKEN: 's' } },
        { pid: 11, argv: ['y'], environ: { TOKEN: 's' } },
      ],
      [],
      { '/sys/firmware/acpi/platform_profile': 'low-power\n' },
    );
    const { system } = setup(files);
    expect([...(await system.cwds([10, 11]))]).toEqual([[10, '/h/app']]);
    expect([...(await system.envHints([10, 11]))]).toEqual([[10, { CLAUDECODE: '1' }]]);
    expect(await system.lowPower()).toBe(true);
    expect(await setup(fakeProc([])).system.lowPower()).toBe(false);
  });

  it('reads this machine through the real filesystem helpers', () => {
    expect(realProcFs.read(join(temp, 'missing'))).toBeUndefined();
    expect(realProcFs.link(join(temp, 'missing'))).toBeUndefined();
    expect(realProcFs.list(join(temp, 'missing'))).toEqual([]);
    expect(realProcFs.list(temp)).toEqual([]);
  });
});

describe('Linux services', () => {
  const cgroup = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/api.service\n';
  const processes = fakeProc([{ pid: 10, argv: ['node'], cgroup }]);
  const info = proc(10, 1, 'node', { uid: 1000 });

  it('asks systemd which processes are main processes', async () => {
    const stdout = 'Id=api.service\nMainPID=10\nFragmentPath=/h/api.service\n';
    const { system, calls } = setup(processes, () => ({ stdout }));
    expect([...(await system.services([info]))]).toEqual([[10, 'api.service']]);
    expect(calls[0]).toEqual([
      '/usr/bin/systemctl',
      '--user',
      'show',
      '--property=Id',
      '--property=MainPID',
      '--property=FragmentPath',
      'api.service',
    ]);
  });

  it('does not ask when nothing runs in a service, and copes without systemd', async () => {
    const quiet = setup(processes);
    expect((await quiet.system.services([{ ...info, uid: 0 }])).size).toBe(0);
    expect(quiet.run).not.toHaveBeenCalled();
    const broken = setup(processes, () => {
      throw new Error('no systemctl');
    });
    expect((await broken.system.services([info])).size).toBe(0);
  });

  it('stops and starts a unit, reporting failures', async () => {
    const { system, calls } = setup(processes);
    expect(await system.serviceHandle('api.service')).toBe('api.service');
    await system.stopService('api.service');
    await system.startService('api.service');
    expect(calls).toEqual([
      ['/usr/bin/systemctl', '--user', 'stop', 'api.service'],
      ['/usr/bin/systemctl', '--user', 'start', 'api.service'],
    ]);
    expect(system.serviceStartCommand('a b')).toBe("systemctl --user start 'a b'");
    const failing = setup(processes, () => ({ code: 1, stderr: 'denied' }));
    await expect(failing.system.stopService('a')).rejects.toThrow('denied');
    const silent = setup(processes, () => ({ code: 5 }));
    await expect(silent.system.startService('a')).rejects.toThrow('exited with 5');
  });
});

describe('scanning and stopping on Linux', () => {
  const files = fakeProc(
    [
      { pid: 10, argv: ['node', 'server.js'], exe: '/usr/bin/node', cwd: '/h/app', sockets: [11] },
      { pid: 30, uid: 1000, argv: ['/usr/bin/pipewire'], exe: '/usr/bin/pipewire', sockets: [31] },
    ],
    [
      socket('0100007F:0BB8', 1000, 11),
      socket('0100007F:0FA0', 1000, 31),
      socket('00000000:1538', 114, 12),
      socket('0100007F:1538', 114, 13),
      socket('00000000:0016', 0, 14),
      socket('0100007F:2328', 1000, 15),
    ],
  );

  async function scan(): Promise<ServerRow[]> {
    const { system, run } = setup(files);
    const scanner = createScanner({
      system,
      run,
      files: fakeFiles({ '/h/app/package.json': '{"name":"shop"}' }),
      home: '/h',
      uid: 1000,
      selfPid: 90,
      memory: new Map(),
    });
    return (await scanner()).servers;
  }

  it('lists own servers and unowned ports', async () => {
    const rows = await scan();
    expect(rows.map((r) => [r.ports[0]?.port, r.name, r.canStop, r.noise])).toEqual([
      [22, 'Owned by root', false, true],
      [3000, 'shop', true, false],
      [4000, 'pipewire', false, true],
      [5432, 'Owned by postgres', false, false],
      [9000, 'Owned by 1000', false, false],
    ]);
    expect(rows[1]).toMatchObject({ cwd: '/h/app', argv: ['node', 'server.js'] });
    expect(rows[3]).toMatchObject({
      id: 'u:114:5432',
      exposure: 'network',
      ports: [{ port: 5432, addresses: ['*', '127.0.0.1'] }],
      locked: 'It belongs to another user.',
    });
    expect(rows[3]).not.toHaveProperty('pid');
    expect(rows[4]?.locked).toBe('Its process cannot be inspected.');
  });

  it('never signals a session process, even when asked to force it', async () => {
    const rows = await scan();
    const { system, run } = setup(files);
    const kill = vi.fn();
    const actions = createActions({
      system,
      run,
      files: fakeFiles({}),
      home: '/h',
      uid: 1000,
      selfPid: 90,
      kill,
      sleep: async () => {},
    });
    const session = { ...rows[2]!, canStop: true };
    expect(await actions.stop(session, { force: true })).toMatchObject({ status: 'refused' });
    expect(kill).not.toHaveBeenCalled();
  });
});

describe('Linux rules', () => {
  const at = (exe: string, command = exe) => proc(50, 1, command, { exe });

  it.each([
    ['/usr/libexec/gnome-terminal-server', 'GNOME Terminal'],
    ['/usr/bin/konsole', 'Konsole'],
    ['/usr/bin/ghostty', 'Ghostty'],
    ['/usr/share/code/code', 'VS Code'],
    ['/snap/code/190/usr/share/code/code', 'VS Code'],
    ['/usr/share/cursor/cursor', 'Cursor'],
    ['/opt/idea/bin/idea', 'IntelliJ IDEA'],
    ['/opt/android-studio/bin/studio', 'Android Studio'],
    ['/home/a/.local/share/claude/versions/2.1', 'Claude Code'],
  ])('recognises %s', (exe, name) => {
    expect(knownApp(at(exe))?.name).toBe(name);
  });

  it('does not mistake other programs called code or idea', () => {
    expect(knownApp(at('/home/a/bin/code'))).toBeUndefined();
    expect(knownApp(at('/home/a/idea'))).toBeUndefined();
    expect(knownApp(at('/home/a/android-studio/server'))).toBeUndefined();
  });

  it('lets user servers in system folders be stopped', () => {
    expect(protection(at('/usr/sbin/nginx'), 'linux')).toBeUndefined();
    expect(protection(at('/usr/sbin/nginx'))).toContain('macOS');
  });

  it.each([
    '/usr/lib/systemd/systemd',
    '/usr/lib/systemd/systemd-resolved',
    '/usr/bin/gnome-shell',
    '/usr/bin/dbus-daemon',
    '/usr/bin/ssh-agent',
    '/usr/bin/dockerd',
    '/usr/bin/containerd',
    '/usr/bin/containerd-shim-runc-v2',
    '/usr/bin/docker-proxy',
    '/usr/bin/rootlessport',
    '/usr/bin/pasta.avx2',
    '/usr/bin/passt',
    '/usr/bin/passt.avx2',
    '/usr/bin/Xvnc',
    '/usr/bin/Xtigervnc',
    '/usr/libexec/gnome-remote-desktop-daemon',
    '/usr/libexec/gnome-terminal-server',
  ])('protects %s', (exe) => {
    expect(protection(at(exe), 'linux')).toBeDefined();
  });

  it('keeps Linux engine names out of the macOS rules', () => {
    expect(isContainerForwarder(at('/Users/a/pasta'))).toBe(false);
    expect(protection(at('/Users/a/pasta'))).toBeUndefined();
  });

  it('reads containers as Podman prints them', () => {
    const output = JSON.stringify([
      {
        Id: 'abc',
        Names: ['web'],
        Image: 'docker.io/library/nginx:latest',
        Labels: { 'com.docker.compose.project': 'shop' },
        Ports: [
          { host_ip: '', host_port: 8080, container_port: 80, range: 2, protocol: 'tcp' },
          { host_ip: '127.0.0.1', host_port: 53, protocol: 'udp' },
        ],
      },
      { Id: 'def', Names: null, Image: 'x', Labels: null, Ports: null },
    ]);
    expect(parseDockerPs(output)).toEqual([
      {
        containerId: 'abc',
        container: 'web',
        image: 'docker.io/library/nginx:latest',
        composeProject: 'shop',
        ports: [
          { port: 8080, addresses: ['0.0.0.0'] },
          { port: 8081, addresses: ['0.0.0.0'] },
        ],
      },
    ]);
    expect(parseDockerPs('[not json')).toEqual([]);
  });

  it('hides session and desktop helpers but not databases', () => {
    expect(isNoise(at('/usr/libexec/tracker'), undefined, 'linux')).toBe(true);
    expect(isNoise(at('/usr/bin/pipewire'), undefined, 'linux')).toBe(true);
    expect(isNoise(at('/usr/bin/node'), undefined, 'linux')).toBe(false);
    expect(
      isNoise(at('/usr/libexec/db'), { name: 'PostgreSQL', category: 'database' }, 'linux'),
    ).toBe(false);
  });
});

describe('opening apps and restarting on Linux', () => {
  const files = fakeProc([]);

  it('writes a script for the user shell that stays open on failure', () => {
    const script = linuxRestartScript('/h/My App', ['npm', 'run', 'dev; rm -rf /'], '/usr/bin/zsh');
    expect(script).toMatch(
      /^#!\/usr\/bin\/zsh -il\ncd -- '\/h\/My App' \|\| exit 1\nnpm run 'dev; rm -rf \/'\n/,
    );
    expect(script).toContain('read -r _');
    expect(linuxRestartScript('/a', ['x'], '/usr/bin/fish')).toMatch(/^#!\/bin\/bash -il\n/);
    expect(linuxRestartScript('/a', ['x'])).toMatch(/^#!\/bin\/bash/);
    const { system } = setup(files);
    expect(system.restartScript('/a', ['x'])).toMatch(/^#!\/usr\/bin\/zsh/);
    expect(system.scriptExtension).toBe('sh');
  });

  // Runs the script for real: `status`, for one, is read-only in zsh.
  it.each(['/bin/bash', '/bin/zsh'].filter((shell) => existsSync(shell)))(
    'holds the window open after a failure in %s',
    (shell) => {
      const flags = shell.endsWith('zsh') ? ['-f'] : ['--noprofile', '--norc'];
      const run = (command: string) =>
        spawnSync(shell, [...flags, '-c', linuxRestartScript(temp, [command], shell)], {
          input: '\n',
          encoding: 'utf8',
        });
      expect(run('false').stdout).toContain('exited with status 1. Press Return');
      expect(run('false').stderr).toBe('');
      expect(run('true')).toMatchObject({ status: 0, stdout: '', stderr: '' });
    },
  );

  it('opens an editor with the folder as its argument', async () => {
    const { system, launch } = setup(files);
    await system.openApp('code', '/h/app');
    expect(launch).toHaveBeenCalledWith('code', ['/h/app'], undefined);
  });

  it('opens terminals in the folder', async () => {
    const { system, launch } = setup(files);
    await system.openApp('konsole', '/h/app');
    expect(launch).toHaveBeenCalledWith('konsole', ['--workdir', '/h/app'], '/h/app');
  });

  it('falls back through the usual terminals for the system default', async () => {
    const { system, launch } = setup(files, undefined, ['x-terminal-emulator']);
    await system.runInTerminal('terminal', '/s.sh');
    expect(launch).toHaveBeenLastCalledWith('gnome-terminal', ['--', '/s.sh'], undefined);
    await system.openApp('x-terminal-emulator', '/h');
    expect(launch).toHaveBeenLastCalledWith('gnome-terminal', ['--working-directory=/h'], '/h');
  });

  it.each([
    ['konsole', 'konsole', ['-e', '/s.sh']],
    ['xfce', 'xfce4-terminal', ['-x', '/s.sh']],
    ['ghostty', 'ghostty', ['-e', '/s.sh']],
    ['kitty', 'kitty', ['/s.sh']],
    ['alacritty', 'alacritty', ['-e', '/s.sh']],
    // A macOS choice left in a copied settings file.
    ['iterm', 'x-terminal-emulator', ['-e', '/s.sh']],
  ] as const)('runs a script in %s', async (id, program, args) => {
    const { system, launch } = setup(files);
    await system.runInTerminal(id, '/s.sh');
    expect(launch).toHaveBeenCalledWith(program, args, undefined);
  });

  it('says which program is missing', async () => {
    const { system } = setup(files, undefined, ['zed']);
    await expect(system.openApp('zed', '/h')).rejects.toThrow('Could not open zed');
  });

  it('opens folders on macOS through open', async () => {
    const { run, calls } = runner();
    await macSystem({ run, uid: 1 }).openApp('Zed', '/p');
    expect(calls).toEqual([['/usr/bin/open', '-a', 'Zed', '/p']]);
    const failing = macSystem({ run: runner(() => ({ code: 1 })).run, uid: 1 });
    await expect(failing.openApp('Zed', '/p')).rejects.toThrow('Could not open Zed');
  });

  it('removes what an AppImage added to the environment', () => {
    const environment = {
      APPDIR: '/tmp/.mount_J',
      APPIMAGE: '/h/J.AppImage',
      OWD: '/h',
      PATH: '/tmp/.mount_J/usr/bin:/usr/bin',
      LD_LIBRARY_PATH: '/tmp/.mount_J/usr/lib:',
      HOME: '/h',
    };
    expect(cleanEnvironment(environment)).toEqual({ PATH: '/usr/bin', HOME: '/h' });
    expect(cleanEnvironment({ PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin' });
  });

  it('starts programs and rejects missing ones', async () => {
    const launch = launchDetached(process.env);
    await expect(launch(process.execPath, ['-e', ''])).resolves.toBeUndefined();
    await expect(launch(join(temp, 'nope'), [])).rejects.toThrow();
  });
});

describe('Linux desktop', () => {
  it('has its own editors, terminals and shortcut', () => {
    expect(catalog('linux').editors.xcode).toBeUndefined();
    expect(parseSettings({}, 'linux').shortcut).toBe('Control+Alt+Shift+J');
    expect(parseSettings({ terminal: 'konsole', editor: 'xcode' }, 'linux')).toMatchObject({
      terminal: 'konsole',
      editor: 'vscode',
    });
    expect(parseSettings({ terminal: 'konsole' }).terminal).toBe('terminal');
    expect(parseSettings({ shortcut: 'Super+J' }, 'linux').shortcut).toBe('Super+J');
  });

  it('puts the panel at the top right when the icon position is unknown', () => {
    const area = { x: 0, y: 30, width: 1920, height: 1000 };
    expect(panelPosition({ x: 0, y: 0, width: 0, height: 0 }, { width: 420 }, area)).toEqual({
      x: 1492,
      y: 34,
    });
  });

  it('registers an AppImage only when Jaffport runs from it', () => {
    const environment = { APPIMAGE: '/h/J.AppImage', APPDIR: '/tmp/.mount_J' };
    expect(loginExecutable(environment, '/tmp/.mount_J/jaffport')).toBe('/h/J.AppImage');
    expect(loginExecutable(environment, '/opt/Jaffport/jaffport')).toBe('/opt/Jaffport/jaffport');
    expect(loginExecutable({}, '/opt/x')).toBe('/opt/x');
  });

  it('ignores container and virtual bridges when picking the network address', () => {
    const ip = (address: string) => [{ family: 'IPv4', internal: false, address }];
    expect(
      lanAddress({ docker0: ip('172.17.0.1'), 'br-1a': ip('172.18.0.1'), wlan0: ip('10.0.0.5') }),
    ).toBe('10.0.0.5');
  });

  it('writes and removes the autostart entry', () => {
    const app = { getLoginItemSettings: vi.fn(), setLoginItemSettings: vi.fn() };
    const item = loginItem({ os: 'linux', app, executable: '/h/J.AppImage', configHome: temp });
    expect(item.get()).toBe(false);
    item.set(true);
    expect(item.get()).toBe(true);
    expect(readFileSync(join(temp, 'autostart', 'jaffport.desktop'), 'utf8')).toContain(
      'Exec="/h/J.AppImage"\n',
    );
    item.set(false);
    item.set(false);
    expect(item.get()).toBe(false);
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('quotes awkward paths in the autostart entry', () => {
    expect(autostartEntry('/h/a "b" $c 50%')).toContain('Exec="/h/a \\\\"b\\\\" \\\\$c 50%%"');
    expect(autostartEntry('/a\\b`c')).toContain('Exec="/a\\\\\\\\b\\\\`c"');
  });

  it('uses the login item on macOS', () => {
    const app = {
      getLoginItemSettings: vi.fn(() => ({ openAtLogin: true })),
      setLoginItemSettings: vi.fn(),
    };
    const item = loginItem({
      os: 'darwin',
      app: app as never,
      executable: '/x',
      configHome: temp,
    });
    expect(item.get()).toBe(true);
    item.set(false);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: false });
  });
});
