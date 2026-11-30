import { describe, expect, it } from 'vitest';
import type { LauncherMemory } from '../../src/core/launcher';
import { createScanner, isExposed, portsByOwner } from '../../src/core/scanner';
import { fakeFiles, fakeRunner, proc, table, type Machine } from './fakes';

const home = '/Users/a';
const ghosttyExe = '/Applications/Ghostty.app/Contents/MacOS/ghostty';

function machine(): Machine {
  return {
    processes: [
      proc(1, 0, '/sbin/launchd', { uid: 0 }),
      proc(10, 1, ghosttyExe, { exe: ghosttyExe }),
      proc(11, 10, '-zsh'),
      proc(20, 11, 'npm run dev', { exe: 'node' }),
      proc(21, 20, 'node /Users/a/shop/node_modules/.bin/vite', { exe: '/usr/local/bin/node' }),
      proc(30, 1, '/opt/homebrew/bin/redis-server *:6379'),
      proc(40, 1, '/usr/libexec/rapportd', { uid: 0 }),
      proc(90, 1, '/Applications/Jaffport.app/Contents/MacOS/Jaffport'),
      proc(91, 90, 'helper'),
    ],
    sockets: [
      [21, '127.0.0.1', 5173],
      [21, '[::1]', 5173],
      [30, '*', 6379],
      [91, '127.0.0.1', 4444],
    ],
    netstat:
      'tcp4  0  0  *.55275  *.*  LISTEN  0  0  1  1  rapportd:40  00100 0\n' +
      'tcp4  0  0  127.0.0.1.5173  *.*  LISTEN  0  0  1  1  node:21  00100 0',
    cwds: { 20: '/Users/a/shop', 21: '/Users/a/shop', 30: '/' },
    launchctl: '30\t0\thomebrew.mxcl.redis',
  };
}

const files = fakeFiles({
  '/Users/a/shop/package.json': '{"name":"shop"}',
  '/Users/a/shop/.git/HEAD': 'ref: refs/heads/main',
  '/usr/local/bin/docker': '',
});

function scanner(m: Machine, tree = files) {
  const { run, calls } = fakeRunner(m);
  const memory: LauncherMemory = new Map();
  return {
    calls,
    memory,
    scan: createScanner({ run, files: tree, home, uid: 501, selfPid: 90, memory }),
  };
}

describe('isExposed', () => {
  it('treats only loopback as local', () => {
    expect(['127.0.0.1', '127.1.2.3', '::1', 'localhost'].map(isExposed)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(['*', '0.0.0.0', '::', '192.168.1.5', 'fe80::1%en0'].every(isExposed)).toBe(true);
  });
});

describe('portsByOwner', () => {
  const t = table(proc(2, 1, 'a'), proc(3, 2, 'b'), proc(4, 3, 'c'), proc(5, 1, 'd'));

  it('gives a shared port to the highest ancestor holding it', () => {
    const owners = portsByOwner(
      [
        { pid: 4, port: 80, address: '*' },
        { pid: 3, port: 80, address: '*' },
        { pid: 2, port: 80, address: '*' },
        { pid: 4, port: 9, address: '*' },
      ],
      t,
    );
    expect([...owners.keys()].sort()).toEqual([2, 4]);
    expect(owners.get(4)?.map((p) => p.port)).toEqual([9]);
  });

  it('keeps unrelated processes apart and drops unknown pids', () => {
    const owners = portsByOwner(
      [
        { pid: 2, port: 80, address: '127.0.0.1' },
        { pid: 5, port: 80, address: '::1' },
        { pid: 99, port: 81, address: '*' },
      ],
      t,
    );
    expect([...owners.keys()].sort()).toEqual([2, 5]);
  });
});

describe('scan', () => {
  it('describes each server with project, framework and launcher', async () => {
    const { servers, warnings } = await scanner(machine()).scan();
    expect(warnings).toEqual([]);
    expect(servers.map((s) => s.ports[0]?.port)).toEqual([5173, 6379, 55275]);

    const [vite, redis, system] = servers;
    expect(vite).toMatchObject({
      name: 'shop',
      pid: 21,
      exposure: 'local',
      cwd: '/Users/a/shop',
      command: 'npm run dev',
      argv: ['npm', 'run', 'dev'],
      project: { name: 'shop', root: '/Users/a/shop', branch: 'main' },
      framework: { name: 'Vite' },
      launcher: { name: 'Ghostty', guessed: false },
      noise: false,
      canStop: true,
    });
    expect(vite?.ports).toEqual([{ port: 5173, addresses: ['127.0.0.1', '::1'] }]);
    expect(redis).toMatchObject({
      name: 'Redis',
      exposure: 'network',
      launchdLabel: 'homebrew.mxcl.redis',
      launcher: { kind: 'launchd' },
    });
    expect(system).toMatchObject({ name: 'rapportd', noise: true, canStop: false });
    expect(system?.locked).toContain('another user');
  });

  it('never lists itself', async () => {
    const { servers } = await scanner(machine()).scan();
    expect(servers.some((s) => s.ports.some((p) => p.port === 4444))).toBe(false);
  });

  it('reads each working directory only once and forgets dead processes', async () => {
    const m = machine();
    const s = scanner(m);
    await s.scan();
    await s.scan();
    expect(s.calls.filter((c) => c.includes('cwd'))).toHaveLength(1);
    expect(s.memory.size).toBeGreaterThan(0);
    m.processes = m.processes.filter((p) => p.pid !== 21);
    await s.scan();
    expect(s.memory.size).toBe(0);
  });

  it('keeps the launcher of an orphan, and guesses one it never saw', async () => {
    const m = machine();
    const s = scanner(m);
    await s.scan();
    const orphan = proc(21, 1, 'node /Users/a/shop/node_modules/.bin/vite', { exe: 'node' });
    m.processes = [proc(1, 0, 'launchd'), orphan, proc(50, 1, 'node late.js', { exe: 'node' })];
    m.sockets = [
      [21, '*', 5173],
      [50, '*', 8000],
    ];
    m.env = '50 node late.js CLAUDECODE=1';
    m.netstat = '';
    const { servers } = await s.scan();
    expect(servers[0]?.launcher).toMatchObject({ name: 'Ghostty', guessed: false });
    expect(servers[1]?.launcher).toMatchObject({ name: 'Claude Code', guessed: true });
    // Only parentless processes have their environment read: redis first, then the orphans.
    expect(s.calls.filter((c) => c.includes('-Eww')).map((c) => c.at(-1))).toEqual(['30', '21,50']);
  });

  it('replaces Docker proxy ports with container rows', async () => {
    const m = machine();
    const dockerExe = '/Applications/Docker.app/Contents/MacOS/com.docker.backend';
    m.processes.push(proc(60, 1, dockerExe, { exe: dockerExe }));
    m.sockets = [
      [60, '*', 5432],
      [60, '*', 6443],
    ];
    m.netstat = '';
    m.docker = {
      code: 0,
      stderr: '',
      stdout: JSON.stringify({
        ID: 'abc',
        Names: 'db-1',
        Image: 'docker.io/library/postgres:16',
        Ports: '127.0.0.1:5432->5432/tcp',
        Labels: 'com.docker.compose.project=shop',
      }),
    };
    const { servers } = await scanner(m).scan();
    expect(servers.map((s) => [s.kind, s.ports.map((p) => p.port)])).toEqual([
      ['docker', [5432]],
      ['process', [6443]],
    ]);
    expect(servers[0]).toMatchObject({
      id: 'd:abc',
      name: 'db-1',
      framework: { name: 'PostgreSQL' },
      launcher: { name: 'Compose: shop' },
      exposure: 'local',
      noise: false,
    });
  });

  it('drops a proxy whose every port belongs to a container', async () => {
    const m = machine();
    const forwarder = 'ssh -F /Users/a/.colima/ssh.config';
    m.processes.push(proc(60, 1, forwarder, { exe: '/usr/bin/ssh' }));
    m.sockets = [[60, '*', 80]];
    m.netstat = '';
    m.docker = {
      code: 0,
      stderr: '',
      stdout: '{"ID":"w","Names":"web","Image":"nginx","Ports":"0.0.0.0:80->80/tcp"}',
    };
    const { servers } = await scanner(m).scan();
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      launcher: { name: 'Docker' },
      framework: { name: 'nginx' },
    });
  });

  it.each([
    [{ code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' }, []],
    [{ code: 1, stdout: '', stderr: 'boom' }, ['Docker containers could not be listed.']],
  ])('reports Docker failures sensibly (%#)', async (docker, expected) => {
    const m = machine();
    m.docker = docker;
    expect((await scanner(m).scan()).warnings).toEqual(expected);
  });

  it('survives slow or missing helpers', async () => {
    const m = machine();
    m.broken = ['docker', 'netstat', 'launchctl'];
    const { servers, warnings } = await scanner(m).scan();
    expect(servers.length).toBeGreaterThan(0);
    expect(warnings).toHaveLength(2);
  });

  it('keeps the last containers while Docker is not answering', async () => {
    const m = machine();
    m.docker = {
      code: 0,
      stderr: '',
      stdout: '{"ID":"w","Names":"web","Image":"nginx","Ports":"0.0.0.0:80->80/tcp"}',
    };
    const s = scanner(m);
    await s.scan();
    const has = async () => (await s.scan()).servers.some((r) => r.id === 'd:w');
    m.broken = ['docker'];
    expect(await has()).toBe(true);
    m.broken = [];
    m.docker = { code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' };
    expect(await has()).toBe(false);
  });

  it('names app listeners after the app and Apple jobs after macOS', async () => {
    const m = machine();
    m.processes.push(proc(70, 1, ghosttyExe, { exe: ghosttyExe }));
    m.sockets = [
      [70, '*', 1],
      [40, '*', 2],
    ];
    m.netstat = '';
    m.cwds = { 70: '/Users/a/shop' };
    m.launchctl = '40\t0\tcom.apple.rapportd';
    const { servers } = await scanner(m).scan();
    expect(servers.map((r) => [r.name, r.launcher.name])).toEqual([
      ['Ghostty', 'Ghostty'],
      ['rapportd', 'macOS'],
    ]);
  });

  it('skips Docker when it is not installed', async () => {
    const s = scanner(machine(), fakeFiles({}));
    await s.scan();
    expect(s.calls.some((c) => c[0]?.endsWith('docker'))).toBe(false);
  });

  it.each(['lsof', 'ps'])(
    'fails loudly rather than returning nothing when %s fails',
    async (name) => {
      const m = machine();
      m.broken = [name];
      await expect(scanner(m).scan()).rejects.toThrow();
    },
  );

  it('rejects an lsof error and an empty process list', async () => {
    const m = machine();
    const { run } = fakeRunner(m);
    const failing = createScanner({
      run: async (file, args) =>
        file.endsWith('lsof') ? { code: 1, stdout: '', stderr: 'denied' } : run(file, args),
      files,
      home,
      uid: 501,
      selfPid: 90,
      memory: new Map(),
    });
    await expect(failing()).rejects.toThrow('lsof failed');
    m.processes = [];
    await expect(scanner(m).scan()).rejects.toThrow('process list');
  });
});
