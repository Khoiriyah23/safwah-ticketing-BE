import { Types } from 'mongoose'
import OnlineAdmission, { generateAccessCode } from '../models/OnlineAdmission'

// Mongoose reports a duplicate-key violation as error code 11000. The only
// one reachable here is an accessCode that already exists on this event, so
// the fix is to re-roll the code and try again.
const DUPLICATE_KEY = 11000
const MAX_CODE_ATTEMPTS = 5

export interface CreateAdmissionsParams {
  eventId: Types.ObjectId
  isOnline: boolean
  ticketId: Types.ObjectId
  // Absent on invitation and bulk tickets — those build a 'Guest' tierSnapshot
  // and never set it. The schema default is 1; this is belt and braces.
  groupSize?: number
  // The buyer's address, used to pre-bind their own seat at issuance.
  buyerEmail?: string | null
}

/**
 * Fans a ticket out into one admission row per seat, so a "Group of 5" becomes
 * five independent codes instead of one link five people share.
 *
 * No-ops for physical events, and no-ops if this ticket already has admissions
 * — so a retried payment webhook can't hand the same buyer a second set of
 * codes.
 */
export const createAdmissionsForTicket = async ({
  eventId,
  isOnline,
  ticketId,
  groupSize,
  buyerEmail,
}: CreateAdmissionsParams): Promise<number> => {
  if (!isOnline) return 0

  const alreadyIssued = await OnlineAdmission.countDocuments({ ticket: ticketId })
  if (alreadyIssued > 0) return 0

  const seats = Math.max(1, groupSize ?? 1)
  let created = 0

  for (let seatIndex = 1; seatIndex <= seats; seatIndex += 1) {
    for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt += 1) {
      try {
        await OnlineAdmission.create({
          event: eventId,
          ticket: ticketId,
          seatIndex,
          accessCode: generateAccessCode(),
          // Only the buyer's own seat is pre-bound. The rest are theirs to
          // distribute, so they lock on first claim instead.
          intendedEmail: seatIndex === 1 ? buyerEmail ?? null : null,
        })
        created += 1
        break
      } catch (error) {
        const isDuplicate =
          typeof error === 'object' &&
          error !== null &&
          (error as { code?: number }).code === DUPLICATE_KEY

        // A genuine failure, or we've burned all our re-rolls — let it surface
        // rather than issuing a ticket with no way into the meeting.
        if (!isDuplicate || attempt === MAX_CODE_ATTEMPTS) throw error
      }
    }
  }

  return created
}