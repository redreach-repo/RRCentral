/**
 * Optional GPS for a signed handover. Asked for on the team member's own
 * screen (never on the client's signing screen), and it never blocks or
 * delays signing: whatever has arrived by the time they sign is kept.
 */
export type HandoverGps = { lat: number; lng: number; accuracy: number | null }

let last: HandoverGps | null = null

export function lastGps(): HandoverGps | null {
  return last
}

/** Start a location read in the background. Resolves at once; the value lands in lastGps(). */
export function startGps(): void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return
  try {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        last = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null }
      },
      () => {
        // Permission refused or no fix: sign without a location.
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 },
    )
  } catch {
    // ignore
  }
}
