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
import { parseEnvHints, type EnvHints } from './parsers/env';
import { parseLaunchctl } from './parsers/launchctl';
import { parseCwds, parseListeners } from './parsers/lsof';
import { parseNetstat } from './parsers/netstat';
import { findProject } from './project';
import { isContainerForwarder, protection } from './protect';
import { BIN, findDocker, processTable } from './system';

export interface ScannerDeps {
  run: Runner;
  files: Files;
  home: string;
  uid: number;
  /** Jaffport's own pid: it and its helpers are left out. */
  selfPid: number;
  memory: LauncherMemory;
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
function isDockerProxy(info: ProcessInfo): boolean {
  return knownApp(info)?.kind === 'docker' || isContainerForwarder(info);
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
  const cwds = new Map<string, string | undefined>();
  const environments = new Map<string, EnvHints | undefined>();

  async function listeners(warnings: string[]): Promise<Listener[]> {
    const [lsof, netstat] = await Promise.allSettled([
      run(BIN.lsof, ['-nP', '+c0', '-iTCP', '-sTCP:LISTEN', '-Fpn']),
      run(BIN.netstat, ['-anv', '-p', 'tcp']),
    ]);
    // lsof exits 1 both for "nothing found" and for failures; stderr tells them apart.
    const lsofOk =
      lsof.status === 'fulfilled' &&
      (lsof.value.code === 0 || lsof.value.stdout !== '' || lsof.value.stderr === '');
    if (!lsofOk) throw new Error('Could not list listening ports (lsof failed).');
    const own = parseListeners(lsof.value.stdout);
    if (netstat.status === 'rejected' || netstat.value.code !== 0) {
      warnings.push('Servers owned by other users may be missing (netstat failed).');
      return own;
    }
    const all = parseNetstat(netstat.value.stdout);
    // An unfamiliar format must not pass for "nobody else is listening".
    if (all.length === 0 && netstat.value.stdout.includes('LISTEN')) {
      warnings.push('Servers owned by other users may be missing (unfamiliar netstat output).');
    }
    const seen = new Set(own.map((l) => l.pid));
    return [...own, ...all.filter((l) => !seen.has(l.pid))];
  }

  /** Reused when Docker is too slow to answer, so containers do not seem to vanish. */
  let lastContainers: Container[] = [];

  async function containers(warnings: string[]): Promise<Container[]> {
    const docker = findDocker(home, (path) => files.exists(path));
    if (!docker) return [];
    try {
      const result = await run(docker, ['ps', '--no-trunc', '--format', '{{json .}}']);
      if (result.code === 0) return (lastContainers = parseDockerPs(result.stdout));
      // A stopped Docker engine is normal, not a problem to report.
      if (/cannot connect|is the docker daemon running|no such file/i.test(result.stderr)) {
        return (lastContainers = []);
      }
      warnings.push('Docker containers could not be listed.');
    } catch {
      warnings.push('Docker did not answer in time.');
    }
    return lastContainers;
  }

  async function launchAgents(): Promise<Map<number, string>> {
    try {
      return parseLaunchctl((await run(BIN.launchctl, ['list'])).stdout);
    } catch {
      return new Map();
    }
  }

  async function readCwds(processes: readonly ProcessInfo[]): Promise<void> {
    const missing = processes.filter((p) => !cwds.has(processKey(p)));
    if (missing.length === 0) return;
    const pids = missing.map((p) => p.pid).join(',');
    const found = parseCwds(
      (await run(BIN.lsof, ['-a', '-nP', '-d', 'cwd', '-p', pids, '-Fn'])).stdout,
    );
    for (const p of missing) cwds.set(processKey(p), found.get(p.pid));
  }

  async function readEnvironments(processes: readonly ProcessInfo[]): Promise<void> {
    const missing = processes.filter((p) => !environments.has(processKey(p)));
    if (missing.length === 0) return;
    const pids = missing.map((p) => p.pid).join(',');
    const found = parseEnvHints(
      (await run(BIN.ps, ['-Eww', '-o', 'pid=,command=', '-p', pids])).stdout,
    );
    for (const p of missing) environments.set(processKey(p), found.get(p.pid));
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
    const argv = splitCommand(typed.command, typed.exe, (path) => files.exists(path));
    const detected = findProject(
      { cwd, argv: splitCommand(info.command, info.exe, (p) => files.exists(p)) ?? [], home },
      files,
    );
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
          : protection(info);
    const canStop = locked === undefined;
    const noise = isNoise(info, framework);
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

  return async function scan(): Promise<ScanResult> {
    const warnings: string[] = [];
    const [sockets, table, running, jobs] = await Promise.all([
      listeners(warnings),
      processTable(run),
      containers(warnings),
      launchAgents(),
    ]);

    const owners = portsByOwner(
      sockets.filter((l) => l.pid !== selfPid && !isAncestor(selfPid, l.pid, table)),
      table,
    );

    const published = new Set(running.flatMap((c) => c.ports.map((p) => p.port)));
    for (const [pid, ports] of owners) {
      const info = table.get(pid);
      if (!info || !isDockerProxy(info)) continue;
      const rest = ports.filter((p) => !published.has(p.port));
      if (rest.length > 0) owners.set(pid, rest);
      else owners.delete(pid);
    }

    prune(table);
    const servers = [...owners.keys()].flatMap((pid) => table.get(pid) ?? []);
    const typed = servers.flatMap((p) => typedProcess(p.pid, table) ?? []);
    await readCwds([...new Set([...servers, ...typed])].filter((p) => p.uid === uid));
    await readEnvironments(servers.filter((p) => p.uid === uid && needsEnvironment(p.pid, table)));

    const rows = [
      ...servers.map((info) =>
        processRow(info, owners.get(info.pid) ?? [], table, jobs.get(info.pid)),
      ),
      ...running.map(containerRow),
    ];
    rows.sort((a, b) => firstPort(a) - firstPort(b) || a.id.localeCompare(b.id));
    return { servers: rows, warnings };
  };
}
