import Event from '../models/Event'
import { slugify, generateUniqueEventSlug } from './slug'

export const SLUG_MIN_LENGTH = 3
export const SLUG_MAX_LENGTH = 60

// App pages and common routes that must never become an event link.
const RESERVED = new Set([
  'create', 'new', 'edit', 'admin', 'organizer', 'organizers', 'api', 'login',
  'register', 'verify', 'settings', 'my-tickets', 'my-orders', 'tickets',
  'orders', 'events', 'shop', 'checkout', 'scan', 'help', 'about', 'contact',
  'terms', 'privacy', 'how-it-works', 'browse',
])

/** Cleans anything the user typed into a safe event link. */
export const cleanCustomSlug = (raw: string): string =>
  slugify(raw).slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, '')

export interface SlugCheck {
  available: boolean
  slug: string // the cleaned version of what was asked for
  reason?: 'too_short' | 'reserved' | 'taken'
  suggestion?: string // a free alternative when not available
}

export const checkEventSlug = async (raw: string): Promise<SlugCheck> => {
  const slug = cleanCustomSlug(raw)
  if (slug.length < SLUG_MIN_LENGTH) {
    return { available: false, slug, reason: 'too_short' }
  }
  if (RESERVED.has(slug)) {
    return {
      available: false,
      slug,
      reason: 'reserved',
      suggestion: await generateUniqueEventSlug(`${slug}-event`),
    }
  }
  if (await Event.exists({ slug })) {
    return {
      available: false,
      slug,
      reason: 'taken',
      suggestion: await generateUniqueEventSlug(slug),
    }
  }
  return { available: true, slug }
}

/**
 * Picks the slug for a new event: the organizer's custom link when given
 * (validated), otherwise the automatic one built from the title.
 */
export const resolveEventSlug = async (
  title: string,
  requested?: string
): Promise<{ slug: string } | { error: string }> => {
  if (!requested || !requested.trim()) {
    return { slug: await generateUniqueEventSlug(title) }
  }
  const check = await checkEventSlug(requested)
  if (check.available) return { slug: check.slug }
  if (check.reason === 'too_short') {
    return { error: `Event link must be at least ${SLUG_MIN_LENGTH} characters.` }
  }
  if (check.reason === 'reserved') {
    return { error: 'That event link is reserved. Please choose another.' }
  }
  return { error: `That event link is already taken. Try "${check.suggestion}".` }
}
