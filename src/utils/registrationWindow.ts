type DateInput = string | Date | null | undefined

export type RegistrationWindowState =
  | { state: 'open' }
  | { state: 'not_started' | 'ended'; message: string }

function toDate(value: DateInput): Date | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? 'invalid' : d
}

function formatLagos(d: Date): string {
  return `${d.toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })} WAT`
}

/**
 * Validate an optional registration window for a free event.
 * Both dates are optional. null means: open from publish / until the event ends.
 */
export function parseRegistrationWindow(
  startRaw: DateInput,
  endRaw: DateInput,
  eventEnd: Date
): { start: Date | null; end: Date | null } | { error: string } {
  const start = toDate(startRaw)
  const end = toDate(endRaw)

  if (start === 'invalid' || end === 'invalid') {
    return { error: 'Registration dates are not valid' }
  }
  if (start && end && end <= start) {
    return { error: 'Registration must close after it opens' }
  }

  const eventEndTime = new Date(eventEnd).getTime()
  if (start && start.getTime() > eventEndTime) {
    return { error: 'Registration cannot open after the event ends' }
  }
  if (end && end.getTime() > eventEndTime) {
    return { error: 'Registration cannot close after the event ends' }
  }

  return { start, end }
}

/**
 * Where a free event's registration window stands right now.
 * `noun` is used in the message: 'RSVPs' for claims, 'Applications' for applying.
 */
export function registrationWindowState(
  event: { registrationStartDate?: Date | null; registrationEndDate?: Date | null },
  noun: 'RSVPs' | 'Applications' = 'RSVPs',
  now: Date = new Date()
): RegistrationWindowState {
  if (event.registrationStartDate && now < new Date(event.registrationStartDate)) {
    return {
      state: 'not_started',
      message: `${noun} for this event open on ${formatLagos(new Date(event.registrationStartDate))}`,
    }
  }
  if (event.registrationEndDate && now > new Date(event.registrationEndDate)) {
    return {
      state: 'ended',
      message: `${noun} for this event have closed`,
    }
  }
  return { state: 'open' }
}
