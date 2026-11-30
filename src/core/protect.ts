import type { ProcessInfo } from '../shared/types';
import { knownApp } from './apps';
import { basename } from './command';

const MACOS = /^\/(System|usr\/libexec|usr\/sbin|sbin|Library\/Apple)\//;

/** Port forwarders of container runtimes that run under generic program names. */
export function isContainerForwarder(info: ProcessInfo): boolean {
  return (
    /^(ssh|qemu-system-\w+|rootlessport)$/.test(basename(info.exe)) &&
    /colima|lima|podman|rancher/i.test(info.command)
  );
}

/**
 * Why a process must never be signalled, or undefined when it may be. This holds
 * even when the user asks to force it.
 */
export function protection(info: ProcessInfo): string | undefined {
  if (info.pid <= 1 || MACOS.test(info.exe)) return 'This is part of macOS.';
  if (knownApp(info)?.kind === 'docker' || isContainerForwarder(info)) {
    return 'This runs your containers. Stopping it would stop all of them.';
  }
  return undefined;
}
