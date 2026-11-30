import { homedir } from 'node:os';
import { version } from '../../package.json';
import { createEngine } from '../core/engine';
import { runCli } from './run';

const home = homedir();
const engine = createEngine({
  home,
  uid: process.getuid?.() ?? -1,
  selfPid: process.pid,
  memory: new Map(),
});

void runCli(process.argv.slice(2), {
  scan: engine.scan,
  stop: engine.actions.stop,
  startCommand: engine.system.serviceStartCommand,
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  version,
  home,
}).then((code) => {
  process.exitCode = code;
});
