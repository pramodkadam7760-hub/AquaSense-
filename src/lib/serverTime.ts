// Tracks Firebase's `.info/serverTimeOffset` so offline checks, countdowns and "Applied" badges
// stay accurate even when the phone's clock is skewed by minutes.
import { deviceService } from '@/services';

let offsetMs = 0;
let started = false;

function ensureStarted(): void {
  if (started) return;
  started = true;
  deviceService.subscribeServerTimeOffset((ms) => {
    offsetMs = ms;
  });
}

/** Estimated server timestamp in ms (`Date.now() + serverTimeOffset`). */
export function serverNow(): number {
  ensureStarted();
  return Date.now() + offsetMs;
}
