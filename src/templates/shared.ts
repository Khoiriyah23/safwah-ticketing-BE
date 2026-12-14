import type { ScheduleItem, WeddingContent } from './content'

/**
 * Helpers every template uses. Everything a couple typed passes through esc()
 * before it reaches the page — content is user input and the page is built by
 * string concatenation, so this is the only thing standing between us and an
 * injected script.
 */

export const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Arabic, Hebrew and Persian ranges. Decides direction without asking. */
const RTL = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/

export const isRtl = (text: string): boolean => RTL.test(text)

/** A hex colour we are willing to put inside a style attribute. */
export const safeColor = (value: unknown, fallback: string): string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback

/**
 * Cloudinary can resize on the fly, so a 4MB phone photo reaches a guest as
 * something sensible. Anything hosted elsewhere is passed through untouched.
 */
export const img = (url: unknown, transform: string): string => {
  const raw = String(url ?? '')
  const match = raw.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/)
  return match ? `${match[1]}${transform}/${match[2]}` : raw
}

export const WAT = 'Africa/Lagos'

const parseWhen = (content: WeddingContent): Date | null => {
  if (!content.date) return null
  const when = new Date(`${content.date}T${content.time || '00:00'}:00+01:00`)
  return Number.isNaN(when.getTime()) ? null : when
}

export const formatDate = (content: WeddingContent, opts: Intl.DateTimeFormatOptions): string => {
  const when = parseWhen(content)
  if (!when) return ''
  return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: WAT }).format(when)
}

/** ISO instants for the countdown and the calendar link. */
export const startIso = (content: WeddingContent): string | null => {
  const when = parseWhen(content)
  return when ? when.toISOString() : null
}

export const googleCalendarUrl = (content: WeddingContent): string | null => {
  const when = parseWhen(content)
  if (!when) return null

  const end = new Date(when.getTime() + 4 * 60 * 60 * 1000)
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const title = [content.partner1, content.partner2].filter(Boolean).join(' & ')

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title ? `Wedding of ${title}` : 'Wedding',
    dates: `${stamp(when)}/${stamp(end)}`,
    location: [content.venueName, content.venueAddress].filter(Boolean).join(', '),
    ctz: WAT,
  })

  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export const mapsUrl = (content: WeddingContent): string | null => {
  if (content.mapUrl) return content.mapUrl
  const query = [content.venueName, content.venueAddress].filter(Boolean).join(', ')
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null
}

/** RSVPs are closed once the deadline day has passed in Lagos. */
export const rsvpOpen = (content: WeddingContent): boolean => {
  if (content.rsvpEnabled === false) return false
  if (!content.rsvpDeadline) return true
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: WAT }).format(new Date())
  return today <= content.rsvpDeadline
}

export const scheduleItems = (content: WeddingContent): ScheduleItem[] =>
  (content.schedule ?? []).filter((item) => item && (item.time || item.title))

export const galleryImages = (content: WeddingContent): string[] =>
  (content.gallery ?? []).filter((url) => typeof url === 'string' && url.length > 0).slice(0, 12)

export const coupleNames = (content: WeddingContent): string =>
  [content.partner1, content.partner2].filter(Boolean).join(' & ')

/**
 * Makes a double-tapped RSVP harmless. The page mints one key per form load
 * and sends it with the response; the server recognises a repeat as the
 * submission it already holds rather than a second guest.
 *
 * Both halves live here so a template cannot carry the field and forget the
 * initialiser, or the reverse. The initialiser is self-contained and can be
 * dropped anywhere in a template's script block.
 */
export const SUBMISSION_ID_FIELD = '<input type="hidden" name="submissionId">'

export const SUBMISSION_ID_INIT = `(function(){
    var f=document.getElementById('rsvpForm'); if(!f) return;
    var sid=f.querySelector('input[name=submissionId]'); if(!sid||sid.value) return;
    sid.value=(window.crypto&&crypto.randomUUID)?crypto.randomUUID()
      :Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  })();`