import { setTimeout as sleep } from 'node:timers/promises';
import { createActions } from './actions';
import { createRunner, type Runner } from './exec';
import { realFiles } from './files';
import type { LauncherMemory } from './launcher';
import { linuxSystem } from './linux';
import { BIN, macSystem } from './mac';
import { cleanEnvironment, launchDetached } from './launch';
import { realProcFs } from './procfs';
import { createScanner } from './scanner';
import type { Os } from './system';

/** The core wired to the real machine, shared by the app and the CLI. */
export function createEngine(options: {
  home: string;
  uid: number;
  selfPid: number;
  memory: LauncherMemory;
  os?: Os;
}) {
  const os = options.os ?? (process.platform === 'linux' ? 'linux' : 'darwin');
  // Tools run on Linux must not load libraries from inside an AppImage.
  const toolEnvironment =
    os === 'linux' ? { ...cleanEnvironment(process.env), LC_ALL: 'C.UTF-8' } : undefined;
  const query = createRunner(5000, toolEnvironment);
  // Stopping a container or service waits for it: systemd allows 90 seconds by default.
  const slowRun = createRunner(100_000, toolEnvironment);
  // Launched apps inherit the environment, so `open` must get an unmodified one.
  const open = createRunner(15_000, process.env);
  const run: Runner = (file, args) => (file === BIN.open ? open : query)(file, args);
  const system =
    os === 'linux'
      ? linuxSystem({
          run,
          slowRun,
          launch: launchDetached(process.env),
          proc: realProcFs,
          uid: options.uid,
          shell: process.env.SHELL,
        })
      : macSystem({ run, uid: options.uid });
  const deps = { ...options, files: realFiles, system };
  return {
    system,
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
