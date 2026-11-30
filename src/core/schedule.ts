export interface Conditions {
  panelOpen: boolean;
  lowPower: boolean;
  locked: boolean;
  refreshSeconds: number;
}

/** Milliseconds until the next scan. */
export function scanInterval({ panelOpen, lowPower, locked, refreshSeconds }: Conditions): number {
  if (locked) return 60_000;
  const base = panelOpen ? 1500 : refreshSeconds * 1000;
  return lowPower ? base * 3 : base;
}

export function isLowPowerMode(pmsetOutput: string): boolean {
  return /^\s*(low)?powermode\s+1$/im.test(pmsetOutput);
}
