import { compareVersions, updateAvailable } from '@/lib/version';

describe('firmware versions', () => {
  it('compares major.minor.patch numerically', () => {
    expect(compareVersions('1.5.0', '1.4.9')).toBeGreaterThan(0);
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.5.0', '1.5.0')).toBe(0);
    expect(compareVersions('1.4.1', '1.5.0')).toBeLessThan(0);
  });
  it('offers an update only for a newer, known version', () => {
    expect(updateAvailable('1.5.0', '1.5.1')).toBe(true);
    expect(updateAvailable('1.5.1', '1.5.1')).toBe(false);
    expect(updateAvailable('1.6.0', '1.5.1')).toBe(false);
    expect(updateAvailable(null, '1.5.1')).toBe(false);
    expect(updateAvailable('1.5.0', null)).toBe(false);
  });
});
