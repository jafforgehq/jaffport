/** Parses `launchctl list`. `application.*` labels are ordinary app launches. */
export function parseLaunchctl(output: string): Map<number, string> {
  const jobs = new Map<number, string>();
  for (const line of output.split('\n')) {
    const [pid, , label] = line.split('\t');
    if (!label || !pid || !/^\d+$/.test(pid) || label.startsWith('application.')) continue;
    jobs.set(Number(pid), label);
  }
  return jobs;
}

/** Finds the property list path in `launchctl print` output. */
export function parsePlistPath(output: string): string | undefined {
  return /^\s*path = (.+\.plist)$/m.exec(output)?.[1];
}
