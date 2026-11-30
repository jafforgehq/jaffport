import { execFile, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createEngine } from '../../src/core/engine';
import type { ServerRow } from '../../src/shared/types';
import { killAll, launch, makeProject } from './helpers';

const project = makeProject();
// selfPid 0: the servers below are children of this process and must be listed.
const engine = createEngine({
  home: homedir(),
  uid: process.getuid!(),
  selfPid: 0,
  memory: new Map(),
});

afterEach(killAll);
afterAll(project.cleanup);

async function rowFor(port: number): Promise<ServerRow> {
  const { servers } = await engine.scan();
  const row = servers.find((s) => s.ports.some((p) => p.port === port));
  if (!row) throw new Error(`no row for port ${port}`);
  return row;
}

const isListed = async (port: number) =>
  (await engine.scan()).servers.some((s) => s.ports.some((p) => p.port === port));

describe('on this machine', () => {
  it('discovers a server with its project, runtime and command', async () => {
    const server = await launch(project.root, ['server.js']);
    expect(await rowFor(server.port)).toMatchObject({
      name: 'fixture-app',
      pid: server.pid,
      exposure: 'local',
      cwd: project.root,
      project: { root: project.root },
      framework: { name: 'Node.js' },
      canStop: true,
      noise: false,
    });
  });

  it('marks a server other devices can reach', async () => {
    const server = await launch(project.root, ['server.js', '0.0.0.0']);
    expect((await rowFor(server.port)).exposure).toBe('network');
  });

  it('stops a server gracefully', async () => {
    const server = await launch(project.root, ['server.js']);
    expect(await engine.actions.stop(await rowFor(server.port))).toEqual({ status: 'stopped' });
    expect(await isListed(server.port)).toBe(false);
  });

  it('force stops only when asked', async () => {
    const server = await launch(project.root, ['server.js', '127.0.0.1', 'stubborn']);
    const row = await rowFor(server.port);
    expect(await engine.actions.stop(row)).toEqual({ status: 'still-running' });
    expect(await engine.actions.stop(row, { force: true })).toEqual({ status: 'stopped' });
  });

  it('offers to stop an idle watcher', async () => {
    const server = await launch(project.root, ['nodemon.js']);
    const outcome = await engine.actions.stop(await rowFor(server.port));
    expect(outcome).toMatchObject({ status: 'stopped', leftover: { pid: server.child.pid } });
    if (outcome.status !== 'stopped' || !outcome.leftover) return;
    expect(await engine.actions.stopLeftover(outcome.leftover)).toEqual({ status: 'stopped' });
  });

  it('guesses who started an orphan from its environment', async () => {
    const server = await launch(project.root, ['orphan.js'], {
      env: { ...process.env, CLAUDECODE: '1' },
    });
    await new Promise((done) => server.child.once('exit', done));
    expect((await rowFor(server.port)).launcher).toMatchObject({
      name: 'Claude Code',
      guessed: true,
    });
  });

  it('can replay the command it recorded, from a folder with spaces and accents', async () => {
    const first = await launch(project.root, ['server.js']);
    const row = await rowFor(first.port);
    await engine.actions.stop(row);
    const script = join(project.root, `again.${engine.system.scriptExtension}`);
    writeFileSync(script, engine.system.restartScript(row.cwd!, row.argv!));
    // Without the user's shell setup, which the app itself relies on.
    const [shell, flags] =
      engine.system.os === 'darwin'
        ? ['/bin/zsh', ['-f']]
        : ['/bin/bash', ['--noprofile', '--norc']];
    const again = await launch(project.root, [...flags, script], { command: shell });
    expect((await rowFor(again.port)).cwd).toBe(project.root);
  });

  it('works from the command line', async () => {
    const server = await launch(project.root, ['server.js']);
    const cli = resolve('dist/cli.js');
    const run = promisify(execFile);
    const listed = JSON.parse(
      (await run(process.execPath, [cli, 'list', '--json'])).stdout,
    ) as ServerRow[];
    expect(listed.find((s) => s.pid === server.pid)?.name).toBe('fixture-app');
    expect((await run(process.execPath, [cli, 'stop', String(server.port)])).stdout).toBe(
      'Stopped.\n',
    );
    expect(spawnSync(process.execPath, [cli, 'stop', String(server.port)]).status).toBe(1);
  });
});
