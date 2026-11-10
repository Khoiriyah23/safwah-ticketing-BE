// Scanner access is tied to the event being active: published, and not ended.
// The grace period lets the last people through the door still be scanned
// after the scheduled end time.
export const SCAN_GRACE_MS = 12 * 60 * 60 * 1000

export function isScanningActive(
  event: { status: string; endDate: Date | string },
  now: number = Date.now()
): boolean {
  return event.status === 'published' && now <= new Date(event.endDate).getTime() + SCAN_GRACE_MS
}
