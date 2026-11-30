import type { Framework, ProcessInfo } from '../shared/types';
import { knownApp } from './apps';
import { isLinuxSystem } from './protect';
import type { Os } from './system';

const MACOS = /^\/(System|usr\/libexec|usr\/sbin|Library\/Apple|Library\/PrivilegedHelperTools)\//;

/**
 * Listeners most people do not think of as "my servers": system services,
 * desktop apps and coding agents' own control ports. Databases always show.
 */
export function isNoise(
  info: ProcessInfo,
  framework: Framework | undefined,
  os: Os = 'darwin',
): boolean {
  if (framework?.category === 'database') return false;
  if (os === 'darwin' ? MACOS.test(info.exe) : isLinuxSystem(info)) return true;
  if (os === 'linux' && info.exe.startsWith('/usr/libexec/')) return true;
  const app = knownApp(info);
  return app !== undefined && app.kind !== 'docker';
}
