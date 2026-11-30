import { describe, expect, it, vi } from 'vitest';
import { createActions } from '../../src/core/actions';
import type { ProcessInfo, RecentEntry, ServerRow } from '../../src/shared/types';
import { fakeFiles, fakeRunner, proc, START, type Machine } from './fakes';

const row = (extra: Partial<ServerRow> = {}): ServerRow => ({
  id: 'p:1',
  kind: 'process',
  name: 'x',
  pid: 20,
  startedAt: START,
  ports: [],
  exposure: 'local',
  launcher: { kind: 'unknown', name: 'Unknown', guessed: true, chain: [] },
  noise: false,
  canStop: true,
  ...extra,
});

function setup(processes: ProcessInfo[], options: { dies?: boolean; respawn?: boolean } = {}) {
  const machine: Machine = { processes, sockets: [] };
  const { run, calls } = fakeRunner(machine);
  const kill = vi.fn((pid: number) => {
    if (options.dies === false) return;
    machine.processes = machine.processes.filter((p) => p.pid !== pid);
    if (options.respawn) machine.processes.push(proc(77, 15, 'node new.js'));
  });
  const actions = createActions({
    run,
    files: fakeFiles({ '/usr/local/bin/docker': '' }),
    home: '/Users/a',
    uid: 501,
    selfPid: 90,
    kill,
    sleep: async () => {},
  });
  return { actions, kill, machine, calls };
}

const base = [proc(10, 1, '-zsh'), proc(20, 10, 'node server.js'), proc(90, 5, 'Jaffport')];

describe('stop', () => {
  it('asks politely and confirms the process left', async () => {
    const { actions, kill } = setup(base);
    expect(await actions.stop(row())).toEqual({ status: 'stopped' });
    expect(kill).toHaveBeenCalledExactlyOnceWith(20, 'SIGTERM');
  });

  it('force stops only when asked', async () => {
    const { actions, kill } = setup(base);
    await actions.stop(row(), { force: true });
    expect(kill).toHaveBeenCalledWith(20, 'SIGKILL');
  });

  it('reports a server that ignores the request', async () => {
    const { actions } = setup(base, { dies: false });
    expect(await actions.stop(row())).toEqual({ status: 'still-running' });
  });

  it('does not signal a reused pid', async () => {
    const { actions, kill } = setup([
      proc(20, 1, 'other', { startedAt: 'Sat Nov 21 1:00:00 2026' }),
    ]);
    expect(await actions.stop(row())).toEqual({ status: 'gone' });
    expect(kill).not.toHaveBeenCalled();
  });

  it.each([
    ['another user', [proc(20, 1, 'x', { uid: 0 })], 20],
    ['a system pid', [proc(1, 0, 'x')], 1],
    ['itself', base, 90],
    ['its own parent', [...base, proc(5, 1, 'npm start')], 5],
  ])('refuses %s', async (_label, processes, pid) => {
    const { actions, kill } = setup(processes);
    expect((await actions.stop(row({ pid }))).status).toBe('refused');
    expect(kill).not.toHaveBeenCalled();
  });

  it('refuses rows it cannot stop', async () => {
    const { actions } = setup(base);
    expect((await actions.stop(row({ canStop: false }))).status).toBe('refused');
    const { pid: _pid, ...noPid } = row();
    expect((await actions.stop(noPid)).status).toBe('refused');
  });

  it.each([
    ['ESRCH', 'gone'],
    ['EPERM', 'refused'],
  ])('handles kill failing with %s', async (code, status) => {
    const { actions, kill } = setup(base);
    kill.mockImplementation(() => {
      throw Object.assign(new Error(code), { code });
    });
    expect((await actions.stop(row())).status).toBe(status);
  });

  const watched = [proc(15, 10, '/usr/local/bin/nodemon app.js'), proc(20, 15, 'node app.js')];

  it('offers to stop a watcher left with nothing to do', async () => {
    const { actions } = setup(watched);
    expect(await actions.stop(row())).toEqual({
      status: 'stopped',
      leftover: { pid: 15, startedAt: START, name: 'nodemon' },
    });
  });

  it.each([
    ['it has other children', [...watched, proc(21, 15, 'node other.js')], {}],
    ['it respawned the server', watched, { respawn: true }],
    ['it is a shell', base, {}],
    ['it is an app', [proc(15, 1, '/A/Ghostty.app/Contents/MacOS/ghostty'), watched[1]!], {}],
  ])('stays quiet about the parent when %s', async (_label, processes, options) => {
    const { actions } = setup(processes, options);
    expect(await actions.stop(row())).toEqual({ status: 'stopped' });
  });
});

describe('containers and launch agents', () => {
  const docker = { containerId: 'abc', container: 'db', image: 'postgres' };

  it('stops and starts containers through Docker', async () => {
    const { actions, calls, kill } = setup(base);
    await actions.stop(row({ docker }));
    expect(await actions.startService({ containerId: 'abc' } as RecentEntry)).toBe(true);
    expect(calls).toEqual([
      ['/usr/local/bin/docker', 'stop', 'abc'],
      ['/usr/local/bin/docker', 'start', 'abc'],
    ]);
    expect(kill).not.toHaveBeenCalled();
  });

  it('unloads a launch agent and can load it again', async () => {
    const machine: Machine = { processes: base, sockets: [] };
    const { run, calls } = fakeRunner(machine);
    const kill = vi.fn();
    const actions = createActions({
      run: async (file, args) =>
        args[0] === 'print'
          ? { code: 0, stderr: '', stdout: '\tpath = /Users/a/x.plist\n' }
          : run(file, args),
      files: fakeFiles({}),
      home: '/Users/a',
      uid: 501,
      selfPid: 90,
      kill,
      sleep: async () => {},
    });
    expect(await actions.stop(row({ launchdLabel: 'homebrew.mxcl.redis' }))).toEqual({
      status: 'stopped',
      plist: '/Users/a/x.plist',
    });
    await actions.startService({ plist: '/Users/a/x.plist' } as RecentEntry);
    expect(calls).toEqual([
      ['/bin/launchctl', 'bootout', 'gui/501/homebrew.mxcl.redis'],
      ['/bin/launchctl', 'bootstrap', 'gui/501', '/Users/a/x.plist'],
    ]);
    expect(kill).not.toHaveBeenCalled();
  });

  it('signals when launchd has no plist, and never unloads Apple jobs', async () => {
    for (const launchdLabel of ['x.y', 'com.apple.thing']) {
      const { actions, kill } = setup(base);
      await actions.stop(row({ launchdLabel }));
      expect(kill).toHaveBeenCalled();
    }
  });

  it('leaves other entries to the terminal', async () => {
    expect(await setup(base).actions.startService({} as RecentEntry)).toBe(false);
  });

  it('surfaces Docker errors', async () => {
    const make = (tree: Record<string, string>, stderr: string) =>
      createActions({
        run: async () => ({ code: 2, stdout: '', stderr }),
        files: fakeFiles(tree),
        home: '/Users/a',
        uid: 501,
        selfPid: 90,
        kill: () => {},
        sleep: async () => {},
      });
    await expect(make({}, '').docker('stop', 'a')).rejects.toThrow('not found');
    const installed = { '/usr/local/bin/docker': '' };
    await expect(make(installed, 'no such container').docker('stop', 'a')).rejects.toThrow(
      'no such container',
    );
    await expect(make(installed, '').docker('stop', 'a')).rejects.toThrow('exited with 2');
  });
});
