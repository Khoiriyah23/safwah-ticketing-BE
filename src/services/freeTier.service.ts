import type { Types } from 'mongoose'
import OrganizerProfile from '../models/OrganizerProfile'
import type { EventDocument } from '../models/Event'
import { getPlatformSettings } from '../models/PlatformSettings'

export interface FreeTierDecision {
  eligible: boolean
  guests: number // free guest capacity granted to the event
  limit: number // free events allowed per organizer
  unlimited: boolean // admin-granted exemption — this organizer never runs out
}

// Can this event use a free-tier slot? Reads settings only — reserves nothing.
// Only bulk-ticketing events never qualify: they always pay through guest
// packages. Free RSVP events and application-gated events can both use it.
export const evaluateFreeTier = async (event: EventDocument): Promise<FreeTierDecision> => {
  const settings = await getPlatformSettings()

  const profile = await OrganizerProfile.findOne({ user: event.organizer }).select(
    'freeTierUnlimited'
  )
  const unlimited = profile?.freeTierUnlimited === true

  // Online events can be metered separately; null falls back to the physical
  // numbers, so nothing changes until an admin sets one.
  const guests = event.isOnline
    ? (settings.onlineFreeGuestsPerEvent ?? settings.freeGuestsPerEvent)
    : settings.freeGuestsPerEvent
  const limit = event.isOnline
    ? (settings.onlineFreeEventsPerOrganizer ?? settings.freeEventsPerOrganizer)
    : settings.freeEventsPerOrganizer

  const qualifies = event.eventType === 'invitation' && !event.bulkTicketing

  // An unlimited grant is deliberate, so it outlives the global switch —
  // turning the free tier off for everyone else must not touch a partner.
  const eligible = qualifies && guests > 0 && (unlimited || (settings.freeTierEnabled && limit > 0))

  return { eligible, guests, limit, unlimited }
}

// Atomically uses one of the organizer's free events. The check and the
// increment are one database operation, so two publishes at the same instant
// can never exceed the limit. Returns false when none are left.
export const reserveFreeEvent = async (
  userId: Types.ObjectId | string,
  limit: number,
  unlimited = false
): Promise<boolean> => {
  if (!unlimited && limit <= 0) return false

  // Unlimited organizers still have the count incremented. It never blocks
  // them, but you can still see that a partner has run forty events.
  if (unlimited) {
    const bumped = await OrganizerProfile.findOneAndUpdate(
      { user: userId },
      { $inc: { freeEventsUsed: 1 } },
      { new: true }
    )
    return !!bumped
  }

  const updated = await OrganizerProfile.findOneAndUpdate(
    {
      user: userId,
      // Profiles created before freeEventsUsed existed don't have the field,
      // and $lt never matches a missing field — which told organizers they'd
      // used up free events they had never touched. Treat missing as 0, the
      // same way getFreeTierStatus already does. $inc sets it to 1 from absent.
      $or: [{ freeEventsUsed: { $lt: limit } }, { freeEventsUsed: { $exists: false } }],
    },
    { $inc: { freeEventsUsed: 1 } },
    { new: true }
  )
  return !!updated
}

// Gives a reserved slot back (only used when publishing fails after reserving).
export const releaseFreeEvent = async (userId: Types.ObjectId | string): Promise<void> => {
  await OrganizerProfile.updateOne(
    { user: userId, freeEventsUsed: { $gt: 0 } },
    { $inc: { freeEventsUsed: -1 } }
  )
}

// The organizer's current free-tier standing, for the dashboard.
export const getFreeTierStatus = async (userId: Types.ObjectId | string) => {
  const settings = await getPlatformSettings()
  const profile = await OrganizerProfile.findOne({ user: userId }).select(
    'freeEventsUsed freeTierUnlimited'
  )
  const used = profile?.freeEventsUsed ?? 0
  const unlimited = profile?.freeTierUnlimited === true
  const limit = settings.freeEventsPerOrganizer

  return {
    unlimited,
    enabled:
      unlimited || (settings.freeTierEnabled && limit > 0 && settings.freeGuestsPerEvent > 0),
    eventsAllowed: limit,
    eventsUsed: used,
    eventsRemaining: Math.max(limit - used, 0),
    guestsPerEvent: settings.freeGuestsPerEvent,
  }
}
