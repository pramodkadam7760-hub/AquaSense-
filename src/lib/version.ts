// Firmware versions "major.minor.patch" (controller FW_VERSION, /firmware/controller).

/** Negative when a is older than b, 0 when equal, positive when newer. Unknown parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map((n) => parseInt(n, 10) || 0);
  const y = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** True when `release` is newer than what the controller runs (`current`, may be unknown). */
export function updateAvailable(
  current: string | null | undefined,
  release: string | null | undefined,
) {
  return !!current && !!release && compareVersions(release, current) > 0;
}
