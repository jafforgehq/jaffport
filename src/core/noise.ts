import type { Framework, ProcessInfo } from '../shared/types';
import { knownApp } from './apps';

const SYSTEM = /^\/(System|usr\/libexec|usr\/sbin|Library\/Apple|Library\/PrivilegedHelperTools)\//;

/**
 * Listeners most people do not think of as "my servers": macOS services,
 * desktop apps and coding agents' own control ports. Databases always show.
 */
export function isNoise(info: ProcessInfo, framework: Framework | undefined): boolean {
  if (framework?.category === 'database') return false;
  if (SYSTEM.test(info.exe)) return true;
  const app = knownApp(info);
  return app !== undefined && app.kind !== 'docker';
}
