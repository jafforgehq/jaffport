import type { ChainLink } from '../shared/types';
import type { LauncherMemory } from './launcher';

const isLink = (value: unknown): value is ChainLink => {
  const link = value as Partial<ChainLink> | null;
  return (
    typeof link?.pid === 'number' &&
    typeof link.name === 'string' &&
    typeof link.kind === 'string' &&
    typeof link.alive === 'boolean'
  );
};

/** Reads saved launcher chains, dropping anything damaged. */
export function parseMemory(value: unknown): [string, ChainLink[]][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is [string, ChainLink[]] =>
      Array.isArray(entry) &&
      typeof entry[0] === 'string' &&
      Array.isArray(entry[1]) &&
      entry[1].every(isLink),
  );
}

export const serializeMemory = (memory: LauncherMemory) => [...memory];
