import { setTimeout as sleep } from 'node:timers/promises';
import { createActions } from './actions';
import { createRunner } from './exec';
import { realFiles } from './files';
import type { LauncherMemory } from './launcher';
import { createScanner } from './scanner';

/** The core wired to the real machine, shared by the app and the CLI. */
export function createEngine(options: {
  home: string;
  uid: number;
  selfPid: number;
  memory: LauncherMemory;
}) {
  const run = createRunner();
  // Stopping a container waits for it, which takes longer than any query.
  const slowRun = createRunner(60_000);
  const deps = { ...options, files: realFiles };
  return {
    run,
    files: realFiles,
    scan: createScanner({ ...deps, run }),
    actions: createActions({
      ...deps,
      run: (file, args) =>
        (file.endsWith('docker') || file.endsWith('podman') ? slowRun : run)(file, args),
      kill: (pid, signal) => process.kill(pid, signal),
      sleep: (ms) => sleep(ms),
    }),
  };
}
