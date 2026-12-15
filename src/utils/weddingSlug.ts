/**
 * Slug rules for wedding sites. Shared by the API and the builder UI so both
 * accept exactly the same thing — a slug that passes here becomes a real
 * subdomain, so it has to be a valid DNS label.
 */

// 3–63 characters, lowercase alphanumeric and hyphens, no leading or trailing
// hyphen. Matches what a DNS label allows.
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/

/**
 * Slugs nobody may claim.
 *
 * The first group are live on safwahtickets.com today — api, test and
 * test-api point at the VPS, www and the apex at Cloudflare Pages, and send
 * is the Amazon SES sending domain. A couple claiming one of these would
 * shadow real infrastructure.
 *
 * The rest are reserved so nobody ends up with a link that looks official.
 */
export const RESERVED_SLUGS = new Set<string>([
  // in use today
  'api',
  'test',
  'test-api',
  'www',
  'send',
  // infrastructure and mail
  'mail',
  'email',
  'smtp',
  'webmail',
  'mx',
  'ns',
  'ftp',
  'cdn',
  'static',
  'assets',
  'media',
  'img',
  'images',
  'files',
  // product surfaces
  'app',
  'admin',
  'dashboard',
  'auth',
  'login',
  'signup',
  'account',
  'billing',
  'pay',
  'payment',
  'checkout',
  'tickets',
  'ticket',
  'events',
  'event',
  'scan',
  'live',
  'wedding',
  'weddings',
  'w',
  // generic
  'blog',
  'docs',
  'help',
  'support',
  'status',
  'about',
  'contact',
  'my',
  'go',
  'link',
  'share',
  'pages',
  'safwah',
])

export type SlugRejection = 'too-short' | 'too-long' | 'invalid' | 'reserved'

export interface SlugCheck {
  ok: boolean
  reason?: SlugRejection
  message?: string
}

const MESSAGES: Record<SlugRejection, string> = {
  'too-short': 'Links need at least 3 characters',
  'too-long': 'Links can be at most 63 characters',
  invalid:
    'Use lowercase letters, numbers and hyphens only, and don\u2019t start or end with a hyphen',
  reserved: 'That link is reserved. Please choose another',
}

/** Lowercases and trims, so the caller never has to remember to. */
export const normalizeSlug = (input: string): string => input.trim().toLowerCase()

export const checkSlug = (input: string): SlugCheck => {
  const slug = normalizeSlug(input)

  if (slug.length < 3) return { ok: false, reason: 'too-short', message: MESSAGES['too-short'] }
  if (slug.length > 63) return { ok: false, reason: 'too-long', message: MESSAGES['too-long'] }
  if (!SLUG_PATTERN.test(slug)) return { ok: false, reason: 'invalid', message: MESSAGES.invalid }
  if (RESERVED_SLUGS.has(slug)) return { ok: false, reason: 'reserved', message: MESSAGES.reserved }

  return { ok: true }
}

/** Strips accents and anything that is not a letter or digit. */
const toLabel = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')

/**
 * Three suggestions from the couple's names, e.g. Tunde and Amaka ->
 * tunde-and-amaka, tundeweds-amaka, tunde-amaka-2027.
 *
 * Only returns suggestions that actually pass checkSlug, so the caller can
 * offer them without re-validating. Uniqueness is the database's job.
 */
export const suggestSlugs = (nameOne: string, nameTwo: string, year?: number): string[] => {
  const a = toLabel(nameOne)
  const b = toLabel(nameTwo)
  if (!a || !b) return []

  const y = year ?? new Date().getFullYear()

  const candidates = [`${a}-and-${b}`, `${a}weds-${b}`, `${a}-${b}-${y}`, `${a}-${b}`]

  const seen = new Set<string>()
  return candidates.filter((s) => {
    if (seen.has(s) || !checkSlug(s).ok) return false
    seen.add(s)
    return true
  })
}