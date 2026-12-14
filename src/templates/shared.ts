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

// ---------------------------------------------------------------------------
// Colour
//
// A couple can choose any background they like, so no text colour can be
// fixed in the template. Everything that must stay readable is derived from
// their two choices and checked against WCAG contrast — a deep burgundy page
// gets light writing without anyone having to think about it.
// ---------------------------------------------------------------------------

type Rgb = [number, number, number]

const toRgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

const toHex = (rgb: Rgb): string =>
  '#' +
  rgb
    .map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0'))
    .join('')

/** Blend toward another colour. 0 keeps a, 1 returns b. */
const mix = (a: string, b: string, amount: number): string => {
  const from = toRgb(a)
  const to = toRgb(b)
  const t = Math.max(0, Math.min(1, amount))
  return toHex([
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ])
}

/** WCAG relative luminance. */
const luminance = (hex: string): number => {
  const [r, g, b] = toRgb(hex).map((n) => {
    const s = n / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/**
 * Nudges a colour toward whichever end the background is not, until it is
 * legible on it. A colour that already reads comes back untouched, so a
 * couple's choice is only overridden when it would otherwise disappear.
 */
const legible = (colour: string, on: string, ratio: number): string => {
  if (contrast(colour, on) >= ratio) return colour

  // Try both directions rather than guessing one from the background's
  // luminance. A mid-tone background like sage sits below any sensible
  // "is it dark" threshold yet can only be cleared by going darker, not
  // lighter — guessing picked white and capped out at 2.6:1.
  let best = colour
  let bestRatio = contrast(colour, on)

  for (const towards of ['#000000', '#ffffff']) {
    for (let step = 1; step <= 20; step += 1) {
      const candidate = mix(colour, towards, step / 20)
      const reached = contrast(candidate, on)
      if (reached >= ratio) return candidate
      if (reached > bestRatio) {
        best = candidate
        bestRatio = reached
      }
    }
  }

  // Some backgrounds cannot carry the target at all — a mid grey tops out
  // around 5:1 against anything. Return the most readable colour available
  // rather than pretending, and never silently change what they chose.
  return best
}

export interface Palette {
  accent: string
  bg: string
  deep: string
  ink: string
  line: string
  card: string
  /** Legible against `deep` — for text sitting on a dark band. */
  onDeep: string
}

export const palette = (
  content: WeddingContent,
  fallbackAccent: string,
  fallbackBackground: string
): Palette => {
  const chosen = safeColor(content.accent, fallbackAccent)
  const bg = safeColor(content.background, fallbackBackground)
  const dark = luminance(bg) < 0.35
  const away = dark ? '#ffffff' : '#000000'

  const deep = legible(mix(chosen, away, 0.35), bg, 5.5)

  return {
    accent: legible(chosen, bg, 4.5),
    bg,
    deep,
    // Whichever end reads better on the deep band. A template that paints
    // text onto that band cannot use the page background for it: the couple
    // may have made the page dark too.
    onDeep: contrast('#ffffff', deep) >= contrast('#000000', deep) ? '#ffffff' : '#000000',
    // Body text keeps a trace of the couple's background rather than being
    // flat grey, then is pushed until it clears the stricter 7:1 ratio.
    ink: legible(mix(bg, away, 0.86), bg, 7),
    line: dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.12)',
    card: dark ? mix(bg, '#ffffff', 0.1) : '#ffffff',
  }
}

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