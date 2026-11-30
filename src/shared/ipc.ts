import type { Settings } from './types';

export const CHANNEL = {
  state: 'jaffport:state',
  action: 'jaffport:action',
} as const;

/**
 * What the panel may ask for. Rows are referred to by id; the renderer never
 * supplies a pid, path, command or URL.
 */
export type Action =
  | { type: 'stop'; id: string; force: boolean }
  | { type: 'restartContainer' | 'open' | 'editor' | 'terminal' | 'menu'; id: string }
  | { type: 'copy'; id: string; withFolder: boolean }
  | { type: 'watch'; port: number; on: boolean }
  | { type: 'startAgain' | 'forget'; key: string }
  | { type: 'openSite'; name: string }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'loginItem'; enabled: boolean }
  | { type: 'stopLeftover' | 'dismissLeftover' | 'dismissMessage' | 'refresh' | 'hide' | 'quit' };

type Check = (value: unknown) => boolean;

const text: Check = (v) => typeof v === 'string' && v.length > 0 && v.length < 4096;
const flag: Check = (v) => typeof v === 'boolean';
const port: Check = (v) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 65535;
const object: Check = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const SHAPES: Record<Action['type'], Record<string, Check>> = {
  stop: { id: text, force: flag },
  restartContainer: { id: text },
  open: { id: text },
  editor: { id: text },
  terminal: { id: text },
  menu: { id: text },
  copy: { id: text, withFolder: flag },
  watch: { port, on: flag },
  startAgain: { key: text },
  forget: { key: text },
  openSite: { name: text },
  settings: { patch: object },
  loginItem: { enabled: flag },
  stopLeftover: {},
  dismissLeftover: {},
  dismissMessage: {},
  refresh: {},
  hide: {},
  quit: {},
};

/** Validates a message from the renderer. */
export function parseAction(value: unknown): Action | undefined {
  if (!object(value)) return undefined;
  const record = value as Record<string, unknown>;
  const { type } = record;
  if (typeof type !== 'string' || !Object.hasOwn(SHAPES, type)) return undefined;
  const shape = SHAPES[type as Action['type']];
  const valid = Object.entries(shape).every(([key, check]) => check(record[key]));
  return valid ? (record as Action) : undefined;
}
