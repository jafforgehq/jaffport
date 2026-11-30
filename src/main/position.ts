export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MARGIN = 8;

/** Centres the panel under the menu bar icon without leaving the screen. */
export function panelPosition(
  tray: Rect,
  panel: { width: number },
  workArea: Rect,
): { x: number; y: number } {
  const centred = Math.round(tray.x + tray.width / 2 - panel.width / 2);
  const maxX = workArea.x + workArea.width - panel.width - MARGIN;
  return {
    x: Math.max(workArea.x + MARGIN, Math.min(centred, maxX)),
    y: Math.max(workArea.y, tray.y + tray.height) + 4,
  };
}

/** The first non-loopback IPv4 address, preferring built-in network interfaces. */
export function lanAddress(
  interfaces: Record<string, { family: string; internal: boolean; address: string }[] | undefined>,
): string | undefined {
  return Object.entries(interfaces)
    .sort(
      ([a], [b]) => Number(b.startsWith('en')) - Number(a.startsWith('en')) || a.localeCompare(b),
    )
    .flatMap(([, list]) => list ?? [])
    .find((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))?.address;
}
