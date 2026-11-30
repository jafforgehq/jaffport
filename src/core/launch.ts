import { spawn } from 'node:child_process';
import type { Launch } from './linux';

/**
 * The environment without what an AppImage adds for itself. Programs started from
 * Jaffport would otherwise load libraries from inside the Jaffport package.
 */
export function cleanEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const root = environment.APPDIR;
  if (!root) return environment;
  const result: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(environment)) {
    if (value === undefined || /^(APPDIR|APPIMAGE|ARGV0|OWD|CHROME_DESKTOP)$/.test(key)) continue;
    if (!value.includes(root)) result[key] = value;
    else {
      const kept = value.split(':').filter((part) => part && !part.startsWith(root));
      if (kept.length > 0) result[key] = kept.join(':');
    }
  }
  return result;
}

/** Starts programs that outlive Jaffport. */
export function launchDetached(environment: NodeJS.ProcessEnv): Launch {
  const env = cleanEnvironment(environment);
  return (file, args, cwd) =>
    new Promise((resolve, reject) => {
      const child = spawn(file, [...args], { cwd, env, detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
}
