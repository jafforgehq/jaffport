import { describe, expect, it, vi } from 'vitest';
import { formatTable, printable, runCli, USAGE, type CliDeps } from '../../src/cli/run';
import type { StopOutcome } from '../../src/core/actions';
import { createEngine } from '../../src/core/engine';
import type { ServerRow } from '../../src/shared/types';

const row = (port: number, extra: Partial<ServerRow> = {}): ServerRow => ({
  id: `p:${port}`,
  kind: 'process',
  name: 'shop',
  pid: 42,
  ports: [{ port, addresses: ['127.0.0.1'] }],
  exposure: 'local',
  launcher: { kind: 'terminal', name: 'Ghostty', guessed: false, chain: [] },
  cwd: '/h/shop',
  noise: false,
  canStop: true,
  ...extra,
});

async function cli(
  args: string[],
  servers: ServerRow[] = [row(3000)],
  outcome: StopOutcome = { status: 'stopped' },
  overrides: Partial<CliDeps> = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const stop = vi.fn(async () => outcome);
  const code = await runCli(args, {
    scan: async () => ({ servers, warnings: [] }),
    stop,
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    version: '1.2.3',
    home: '/h',
    startCommand: (handle) => `start ${handle}`,
    ...overrides,
  });
  return { code, out: out.join('\n'), err: err.join('\n'), stop };
}

describe('list', () => {
  it('prints an aligned table and hides noise', async () => {
    const result = await cli(
      ['list'],
      [row(3000), row(5000, { noise: true, name: 'ControlCenter' })],
    );
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      'PORT  NAME  FRAMEWORK  STARTED BY  PID  FOLDER\n3000  shop  -          Ghostty     42   ~/shop',
    );
  });

  it('shows everything with --all and prints JSON', async () => {
    const servers = [row(5000, { noise: true })];
    expect((await cli(['list', '--all'], servers)).out).toContain('5000');
    expect(JSON.parse((await cli(['list', '--json', '--all'], servers)).out)).toEqual(servers);
    expect((await cli(['list'], servers)).out).toBe('No servers are running.');
  });

  it('marks exposure, guesses, containers and missing folders', () => {
    const { pid: _pid, cwd: _cwd, ...bare } = row(80);
    const text = formatTable(
      [
        {
          ...bare,
          docker: { containerId: 'c', container: 'web', image: 'nginx' },
          exposure: 'network',
          framework: { name: 'nginx', category: 'tool' },
          launcher: { kind: 'agent', name: 'Codex', guessed: true, chain: [] },
        },
        row(81, {
          cwd: '/srv',
          launcher: { kind: 'unknown', name: 'Unknown', guessed: true, chain: [] },
        }),
      ],
      '/h',
    );
    expect(text).toMatch(/80\*\s+shop\s+nginx\s+probably Codex\s+docker\s+-/);
    expect(text).toMatch(/81\s+shop\s+-\s+Unknown\s+42\s+\/srv/);
  });

  it('neutralises terminal escape sequences', () => {
    expect(printable('a\u001b[2Jb\nc‮')).toBe('a [2Jb c ');
    expect(formatTable([row(1, { name: '\u001b]0;pwn\u0007' })], '/h')).not.toContain('\u001b');
  });

  it('passes warnings and scan errors to stderr', async () => {
    const warned = await cli(['list'], [], undefined, {
      scan: async () => ({ servers: [], warnings: ['careful'] }),
    });
    expect(warned.err).toBe('careful');
    const failed = await cli(['list'], [], undefined, {
      scan: async () => {
        throw new Error('lsof failed');
      },
    });
    expect(failed).toMatchObject({ code: 1, err: 'lsof failed' });
  });
});

describe('stop', () => {
  it('stops the server on the port', async () => {
    const result = await cli(['stop', '3000']);
    expect(result).toMatchObject({ code: 0, out: 'Stopped.' });
    expect(result.stop).toHaveBeenCalledWith(row(3000), { force: false });
  });

  it.each<[StopOutcome, number, string]>([
    [{ status: 'gone' }, 0, 'already exited'],
    [{ status: 'still-running' }, 1, '--force'],
    [{ status: 'refused', reason: 'another user' }, 1, 'another user'],
    [
      {
        status: 'stopped',
        leftover: { pid: 7, startedAt: '', exe: '', command: '', name: 'nodemon' },
      },
      0,
      'nodemon (pid 7)',
    ],
  ])('reports %o', async (outcome, code, message) => {
    const result = await cli(['stop', '3000'], undefined, outcome);
    expect(result.code).toBe(code);
    expect(result.out + result.err).toContain(message);
  });

  it('needs --yes for app processes', async () => {
    const servers = [row(5000, { noise: true })];
    const refused = await cli(['stop', '5000'], servers);
    expect(refused.code).toBe(1);
    expect(refused.stop).not.toHaveBeenCalled();
    expect((await cli(['stop', '5000', '--yes'], servers)).code).toBe(0);
  });

  it('will not guess between servers sharing a port', async () => {
    const result = await cli(['stop', '3000'], [row(3000), row(3000, { id: 'b' })]);
    expect(result.code).toBe(1);
    expect(result.stop).not.toHaveBeenCalled();
  });

  it('says when nothing is listening', async () => {
    const result = await cli(['stop', '9']);
    expect(result.code).toBe(1);
    expect(result.err).toContain('9');
  });
});

describe('usage', () => {
  it.each([
    [[]],
    [['nope']],
    [['list', 'extra']],
    [['list', '--force']],
    [['stop']],
    [['stop', 'abc']],
    [['stop', '0']],
    [['stop', '1e3']],
    [['stop', '3000', '3001']],
    [['stop', '3000', '--froce']],
  ])('rejects %j', async (args) => {
    const result = await cli(args);
    expect(result).toMatchObject({ code: 2, err: USAGE });
    expect(result.stop).not.toHaveBeenCalled();
  });

  it('prints help and the version', async () => {
    expect(await cli(['--help'])).toMatchObject({ code: 0, out: USAGE });
    expect(await cli(['-h'])).toMatchObject({ code: 0 });
    expect(await cli(['--version'])).toMatchObject({ code: 0, out: '1.2.3' });
    expect(await cli(['-v'])).toMatchObject({ out: '1.2.3' });
  });
});

describe('engine', () => {
  it('wires the real system without touching anything', async () => {
    const engine = createEngine({ home: '/h', uid: -1, selfPid: 0, memory: new Map() });
    expect(engine.system.os).toBe(process.platform === 'linux' ? 'linux' : 'darwin');
    expect(
      createEngine({ home: '/h', uid: -1, selfPid: 0, memory: new Map(), os: 'linux' }).system.os,
    ).toBe('linux');
    await expect(engine.actions.docker('stop', 'x')).rejects.toThrow();
  });
});
