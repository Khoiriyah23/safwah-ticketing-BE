import type Agenda from 'agenda'
import TicketTier, { type TicketTierDocument } from '../models/TicketTier'
import Event from '../models/Event'
import User from '../models/User'
import * as emailService from '../services/email.service'

const defineNotifyTierSalesWindowJob = (agenda: Agenda): void => {
  agenda.define('notify-tier-sales-window', async () => {
    const now = new Date()

    // --- SALES STARTED --------------------------------------------------
    // Only for tiers with an EXPLICIT future salesStartDate. Tiers left
    // null open immediately on publish, so the organizer already knows
    // (they just published) — no separate email adds value there.
    const startingTiers = await TicketTier.find({
      salesStartDate: { $ne: null, $lte: now },
      salesStartNotifiedAt: null,
    })

    for (const tier of startingTiers) {
      await notifyStart(tier)
    }

    // --- SALES ENDED / EARLY-BIRD ENDED ----------------------------------
    // Two cases, matching the checkout enforcement in order.controller.ts:
    //   1. Tier has an explicit salesEndDate that has passed
    //   2. Tier has no salesEndDate — its effective end is the event's
    //      own startDate, so we look up events that have already started
    const explicitlyEndedTiers = await TicketTier.find({
      salesEndDate: { $ne: null, $lte: now },
      salesEndNotifiedAt: null,
    })

    const startedEvents = await Event.find({
      startDate: { $lte: now },
      status: 'published',
    }).select('_id')

    const implicitlyEndedTiers = await TicketTier.find({
      salesEndDate: null,
      salesEndNotifiedAt: null,
      event: { $in: startedEvents.map((e) => e._id) },
    })

    for (const tier of [...explicitlyEndedTiers, ...implicitlyEndedTiers]) {
      await notifyEnd(tier)
    }
  })
}

async function notifyStart(tier: TicketTierDocument) {
  try {
    const event = await Event.findById(tier.event)
    if (!event || event.status !== 'published') return

    const organizer = await User.findById(event.organizer)
    if (!organizer) return

    await emailService.sendSalesStartedEmail({ organizer, event, tier })
    tier.salesStartNotifiedAt = new Date()
    await tier.save()
  } catch (err) {
    console.error(`Failed to send sales-started email for tier ${tier._id}`, err)
  }
}

async function notifyEnd(tier: TicketTierDocument) {
  try {
    const event = await Event.findById(tier.event)
    if (!event || event.status !== 'published') return

    const organizer = await User.findById(event.organizer)
    if (!organizer) return

    if (tier.isEarlyBird) {
      await emailService.sendEarlyBirdEndedEmail({ organizer, event, tier })
    } else {
      await emailService.sendSalesEndedEmail({ organizer, event, tier })
    }
    tier.salesEndNotifiedAt = new Date()
    await tier.save()
  } catch (err) {
    console.error(`Failed to send sales-ended email for tier ${tier._id}`, err)
  }
}

export default defineNotifyTierSalesWindowJob