import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A throwaway project folder (with a space in its path) holding a tiny server. */
export function makeProject(name = 'fixture-app') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'jaffport-it-')));
  // A space and a non-ASCII letter, both of which have broken path handling before.
  const root = join(base, 'My Café Project');
  mkdirSync(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name }));
  writeFileSync(
    join(root, 'server.js'),
    `const [host = '127.0.0.1', mode] = process.argv.slice(2);
if (mode === 'stubborn') process.on('SIGTERM', () => {});
const server = require('net').createServer().listen(0, host, () => {
  console.log(JSON.stringify({ port: server.address().port, pid: process.pid }));
});
setTimeout(() => process.exit(), 60000);
`,
  );
  // Starts the server as a child and lingers after it dies, like a file watcher.
  writeFileSync(
    join(root, 'nodemon.js'),
    `require('child_process').spawn(process.execPath, ['server.js'], { stdio: 'inherit' });
setTimeout(() => process.exit(), 60000);
`,
  );
  // Starts the server detached and exits, leaving an orphan.
  writeFileSync(
    join(root, 'orphan.js'),
    `const child = require('child_process').spawn(process.execPath, ['server.js'], {
  detached: true, stdio: ['ignore', 'pipe', 'ignore'],
});
child.stdout.once('data', (data) => { process.stdout.write(data); process.exit(); });
`,
  );
  return { root, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

const started: ChildProcess[] = [];
const extraPids: number[] = [];

export interface Server {
  port: number;
  pid: number;
  child: ChildProcess;
}

/** Runs a fixture script and resolves once it reports the port it listens on. */
export function launch(
  root: string,
  args: string[],
  options: { command?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<Server> {
  const child = spawn(options.command ?? process.execPath, args, {
    cwd: root,
    env: options.env ?? process.env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  started.push(child);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', (data: Buffer) => {
      const info = JSON.parse(data.toString().trim().split('\n').at(-1) ?? '') as {
        port: number;
        pid: number;
      };
      extraPids.push(info.pid);
      resolve({ ...info, child });
    });
  });
}

/** Kills only processes these tests started. */
export function killAll(): void {
  for (const child of started.splice(0)) child.kill('SIGKILL');
  for (const pid of extraPids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}
