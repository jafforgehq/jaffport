import type { DockerInfo, PortBinding } from '../../shared/types';

export interface Container extends DockerInfo {
  ports: PortBinding[];
}

const PUBLISHED = /^(.*):(\d+)(?:-(\d+))?->[\d-]+\/tcp$/;

function parsePorts(text: string): PortBinding[] {
  const ports = new Map<number, Set<string>>();
  for (const part of text.split(', ')) {
    const match = PUBLISHED.exec(part);
    if (!match) continue;
    const [, host = '', first, last] = match;
    for (let port = Number(first); port <= Number(last ?? first); port++) {
      const addresses = ports.get(port) ?? new Set<string>();
      addresses.add(host.replace(/^\[|\]$/g, ''));
      ports.set(port, addresses);
    }
  }
  return [...ports].map(([port, addresses]) => ({ port, addresses: [...addresses] }));
}

function field(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

const COMPOSE = 'com.docker.compose.project';

function container(
  containerId: string,
  name: string,
  image: string,
  composeProject: string | undefined,
  ports: PortBinding[],
): Container[] {
  if (!containerId || ports.length === 0) return [];
  return [
    { containerId, container: name, image, ...(composeProject ? { composeProject } : {}), ports },
  ];
}

function fromDocker(line: string): Container[] {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return [];
  }
  const compose = new RegExp(`(?:^|,)${COMPOSE.replaceAll('.', '\\.')}=([^,]+)`);
  return container(
    field(record, 'ID'),
    field(record, 'Names'),
    field(record, 'Image'),
    compose.exec(field(record, 'Labels'))?.[1],
    parsePorts(field(record, 'Ports')),
  );
}

interface PodmanPort {
  host_ip?: string;
  host_port?: number;
  range?: number;
  protocol?: string;
}

function podmanPorts(value: unknown): PortBinding[] {
  const ports = new Map<number, Set<string>>();
  for (const entry of Array.isArray(value) ? (value as PodmanPort[]) : []) {
    const { host_ip: ip, host_port: first, range = 1, protocol = 'tcp' } = entry;
    if (!first || !protocol.includes('tcp')) continue;
    for (let port = first; port < first + range && port <= 65535; port++) {
      ports.set(port, (ports.get(port) ?? new Set()).add(ip || '0.0.0.0'));
    }
  }
  return [...ports].map(([port, addresses]) => ({ port, addresses: [...addresses] }));
}

function fromPodman(output: string): Container[] {
  let records: unknown;
  try {
    records = JSON.parse(output);
  } catch {
    return [];
  }
  return (Array.isArray(records) ? (records as Record<string, unknown>[]) : []).flatMap((r) => {
    const names = Array.isArray(r.Names) ? (r.Names as unknown[]) : [];
    const labels = (r.Labels ?? {}) as Record<string, unknown>;
    return container(
      field(r, 'Id'),
      typeof names[0] === 'string' ? names[0] : '',
      field(r, 'Image'),
      field(labels, COMPOSE) || undefined,
      podmanPorts(r.Ports),
    );
  });
}

/**
 * Parses `ps --no-trunc --format '{{json .}}'`, keeping published containers. Docker
 * prints one object per line; Podman prints an array.
 */
export function parseDockerPs(output: string): Container[] {
  return output.trimStart().startsWith('[')
    ? fromPodman(output)
    : output.split('\n').flatMap(fromDocker);
}
