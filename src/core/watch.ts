import type { ServerRow } from '../shared/types';

/** A restart briefly frees the port, so one missed scan is not "down". */
export const MISSES_BEFORE_DOWN = 2;

/**
 * Tracks watched ports. `observe` returns the ports that have just gone down.
 * A port that was never seen up produces nothing.
 */
export function createWatcher() {
  const misses = new Map<number, number>();
  return {
    observe(watched: readonly number[], servers: readonly ServerRow[]): number[] {
      const up = new Set(servers.flatMap((s) => s.ports.map((p) => p.port)));
      for (const port of misses.keys()) if (!watched.includes(port)) misses.delete(port);
      return watched.filter((port) => {
        if (up.has(port)) {
          misses.set(port, 0);
          return false;
        }
        const count = misses.get(port);
        if (count === undefined) return false;
        if (count + 1 < MISSES_BEFORE_DOWN) {
          misses.set(port, count + 1);
          return false;
        }
        misses.delete(port);
        return true;
      });
    },
    /** The user stopped it on purpose: do not report it. */
    forget(ports: readonly number[]): void {
      for (const port of ports) misses.delete(port);
    },
  };
}
