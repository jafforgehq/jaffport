import type { Listener, PortBinding, ProcessInfo, ProcessTable, ServerRow } from '../shared/types';
import { knownApp } from './apps';
import { basename, splitCommand } from './command';
import type { Runner } from './exec';
import type { Files } from './files';
import { detectFramework } from './frameworks';
import {
  detectLauncher,
  needsEnvironment,
  processKey,
  typedProcess,
  type LauncherMemory,
} from './launcher';
import { isNoise } from './noise';
import { parseDockerPs, type Container } from './parsers/docker';
import type { EnvHints } from './parsers/env';
import { findProject } from './project';
import { isContainerForwarder, protection } from './protect';
import { macSystem } from './mac';
import { findDocker, type Os, type System, type UnownedListener } from './system';

export interface ScannerDeps {
  run: Runner;
  files: Files;
  home: string;
  uid: number;
  /** Jaffport's own pid: it and its helpers are left out. */
  selfPid: number;
  memory: LauncherMemory;
  /** Defaults to macOS. */
  system?: System;
}

export interface ScanResult {
  servers: ServerRow[];
  warnings: string[];
}

export function isExposed(address: string): boolean {
  return !(address.startsWith('127.') || address === '::1' || address === 'localhost');
}

function isAncestor(ancestor: number, pid: number, table: ProcessTable): boolean {
  const seen = new Set<number>();
  for (let p = table.get(pid)?.ppid; p && p > 1 && !seen.has(p); p = table.get(p)?.ppid) {
    if (p === ancestor) return true;
    seen.add(p);
  }
  return false;
}

/**
 * Groups sockets by owning process. When a parent and its workers share a port
 * (uvicorn --reload, nginx), the parent owns it, so stopping reaches the parent.
 */
export function portsByOwner(
  listeners: readonly Listener[],
  table: ProcessTable,
): Map<number, PortBinding[]> {
  const holders = new Map<number, Set<number>>();
  for (const { port, pid } of listeners) {
    if (!table.has(pid)) continue;
    holders.set(port, (holders.get(port) ?? new Set()).add(pid));
  }
  const owners = new Map<number, Map<number, Set<string>>>();
  for (const { port, pid, address } of listeners) {
    const sharing = holders.get(port);
    if (!sharing?.has(pid)) continue;
    const owner = [...sharing].find(
      (other) =>
        isAncestor(other, pid, table) &&
        ![...sharing].some((higher) => isAncestor(higher, other, table)),
    );
    const key = owner ?? pid;
    const ports = owners.get(key) ?? new Map<number, Set<string>>();
    ports.set(port, (ports.get(port) ?? new Set()).add(address));
    owners.set(key, ports);
  }
  return new Map(
    [...owners].map(([pid, ports]) => [
      pid,
      [...ports]
        .sort(([a], [b]) => a - b)
        .map(([port, addresses]) => ({ port, addresses: [...addresses].sort() })),
    ]),
  );
}

/** Programs through which container runtimes publish ports on the host. */
function isDockerProxy(info: ProcessInfo, os: Os): boolean {
  return knownApp(info)?.kind === 'docker' || isContainerForwarder(info, os);
}

function exposureOf(ports: readonly PortBinding[]): ServerRow['exposure'] {
  return ports.some((p) => p.addresses.some(isExposed)) ? 'network' : 'local';
}

/** Official image names whose server program is called something else. */
const IMAGE_PROGRAMS: Record<string, string> = {
  postgis: 'postgres',
  redis: 'redis-server',
  valkey: 'valkey-server',
  mongo: 'mongod',
  mysql: 'mysqld',
  mariadb: 'mariadbd',
  rabbitmq: 'rabbitmq-server',
};

const firstPort = (row: ServerRow) => row.ports[0]?.port ?? 0;

export function createScanner(deps: ScannerDeps) {
  const { run, files, home, uid, selfPid, memory } = deps;
  const system = deps.system ?? macSystem({ run, uid });
  const cwds = new Map<string, string | undefined>();
  const environments = new Map<string, EnvHints | undefined>();

  /** Reused when Docker is too slow to answer, so containers do not seem to vanish. */
  let lastContainers: Container[] = [];

  async function containers(warnings: string[]): Promise<Container[]> {
    const docker = findDocker(home, (path) => files.exists(path));
    if (!docker) return [];
    try {
      const result = await run(docker, ['ps', '--no-trunc', '--format', '{{json .}}']);
      if (result.code === 0) return (lastContainers = parseDockerPs(result.stdout));
      // A stopped engine, or one this user may not use, is not a problem to report.
      const unavailable =
        /cannot connect|is the docker daemon running|no such file|permission denied while/i;
      if (unavailable.test(result.stderr)) {
        return (lastContainers = []);
      }
      warnings.push('Docker containers could not be listed.');
    } catch {
      warnings.push('Docker did not answer in time.');
    }
    return lastContainers;
  }

  /** Asks the system only about processes not seen before. */
  async function cached<T>(
    cache: Map<string, T | undefined>,
    processes: readonly ProcessInfo[],
    read: (pids: number[]) => Promise<Map<number, T>>,
  ): Promise<void> {
    const missing = processes.filter((p) => !cache.has(processKey(p)));
    if (missing.length === 0) return;
    const found = await read(missing.map((p) => p.pid));
    for (const p of missing) cache.set(processKey(p), found.get(p.pid));
  }

  /** Forget processes that have exited so the caches cannot grow without bound. */
  function prune(table: ProcessTable): void {
    const alive = new Set([...table.values()].map(processKey));
    for (const cache of [cwds, environments, memory]) {
      for (const key of cache.keys()) if (!alive.has(key)) cache.delete(key);
    }
  }

  function processRow(
    info: ProcessInfo,
    ports: PortBinding[],
    table: ProcessTable,
    launchdLabel: string | undefined,
  ): ServerRow {
    const typed = typedProcess(info.pid, table) ?? info;
    const cwd = cwds.get(processKey(info));
    const typedCwd = cwds.get(processKey(typed)) ?? cwd;
    const argumentsOf = (p: ProcessInfo) =>
      p.argv ?? splitCommand(p.command, p.exe, (path) => files.exists(path));
    const argv = argumentsOf(typed);
    const detected = findProject({ cwd, argv: argumentsOf(info) ?? [], home }, files);
    const framework = detectFramework({
      commands: [info.command, typed.command],
      exe: info.exe,
      dependencies: detected?.dependencies ?? [],
      hasFile: (name) => !!detected && files.exists(`${detected.project.root}/${name}`),
    });
    const env = environments.get(processKey(info));
    const launcher = detectLauncher(info.pid, table, {
      memory,
      ...(launchdLabel ? { launchdLabel } : {}),
      ...(env ? { env } : {}),
    });
    const locked =
      info.uid !== uid
        ? 'It belongs to another user.'
        : launchdLabel?.startsWith('com.apple.')
          ? 'This is part of macOS.'
          : protection(info, system.os);
    const canStop = locked === undefined;
    const noise = isNoise(info, framework, system.os);
    const app = knownApp(info);
    return {
      id: `p:${processKey(info)}`,
      kind: 'process',
      // An app's own listener is named after the app, not the folder it happens to run in.
      name:
        (noise ? app?.name : undefined) ??
        detected?.project.name ??
        framework?.name ??
        app?.name ??
        basename(info.exe),
      pid: info.pid,
      startedAt: info.startedAt,
      ports,
      exposure: exposureOf(ports),
      ...(detected ? { project: detected.project } : {}),
      ...(framework ? { framework } : {}),
      launcher: launchdLabel?.startsWith('com.apple.') ? { ...launcher, name: 'macOS' } : launcher,
      ...(typedCwd ? { cwd: typedCwd } : {}),
      command: typed.command,
      ...(argv ? { argv } : {}),
      exe: info.exe,
      processCommand: info.command,
      ...(locked ? { locked } : {}),
      ...(launchdLabel ? { launchdLabel } : {}),
      noise,
      canStop,
    };
  }

  function containerRow(container: Container): ServerRow {
    const { ports, ...docker } = container;
    const [image = ''] = basename(docker.image).split(':');
    const framework = detectFramework({
      commands: [IMAGE_PROGRAMS[image] ?? image],
      exe: '',
      dependencies: [],
      hasFile: () => false,
    });
    return {
      id: `d:${docker.containerId}`,
      kind: 'docker',
      name: docker.container,
      ports,
      exposure: exposureOf(ports),
      ...(framework ? { framework } : {}),
      launcher: {
        kind: 'docker',
        name: docker.composeProject ? `Compose: ${docker.composeProject}` : 'Docker',
        guessed: false,
        chain: [],
      },
      docker,
      noise: false,
      canStop: true,
    };
  }

  /** A port whose process this user cannot see. It can be shown but never stopped. */
  function unownedRows(
    sockets: readonly UnownedListener[],
    taken: ReadonlySet<number>,
  ): ServerRow[] {
    const byPort = new Map<number, [UnownedListener, ...UnownedListener[]]>();
    for (const socket of sockets) {
      if (taken.has(socket.port)) continue;
      const known = byPort.get(socket.port);
      if (known) known.push(socket);
      else byPort.set(socket.port, [socket]);
    }
    return [...byPort].map(([port, shared]) => {
      const [{ uid: owner, owner: name }] = shared;
      const ports = [{ port, addresses: [...new Set(shared.map((s) => s.address))].sort() }];
      return {
        id: `u:${owner}:${port}`,
        kind: 'process',
        name: `Owned by ${name}`,
        ports,
        exposure: exposureOf(ports),
        launcher: { kind: 'unknown', name: 'Unknown', guessed: true, chain: [] },
        locked: owner === uid ? 'Its process cannot be inspected.' : 'It belongs to another user.',
        // Low ports are system services such as DNS, SSH and printing.
        noise: port < 1024,
        canStop: false,
      };
    });
  }

  return async function scan(): Promise<ScanResult> {
    const warnings: string[] = [];
    const [sockets, table, running] = await Promise.all([
      system.listeners(warnings),
      system.processTable(),
      containers(warnings),
    ]);

    const owners = portsByOwner(
      sockets.listeners.filter((l) => l.pid !== selfPid && !isAncestor(selfPid, l.pid, table)),
      table,
    );

    const published = new Set(running.flatMap((c) => c.ports.map((p) => p.port)));
    for (const [pid, ports] of owners) {
      const info = table.get(pid);
      if (!info || !isDockerProxy(info, system.os)) continue;
      const rest = ports.filter((p) => !published.has(p.port));
      if (rest.length > 0) owners.set(pid, rest);
      else owners.delete(pid);
    }

    prune(table);
    const servers = [...owners.keys()].flatMap((pid) => table.get(pid) ?? []);
    const typed = servers.flatMap((p) => typedProcess(p.pid, table) ?? []);
    await cached(
      cwds,
      [...new Set([...servers, ...typed])].filter((p) => p.uid === uid),
      (pids) => system.cwds(pids),
    );
    await cached(
      environments,
      servers.filter((p) => p.uid === uid && needsEnvironment(p.pid, table)),
      (pids) => system.envHints(pids),
    );
    const jobs = await system.services(servers);

    const rows = [
      ...servers.map((info) =>
        processRow(info, owners.get(info.pid) ?? [], table, jobs.get(info.pid)),
      ),
      ...running.map(containerRow),
      ...unownedRows(sockets.unowned, published),
    ];
    rows.sort((a, b) => firstPort(a) - firstPort(b) || a.id.localeCompare(b.id));
    return { servers: rows, warnings };
  };
}
