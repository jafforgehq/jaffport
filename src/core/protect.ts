import type { ProcessInfo } from '../shared/types';
import { knownApp } from './apps';
import { basename } from './command';
import type { Os } from './system';

const MACOS = /^\/(System|usr\/libexec|usr\/sbin|sbin|Library\/Apple)\//;

/**
 * Linux processes the session or system depends on. Matched by name, because user
 * servers such as nginx live in the same folders as system programs.
 */
const LINUX_SESSION =
  /^(systemd(-[a-z-]+)?|init|dbus-daemon|dbus-broker(-launch)?|NetworkManager|gnome-shell|gnome-session[a-z-]*|plasmashell|kwin_(x11|wayland)|ksmserver|xfce4-session|Xorg|Xwayland|sway|pipewire(-pulse)?|wireplumber|pulseaudio|ssh-agent|gpg-agent|gnome-keyring-daemon|gvfsd[a-z0-9-]*|ibus-[a-z0-9-]+|fcitx5?|xdg-[a-z-]+)$/;

export function isLinuxSystem(info: ProcessInfo): boolean {
  return LINUX_SESSION.test(basename(info.exe));
}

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
export function protection(info: ProcessInfo, os: Os = 'darwin'): string | undefined {
  if (os === 'darwin') {
    if (info.pid <= 1 || MACOS.test(info.exe)) return 'This is part of macOS.';
  } else if (info.pid <= 1 || isLinuxSystem(info)) {
    return 'Your system or desktop session depends on it.';
  }
  if (knownApp(info)?.kind === 'docker' || isContainerForwarder(info)) {
    return 'This runs your containers. Stopping it would stop all of them.';
  }
  return undefined;
}
