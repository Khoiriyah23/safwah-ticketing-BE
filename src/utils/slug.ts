import Event from '../models/Event'

// Converts a title into a URL-friendly slug: lowercase, alphanumeric words
// joined by single hyphens, no leading/trailing hyphens.
// e.g. "AL FIRDAUS YOUTH SUMMIT 2" -> "al-firdaus-youth-summit-2"
export const slugify = (title: string): string =>
  title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

// Generates a unique slug for a new event by appending -2, -3, etc. if the
// base slug is already taken. Falls back to the event's future _id if the
// title produces an empty slug (e.g. a title with no alphanumeric chars).
export const generateUniqueEventSlug = async (title: string): Promise<string> => {
  const base = slugify(title) || 'event'
  let candidate = base
  let suffix = 2

  while (await Event.exists({ slug: candidate })) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }

  return candidate
}
