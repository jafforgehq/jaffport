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

/** Parses `docker ps --no-trunc --format '{{json .}}'`, keeping published containers. */
export function parseDockerPs(output: string): Container[] {
  return output.split('\n').flatMap((line) => {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return [];
    }
    const containerId = field(record, 'ID');
    const ports = parsePorts(field(record, 'Ports'));
    if (!containerId || ports.length === 0) return [];
    const composeProject = /(?:^|,)com\.docker\.compose\.project=([^,]+)/.exec(
      field(record, 'Labels'),
    )?.[1];
    return [
      {
        containerId,
        container: field(record, 'Names'),
        image: field(record, 'Image'),
        ...(composeProject ? { composeProject } : {}),
        ports,
      },
    ];
  });
}
