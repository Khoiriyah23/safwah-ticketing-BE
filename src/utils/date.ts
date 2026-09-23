// Nigeria has no daylight saving and sits at a fixed UTC+1 (WAT) year-round,
// so this offset never needs to change or be looked up dynamically.
const WAT_OFFSET_MS = 60 * 60 * 1000

// Returns "today" as a "YYYY-MM-DD" string in WAT, not server/UTC time.
// Used anywhere a check-in's calendar day is decided, so a scan just after
// midnight WAT (still "yesterday" in UTC) counts toward the correct day.
export function watDateString(date: Date = new Date()): string {
  const watTime = new Date(date.getTime() + WAT_OFFSET_MS)
  return watTime.toISOString().slice(0, 10)
}