import { createHash } from 'node:crypto'
import WeddingRsvp, { type IWeddingRsvp } from '../models/WeddingRsvp'

const DUPLICATE_KEY = 11000

type NewRsvp = Omit<IWeddingRsvp, 'createdAt' | 'updatedAt'>

const isDuplicate = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: number }).code === DUPLICATE_KEY

/** "  Aisha   Bello" and "aisha bello" are the same person typing twice. */
const sameForm = (name: string): string =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Saves a guest's reply, without losing the second person on a shared phone.
 *
 * Some browsers bring a form's hidden key back after a refresh, so a reply for
 * someone else can arrive carrying the first person's key. Pages already
 * published keep doing that until the couple publishes again, so it has to be
 * caught here.
 *
 * Same key and same name is a repeat: the duplicate error is thrown on, as
 * before, and the caller tells the guest they are already recorded. Same key
 * and a different name is another guest, saved under a key made from both. That
 * key is always the same for the same pair, so the second guest's own double
 * tap is still caught by the database.
 */
export const recordRsvp = async (reply: NewRsvp): Promise<void> => {
  try {
    await WeddingRsvp.create(reply)
  } catch (err) {
    if (!isDuplicate(err) || !reply.submissionId) throw err

    const first = await WeddingRsvp.findOne({ site: reply.site, submissionId: reply.submissionId })
    if (first && sameForm(first.guestName) === sameForm(reply.guestName)) throw err

    const submissionId = createHash('sha256')
      .update(`${reply.submissionId}|${sameForm(reply.guestName)}`)
      .digest('hex')
    await WeddingRsvp.create({ ...reply, submissionId })
  }
}
