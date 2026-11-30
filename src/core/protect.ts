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
  /^(systemd(-[a-z-]+)?|init|dbus-daemon|dbus-broker(-launch)?|NetworkManager|gnome-shell|gnome-session[a-z-]*|gnome-remote-desktop-daemon|plasmashell|kwin_(x11|wayland)|ksmserver|xfce4-session|Xorg|Xwayland|Xvnc|Xtigervnc|Xtightvnc|Xephyr|x11vnc|wayvnc|krfb|sway|pipewire(-pulse)?|wireplumber|pulseaudio|ssh-agent|gpg-agent|gnome-keyring-daemon|gvfsd[a-z0-9-]*|ibus-[a-z0-9-]+|fcitx5?|xdg-[a-z-]+)$/;

export function isLinuxSystem(info: ProcessInfo): boolean {
  // `libexec` holds helpers of the system and desktop, terminal servers included.
  return info.exe.startsWith('/usr/libexec/') || LINUX_SESSION.test(basename(info.exe));
}

/**
 * Container engine parts and port forwarders on Linux. Rootless Podman's `pasta` is a
 * link to `passt`, so either name can appear.
 */
const LINUX_ENGINES =
  /^(containerd(-shim[a-z0-9-]*)?|docker-proxy|rootlesskit|rootlessport|slirp4netns|(pasta|passt)(\.avx2)?|conmon)$/;

/** Port forwarders of container runtimes that run under generic program names. */
export function isContainerForwarder(info: ProcessInfo, os: Os = 'darwin'): boolean {
  if (os === 'linux' && LINUX_ENGINES.test(basename(info.exe))) return true;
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
  if (knownApp(info)?.kind === 'docker' || isContainerForwarder(info, os)) {
    return 'This runs your containers. Stopping it would stop all of them.';
  }
  return undefined;
}
