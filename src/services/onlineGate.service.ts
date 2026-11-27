import { type FilterQuery, type UpdateQuery, Types } from 'mongoose'
import { v4 as uuidv4 } from 'uuid'
import OnlineAdmission, { type IOnlineAdmission, type OnlineAdmissionDoc } from '../models/OnlineAdmission'
import { watDateString } from '../utils/date'

// How long a seat stays "occupied" after its last heartbeat. The join page
// beats every 30s, so 90s tolerates two missed beats before the seat frees —
// long enough that a brief network blip doesn't hand the seat to someone
// else, short enough that a genuine dropout can rejoin quickly.
export const SESSION_STALE_MS = 90_000

export type JoinRejection = 'not-found' | 'revoked' | 'not-your-seat' | 'wrong-holder' | 'in-use'
export type JoinResult =
  | { ok: true; admission: OnlineAdmissionDoc; sessionToken: string }
  | { ok: false; reason: JoinRejection; lastSeenAt?: Date | null }

export interface ClaimSessionParams {
  eventId: Types.ObjectId
  // Either the hand-typed code or the token from a personal join link.
  accessCode?: string
  accessToken?: string
  // Taken from req.user, after the existing 6-digit email verification. The
  // identity is proven, never self-asserted.
  userId: Types.ObjectId
  userEmail: string
  userName: string
  // Opaque per-browser value, so the same device reconnecting is never
  // treated as a second person.
  deviceHash?: string | null
  // Per-event policy: false rejects a second device, true boots the first.
  takeover?: boolean
}

const normalizeEmail = (value: string): string => value.trim().toLowerCase()

/**
 * The gate. Binds a seat to one person on first use, then admits exactly one
 * live session at a time.
 *
 * The one-person guarantee comes from the findOneAndUpdate below: the filter
 * only matches when the seat is free (or stale, or the same device), so two
 * simultaneous requests cannot both succeed — the loser gets null back. Same
 * atomic-guard idea as the anti-duplicate-scan check, stretched over time
 * instead of a single instant.
 */
export const claimAdmissionSession = async ({
  eventId,
  accessCode,
  accessToken,
  userId,
  userEmail,
  userName,
  deviceHash,
  takeover = false,
}: ClaimSessionParams): Promise<JoinResult> => {
  const lookup: FilterQuery<IOnlineAdmission> = accessToken
    ? { accessToken }
    : { event: eventId, accessCode: (accessCode ?? '').trim().toUpperCase() }

  const admission = await OnlineAdmission.findOne(lookup).select('+sessionToken +deviceHash')

  if (!admission) return { ok: false, reason: 'not-found' }
  if (admission.status === 'revoked') return { ok: false, reason: 'revoked' }

  const email = normalizeEmail(userEmail)

  // Pre-bound seat — the buyer's own, or a bulk row the organizer named. Only
  // that mailbox can ever claim it, so a forwarded code is worthless.
  if (admission.intendedEmail && admission.intendedEmail !== email) {
    return { ok: false, reason: 'not-your-seat' }
  }

  // First-claim-locks: whoever claims first owns the seat permanently, however
  // the code travelled afterwards.
  if (admission.status === 'claimed') {
    const boundUser = admission.holderUser?.toString()

    // A claimed row carrying no identity at all should be unreachable. Refuse
    // it rather than let it admit anyone who turns up with the code.
    if (!boundUser && !admission.holderEmail) {
      return { ok: false, reason: 'wrong-holder' }
    }

    const samePerson = boundUser ? boundUser === userId.toString() : admission.holderEmail === email
    if (!samePerson) return { ok: false, reason: 'wrong-holder' }
  }

  const now = new Date()
  const staleBefore = new Date(now.getTime() - SESSION_STALE_MS)
  const sessionToken = uuidv4()

  const freeSeatClauses: FilterQuery<IOnlineAdmission>[] = [
    { sessionToken: null },
    { lastHeartbeatAt: null },
    { lastHeartbeatAt: { $lt: staleBefore } },
  ]

  // A reconnect from the same browser skips the stale wait entirely.
  if (deviceHash) freeSeatClauses.push({ deviceHash })

  const filter: FilterQuery<IOnlineAdmission> = takeover
    ? { _id: admission._id, status: { $ne: 'revoked' } }
    : { _id: admission._id, status: { $ne: 'revoked' }, $or: freeSeatClauses }

  const isFirstClaim = admission.status === 'unclaimed'

  const update: UpdateQuery<IOnlineAdmission> = {
    $set: {
      sessionToken,
      deviceHash: deviceHash ?? null,
      sessionStartedAt: now,
      lastHeartbeatAt: now,
      lastJoinedAt: now,
      firstJoinedAt: admission.firstJoinedAt ?? now,
      status: 'claimed',
      holderUser: admission.holderUser ?? userId,
      holderName: isFirstClaim ? userName.trim() : admission.holderName,
      holderEmail: isFirstClaim ? email : admission.holderEmail,
      claimedAt: admission.claimedAt ?? now,
    },
    $inc: { joinCount: 1 },
    // Per-day attendance for multi-day online events. $addToSet means a
    // rejoin after a dropped connection never double-counts the day.
    $addToSet: { joinDays: watDateString(now) },
  }

  const claimed = await OnlineAdmission.findOneAndUpdate(filter, update, { new: true })

  if (!claimed) {
    return { ok: false, reason: 'in-use', lastSeenAt: admission.lastHeartbeatAt }
  }

  return { ok: true, admission: claimed, sessionToken }
}

/**
 * Keeps a seat marked occupied. Returns false when this session no longer
 * owns the seat — it was taken over, or revoked — which tells the join page
 * to stop beating and show the attendee why.
 */
export const heartbeatAdmissionSession = async (
  admissionId: Types.ObjectId,
  sessionToken: string
): Promise<boolean> => {
  const result = await OnlineAdmission.updateOne(
    { _id: admissionId, sessionToken, status: { $ne: 'revoked' } },
    { $set: { lastHeartbeatAt: new Date() } }
  )

  return result.matchedCount > 0
}

/**
 * Frees a seat immediately on a clean exit, so the holder can rejoin from
 * another device without waiting out SESSION_STALE_MS.
 */
export const releaseAdmissionSession = async (
  admissionId: Types.ObjectId,
  sessionToken: string
): Promise<void> => {
  await OnlineAdmission.updateOne(
    { _id: admissionId, sessionToken },
    { $set: { sessionToken: null, sessionStartedAt: null, lastHeartbeatAt: null } }
  )
}