import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  commandWithFolder,
  isShellWrapper,
  runnerName,
  shellCommand,
  shellQuote,
  splitCommand,
} from '../../src/core/command';
import { typedProcess } from '../../src/core/launcher';
import { proc, table } from './fakes';

describe('shellQuote', () => {
  it('leaves plain words alone', () => {
    expect(shellCommand(['npm', 'run', 'dev', '--port=3000'])).toBe('npm run dev --port=3000');
  });

  it.each([
    'a b',
    "it's",
    '$(touch /tmp/x)',
    '`id`',
    'a;b',
    'a&&b',
    '*',
    '~root',
    '=ls',
    '',
    'x\ny',
  ])('passes %j through the shell unchanged', (value) => {
    // The shell each system's restart script uses, without the user's setup.
    const [shell, flags] =
      process.platform === 'darwin'
        ? (['/bin/zsh', ['-f']] as const)
        : (['/bin/bash', ['--noprofile', '--norc']] as const);
    const out = execFileSync(shell, [...flags, '-c', `printf %s ${shellQuote(value)}`]);
    expect(out.toString()).toBe(value);
  });

  it('builds a paste-ready command with the folder', () => {
    expect(commandWithFolder('/Users/a/My App', ['npm', 'start'])).toBe(
      "cd '/Users/a/My App' && npm start",
    );
  });
});

describe('splitCommand', () => {
  const none = () => false;

  it('splits on whitespace', () => {
    expect(splitCommand('npm run dev', 'node', none)).toEqual(['npm', 'run', 'dev']);
  });

  it('keeps an executable path containing spaces whole', () => {
    expect(splitCommand('/A/My Tools/node server.js', '/A/My Tools/node', none)).toEqual([
      '/A/My Tools/node',
      'server.js',
    ]);
    expect(splitCommand('/A B/x', '/A B/x', none)).toEqual(['/A B/x']);
  });

  it('re-joins argument paths that exist on disk', () => {
    const exists = (p: string) => p === '/Users/a/My App/server.js';
    expect(splitCommand('node /Users/a/My App/server.js -v', 'node', exists)).toEqual([
      'node',
      '/Users/a/My App/server.js',
      '-v',
    ]);
    expect(splitCommand('node /gone away', 'node', exists)).toEqual(['node', '/gone', 'away']);
  });

  it.each([
    'postgres: checkpointer',
    'nginx: master process /usr/sbin/nginx',
    'next-server (v15.0.0)',
    'puma 6.4 (tcp://0.0.0.0:3000) [shop]',
    '   ',
  ])('refuses to replay the process title %j', (title) => {
    expect(splitCommand(title, 'node', none)).toBeUndefined();
  });
});

describe('runners', () => {
  it('recognises runners invoked directly or through a runtime', () => {
    expect(runnerName(proc(1, 0, 'npm run dev'))).toBe('npm');
    expect(runnerName(proc(1, 0, '/opt/bin/node /x/node_modules/.bin/nodemon app.js'))).toBe(
      'nodemon',
    );
    expect(runnerName(proc(1, 0, 'node /x/npm-cli.js start'))).toBe('npm');
    expect(runnerName(proc(1, 0, 'node server.js'))).toBeUndefined();
  });

  it('tells wrappers from prompts', () => {
    expect(isShellWrapper(proc(1, 0, 'sh -c vite'))).toBe(true);
    expect(isShellWrapper(proc(1, 0, '/bin/zsh -il'))).toBe(false);
    expect(isShellWrapper(proc(1, 0, '-zsh'))).toBe(false);
  });
});

describe('typedProcess', () => {
  it('climbs through shell wrappers to the command that was typed', () => {
    const t = table(
      proc(10, 1, '-zsh'),
      proc(20, 10, 'npm run dev'),
      proc(30, 20, 'sh -c vite'),
      proc(40, 30, 'node /p/node_modules/.bin/vite'),
    );
    expect(typedProcess(40, t)?.pid).toBe(20);
  });

  it('returns the server itself when no runner is above it', () => {
    const t = table(proc(10, 1, '-zsh'), proc(20, 10, 'node server.js'));
    expect(typedProcess(20, t)?.pid).toBe(20);
    expect(typedProcess(99, t)).toBeUndefined();
  });

  it('survives a parent cycle and a missing parent', () => {
    expect(typedProcess(2, table(proc(2, 3, 'npm a'), proc(3, 2, 'npm b')))).toBeDefined();
    expect(typedProcess(2, table(proc(2, 7, 'node x')))?.pid).toBe(2);
  });
});
