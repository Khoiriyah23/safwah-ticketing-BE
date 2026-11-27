import type { Types } from 'mongoose'
import OrganizerProfile from '../models/OrganizerProfile'
import type { EventDocument } from '../models/Event'
import { getPlatformSettings } from '../models/PlatformSettings'

export interface FreeTierDecision {
  eligible: boolean
  guests: number // free guest capacity granted to the event
  limit: number // free events allowed per organizer
}

// Can this event use a free-tier slot? Reads settings only — reserves nothing.
// Only bulk-ticketing events never qualify: they always pay through guest
// packages. Free RSVP events and application-gated events can both use it.
export const evaluateFreeTier = async (event: EventDocument): Promise<FreeTierDecision> => {
  const settings = await getPlatformSettings()
  const eligible =
    settings.freeTierEnabled &&
    settings.freeGuestsPerEvent > 0 &&
    settings.freeEventsPerOrganizer > 0 &&
    event.eventType === 'invitation' &&
    !event.bulkTicketing

  return {
    eligible,
    guests: settings.freeGuestsPerEvent,
    limit: settings.freeEventsPerOrganizer,
  }
}

// Atomically uses one of the organizer's free events. The check and the
// increment are one database operation, so two publishes at the same instant
// can never exceed the limit. Returns false when none are left.
export const reserveFreeEvent = async (
  userId: Types.ObjectId | string,
  limit: number
): Promise<boolean> => {
  if (limit <= 0) return false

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
  const profile = await OrganizerProfile.findOne({ user: userId }).select('freeEventsUsed')
  const used = profile?.freeEventsUsed ?? 0
  const limit = settings.freeEventsPerOrganizer

  return {
    enabled: settings.freeTierEnabled && limit > 0 && settings.freeGuestsPerEvent > 0,
    eventsAllowed: limit,
    eventsUsed: used,
    eventsRemaining: Math.max(limit - used, 0),
    guestsPerEvent: settings.freeGuestsPerEvent,
  }
}
