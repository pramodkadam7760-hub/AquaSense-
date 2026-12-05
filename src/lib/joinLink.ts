import { CLAIM_CODE_RE, DEVICE_ID_RE, normalizeClaimCode } from './validation';

export const JOIN_BASE_URL = 'https://aquasense.quantumclk.tech/join';

export interface JoinInvitePayload {
  deviceId: string;
  code: string;
}

/** Builds the clickable invite URL shared with family members (also encoded in the share QR). */
export function buildJoinUrl(deviceId: string, code: string, isDev = false): string {
  const id = encodeURIComponent(deviceId.trim().toUpperCase());
  const normalizedCode = encodeURIComponent(normalizeClaimCode(code));
  return `${JOIN_BASE_URL}?id=${id}&code=${normalizedCode}${isDev ? '&app=dev' : ''}`;
}

function validatePair(rawId: unknown, rawCode: unknown): JoinInvitePayload | null {
  if (typeof rawId !== 'string' || typeof rawCode !== 'string') return null;
  const deviceId = rawId.trim().toUpperCase();
  const code = normalizeClaimCode(rawCode);
  if (!DEVICE_ID_RE.test(deviceId) || !CLAIM_CODE_RE.test(code)) return null;
  return { deviceId, code };
}

/**
 * Parses a family-sharing invite URL (`https://aquasense.quantumclk.tech/join?id=...&code=...`,
 * `aquasense://join?...`, `aquasense-dev://join?...`) or JSON QR payload (`{ deviceId, code }`).
 */
export function parseJoinInviteInput(raw: string): JoinInvitePayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      return validatePair(obj.joinId ?? obj.deviceId ?? obj.id, obj.code ?? obj.shareCode);
    } catch {
      return null;
    }
  }

  try {
    const url = new URL(trimmed);
    const path = url.pathname.replace(/^\/+/, '').toLowerCase();
    const host = url.hostname.toLowerCase();
    // Accept both `aquasense://join?id=...` (host=join) and `https://host/join?id=...` (path=join)
    if (path !== 'join' && host !== 'join') return null;
    return validatePair(url.searchParams.get('id'), url.searchParams.get('code'));
  } catch {
    return null;
  }
}
