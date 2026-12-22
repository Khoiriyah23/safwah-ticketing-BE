import type { RequestHandler } from 'express'
import type { FilterQuery } from 'mongoose'
import Event, { type EventVenue, type IEvent, type ApplicationQuestion } from '../models/Event'
import OrganizerProfile from '../models/OrganizerProfile'
import {
  evaluateFreeTier,
  reserveFreeEvent,
  releaseFreeEvent,
  type FreeTierDecision,
} from '../services/freeTier.service'
import TicketTier, { ALLOWED_GROUP_SIZES } from '../models/TicketTier'
import { checkPayoutReadiness } from '../services/organizerPayout.service'
import * as emailService from '../services/email.service'
import { resolveEventSlug } from '../utils/eventSlug'
import { cleanCheckoutFields, cleanPostPurchaseUrl } from '../utils/checkoutExtras'
import { sanitizeDescription, descriptionText } from '../utils/sanitizeDescription'
import { parseRegistrationWindow } from '../utils/registrationWindow'
import { deleteEventIfUncommitted } from '../services/eventDeletion.service'

const SPONSOR_LABELS = ['Powered by', 'Sponsored by', 'In partnership with'] as const
const MAX_SPONSORS = 6

type CleanSponsor = { name: string; logoUrl: string; link: string | null; label: string; showName: boolean }
interface SponsorInput { name?: string; logoUrl?: string; link?: string | null; label?: string; showName?: boolean }

// Validates and cleans a sponsor list. Returns the clean list, or an error message.
const cleanSponsors = (input: unknown): { sponsors: CleanSponsor[] } | { error: string } => {
  if (!Array.isArray(input)) return { error: 'Sponsors must be a list' }
  if (input.length > MAX_SPONSORS) return { error: `You can add up to ${MAX_SPONSORS} sponsors` }

  const sponsors: CleanSponsor[] = []
  for (const raw of input as SponsorInput[]) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : ''
    const logoUrl = typeof raw?.logoUrl === 'string' ? raw.logoUrl.trim() : ''
    const link = typeof raw?.link === 'string' && raw.link.trim() ? raw.link.trim() : null
    const label = SPONSOR_LABELS.find((l) => l === raw?.label) ?? 'Powered by'

    if (!name || name.length > 60) return { error: 'Each sponsor needs a name (up to 60 characters)' }
    if (!/^https:\/\//i.test(logoUrl)) return { error: `Add a logo for ${name}` }
    if (link && !/^https?:\/\//i.test(link)) {
      return { error: `The link for ${name} must start with http:// or https://` }
    }
    const showName = raw?.showName !== false
    sponsors.push({ name, logoUrl, link, label, showName })
  }
  return { sponsors }
}
interface CreateEventBody {
  // How many attendees the organizer wants. Invitation events only — paid
  // events already cap themselves through ticket tier quantities.
  attendeeLimit?: number | null
  title?: string
  description?: string
  category?: string
  coverImage?: string
  sponsors?: unknown
  venue?: Partial<EventVenue>
  isOnline?: boolean
  onlineLink?: string
  startDate?: string
  endDate?: string
  tags?: string[]
  eventType?: string
  checkInMode?: string
  checkInsPerDay?: number
  bulkTicketing?: boolean
  isUnlisted?: boolean
  registrationStartDate?: string | null
  registrationEndDate?: string | null
  applicationRequired?: boolean
  applicationForm?: { questions: ApplicationQuestion[] }
}

// @route   POST /api/events
// @desc    Create a new event — organizer must have a verified Paystack subaccount first
// Requires: protect middleware (req.user must exist)
export const createEvent: RequestHandler<unknown, unknown, CreateEventBody> = async (req, res, next) => {
  try {
    const {
      title,
      description,
      category,
      coverImage,
      sponsors,
      registrationStartDate,
      registrationEndDate,
      venue,
      isOnline,
      onlineLink,
      startDate,
      endDate,
      tags,
      eventType,
      checkInMode,
      checkInsPerDay,
      bulkTicketing,
      isUnlisted,
      applicationRequired,
      applicationForm,
    } = req.body

    const user = req.user!

    // Step 1 — confirm this user actually has an organizer profile with a subaccount
    const organizerProfile = await OrganizerProfile.findOne({ user: user._id })

    if (!organizerProfile) {
      return res.status(403).json({
        success: false,
        message: 'You need to set up your organizer profile before creating an event',
      })
    }

    if (!organizerProfile.paystack.isVerified || !organizerProfile.paystack.subaccountCode) {
      return res.status(403).json({
        success: false,
        // Deliberately avoids the word "verified". Paystack has a
        // verification of its own that an organizer can do nothing about,
        // and this one is entirely in their hands — two fields in settings.
        // One word for both things sends people to support over the wrong
        // problem.
        message: 'Please add your bank details before creating an event, so we can pay you what you sell.',
      })
    }

    // Step 2 — basic required field checks
    if (!title || !description || !descriptionText(description) || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: 'Title, description, start date, and end date are required',
      })
    }

    // Step 2b — validate eventType if provided (defaults to 'paid' on the schema)
    const safeEventType = eventType === 'invitation' ? 'invitation' : 'paid'
    const safeCheckInMode = checkInMode === 'multi-day' ? 'multi-day' : 'single'
    const safeCheckInsPerDay =
      Number.isInteger(checkInsPerDay) && (checkInsPerDay as number) >= 1 ? (checkInsPerDay as number) : 1

    // Step 3 — date sanity check
    const start = new Date(startDate)
    const end = new Date(endDate)

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Start date and end date must be valid dates',
      })
    }

    if (end < start) {
      return res.status(400).json({
        success: false,
        message: 'End date cannot be before start date',
      })
    }

    if (start < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Start date cannot be in the past',
      })
    }

    // Step 4 — venue required unless it's an online event
    if (!isOnline) {
      if (!venue || !venue.name || !venue.address || !venue.city || !venue.state) {
        return res.status(400).json({
          success: false,
          message: 'Venue name, address, city, and state are required for in-person events',
        })
      }
    } else {
      if (!onlineLink) {
        return res.status(400).json({
          success: false,
          message: 'Online link is required for online events',
        })
      }
    }

    // Step 5 — create the event, attaching the organizer's subaccount snapshot
    let cleanedSponsors: CleanSponsor[] = []
    if (sponsors !== undefined) {
      const result = cleanSponsors(sponsors)
      if ('error' in result) {
        return res.status(400).json({ success: false, message: result.error })
      }
      cleanedSponsors = result.sponsors
    }

    const requestedSlug = (req.body as unknown as { slug?: unknown }).slug
    const slugResult = await resolveEventSlug(
      title!,
      typeof requestedSlug === 'string' ? requestedSlug : undefined,
    )
    if ('error' in slugResult) {
      return res.status(400).json({ success: false, message: slugResult.error })
    }
    const slug = slugResult.slug

    const extrasBody = req.body as unknown as { checkoutFields?: unknown; postPurchaseUrl?: unknown }
    const fieldsResult = cleanCheckoutFields(extrasBody.checkoutFields)
    if ('error' in fieldsResult) {
      return res.status(400).json({ success: false, message: fieldsResult.error })
    }
    const urlResult = cleanPostPurchaseUrl(extrasBody.postPurchaseUrl)
    if ('error' in urlResult) {
      return res.status(400).json({ success: false, message: urlResult.error })
    }
    const windowResult = parseRegistrationWindow(
      safeEventType === 'invitation' ? registrationStartDate : null,
      safeEventType === 'invitation' ? registrationEndDate : null,
      end
    )
    if ('error' in windowResult) {
      return res.status(400).json({ success: false, message: windowResult.error })
    }
    const event = await Event.create({
      organizer: user._id,
      organizerProfile: organizerProfile._id,
      title,
      slug,
      description: sanitizeDescription(description),
      category,
      coverImage,
      sponsors: cleanedSponsors,
      venue: isOnline ? undefined : venue,
      isOnline: !!isOnline,
      onlineLink: isOnline ? onlineLink : null,
      startDate: start,
      endDate: end,
      tags,
      eventType: safeEventType,
      checkInMode: safeCheckInMode,
      checkInsPerDay: safeCheckInsPerDay,
      // Bulk issuance produces a zip of QR codes for an usher to scan, which
      // means nothing for an online event — no gate, no scanner.
      bulkTicketing: safeEventType === 'invitation' && !isOnline && !!bulkTicketing,
      isUnlisted: !!isUnlisted,
      applicationRequired: !!applicationRequired,
      applicationForm: applicationRequired ? applicationForm : undefined,
      // The organizer's own attendee cap, set at creation like a paid tier's
      // quantity. Left unset when they don't give one, so the event falls back
      // to granted capacity exactly as before.
      invitation:
        safeEventType === 'invitation' &&
        Number.isInteger(req.body.attendeeLimit) &&
        (req.body.attendeeLimit as number) > 0
          ? { attendeeLimit: req.body.attendeeLimit as number }
          : undefined,
      checkoutFields: fieldsResult.fields,
      postPurchaseUrl: urlResult.url,
      registrationStartDate: windowResult.start,
      registrationEndDate: windowResult.end,
      paystackSubaccountCode: organizerProfile.paystack.subaccountCode,
      status: 'draft', // organizer publishes separately, once ready
    })

     // Bump the organizer's event count
    organizerProfile.totalEventsCreated += 1
    await organizerProfile.save()

    // Fire-and-forget: a failed confirmation email should never block
    // event creation itself, so we log rather than throw.
    emailService
      .sendEventCreatedEmail({ organizer: user, event })
      .catch((err) => console.error(`Failed to send event-created email for event ${event._id}`, err))

    const message =
      safeEventType === 'invitation'
        ? 'Invitation event created as draft. Purchase a guest package before publishing.'
        : 'Event created successfully as draft. Add ticket tiers before publishing.'

    res.status(201).json({
      success: true,
      message,
      event,
    })
  } catch (error) {
    next(error)
  }
}

interface CreateTierBody {
  name?: string
  description?: string
  price?: number
  totalQuantity?: number
  salesStartDate?: string
  salesEndDate?: string
  maxPerOrder?: number
  minPerOrder?: number
  perks?: string[]
  isEarlyBird?: boolean
  groupDiscounts?: { groupSize: number; discountPerPerson: number }[]
}

// @route   POST /api/events/:eventId/tiers
// @desc    Add a ticket tier (e.g. Regular, VIP) to an event the organizer owns
// Requires: protect middleware (req.user must exist)
export const createTicketTier: RequestHandler<{ eventId: string }, unknown, CreateTierBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const {
      name,
      description,
      price,
      totalQuantity,
      salesStartDate,
      salesEndDate,
      maxPerOrder,
      minPerOrder,
      perks,
      isEarlyBird,
      groupDiscounts,
    } = req.body

    // Step 1 — confirm the event exists and belongs to this organizer
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found',
      })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to modify this event',
      })
    }

    // Step 2 — don't allow adding tiers to a cancelled or completed event
    if (event.status === 'cancelled' || event.status === 'completed') {
      return res.status(400).json({
        success: false,
        message: `Cannot add ticket tiers to a ${event.status} event`,
      })
    }

    // Step 3 — basic required field checks
    if (!name || price === undefined || price === null || !totalQuantity) {
      return res.status(400).json({
        success: false,
        message: 'Tier name, price, and total quantity are required',
      })
    }

    if (price < 0) {
      return res.status(400).json({
        success: false,
        message: 'Price cannot be negative',
      })
    }

        if (totalQuantity < 1) {
      return res.status(400).json({
        success: false,
        message: 'Total quantity must be at least 1',
      })
    }
    if (groupDiscounts !== undefined) {
      if (!Array.isArray(groupDiscounts)) {
        return res.status(400).json({
          success: false,
          message: 'groupDiscounts must be an array',
        })
      }
      const seenSizes = new Set<number>()
      for (const gd of groupDiscounts) {
        if (!ALLOWED_GROUP_SIZES.includes(gd.groupSize as (typeof ALLOWED_GROUP_SIZES)[number])) {
          return res.status(400).json({
            success: false,
            message: `Group size must be one of ${ALLOWED_GROUP_SIZES.join(', ')}`,
          })
        }
        if (seenSizes.has(gd.groupSize)) {
          return res.status(400).json({
            success: false,
            message: `Duplicate group size ${gd.groupSize} — each can only be configured once`,
          })
        }
        seenSizes.add(gd.groupSize)
        if (typeof gd.discountPerPerson !== 'number' || gd.discountPerPerson < 0) {
          return res.status(400).json({
            success: false,
            message: 'Discount per person cannot be negative',
          })
        }
        if (gd.discountPerPerson > price!) {
          return res.status(400).json({
            success: false,
            message: 'Discount per person cannot exceed the base ticket price',
          })
        }
      }
    }

    // Step 4 — sales window sanity check, if provided
    let parsedSalesStart: Date | null = null
    let parsedSalesEnd: Date | null = null

    if (salesStartDate) {
      parsedSalesStart = new Date(salesStartDate)
      if (Number.isNaN(parsedSalesStart.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Sales start date is not a valid date',
        })
      }
    }

    if (salesEndDate) {
      parsedSalesEnd = new Date(salesEndDate)
      if (Number.isNaN(parsedSalesEnd.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Sales end date is not a valid date',
        })
      }
    }

    if (parsedSalesStart && parsedSalesEnd && parsedSalesEnd < parsedSalesStart) {
      return res.status(400).json({
        success: false,
        message: 'Sales end date cannot be before sales start date',
      })
    }

       // Step 5 — create the tier
       const tier = await TicketTier.create({
      event: event._id,
      name,
      description,
      price,
      isFree: price === 0,
      totalQuantity,
      salesStartDate: parsedSalesStart,
      salesEndDate: parsedSalesEnd,
      maxPerOrder: maxPerOrder || 10,
      minPerOrder: minPerOrder || 1,
      perks,
      isEarlyBird: !!isEarlyBird,
      groupDiscounts: groupDiscounts || [],
    })

    res.status(201).json({
      success: true,
      message: 'Ticket tier added successfully',
      tier,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/events/:eventId/publish
// @desc    Publish a draft event — requires at least one ticket tier to exist first
// Requires: protect middleware (req.user must exist)
export const publishEvent: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params

    // Step 1 — confirm the event exists and belongs to this organizer
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found',
      })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to modify this event',
      })
    }

    // Step 2 — only draft events can be published
    if (event.status === 'published') {
      return res.status(400).json({
        success: false,
        message: 'This event is already published',
      })
    }

    if (event.status === 'cancelled' || event.status === 'completed') {
      return res.status(400).json({
        success: false,
        message: `Cannot publish a ${event.status} event`,
      })
    }

    let freeTier: FreeTierDecision | null = null

    // Step 3 — readiness check before going live, branched by event type
    if (event.eventType === 'invitation') {
      // Invitation events don't use TicketTiers — they need a purchased
      // guest package instead (totalCapacity > 0)
      const needsCapacity = !event.invitation || event.invitation.totalCapacity <= 0
      if (needsCapacity) freeTier = await evaluateFreeTier(event)
      if (needsCapacity && !freeTier?.eligible) {
        return res.status(400).json({
          success: false,
          message: 'Purchase a guest package before publishing this invitation event',
        })
      }
    } else {
      // Paid events must have at least one ticket tier before going live
      const tierCount = await TicketTier.countDocuments({ event: event._id })

      if (tierCount === 0) {
        return res.status(400).json({
          success: false,
          message: 'Add at least one ticket tier before publishing this event',
        })
      }
    }

    // Step 4 — re-check the start date hasn't already passed since creation
    if (new Date(event.startDate) < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Cannot publish an event whose start date has already passed',
      })
    }

    // Step 5 — an event that will take money needs somewhere to send it.
    //
    // Two different problems, deliberately treated differently.
    //
    // No bank account at all is fatal. Checkout hands Paystack an empty
    // subaccount and the buyer's payment fails outright, so going live
    // serves nobody — and the organizer is not waiting on us for this one,
    // it is two minutes in their own settings.
    //
    // An unverified subaccount is not fatal. Tickets sell normally; Paystack
    // simply holds the organizer's share until it verifies them. So the
    // event goes live and we get told instead, because the fix is ours to
    // make and an organizer should never wait on us to launch.
    //
    // Only paid tiers need any of this, and the check fails open, so a
    // Paystack outage delays nobody.
    let payoutWarning: string | null = null
    if (event.eventType !== 'invitation') {
      const paidTiers = await TicketTier.countDocuments({ event: event._id, price: { $gt: 0 } })
      if (paidTiers > 0) {
        const payout = await checkPayoutReadiness(req.user!._id)

        if (payout.blocked && !payout.subaccountCode) {
          return res.status(400).json({
            success: false,
            message: payout.message,
            payoutBlocked: true,
          })
        }

        if (payout.blocked) {
          payoutWarning = payout.message
          // Never awaited and never allowed to throw. An email provider
          // having a bad morning must not fail somebody's launch.
          emailService
            .sendPayoutUnverifiedAlert({
              organizerName: req.user!.fullName,
              organizerEmail: req.user!.email,
              eventTitle: event.title,
              subaccountCode: payout.subaccountCode,
            })
            .catch((error) => console.error('[payoutAlert]', error))
        }
      }
    }

    // Free tier: use one of the organizer's free events and grant free guest capacity.
    let freeSlotReserved = false
    if (freeTier?.eligible && (event.invitation?.totalCapacity ?? 0) <= 0) {
      const reserved = await reserveFreeEvent(req.user!._id, freeTier.limit, freeTier.unlimited)
      if (!reserved) {
        return res.status(400).json({
          success: false,
          message: `You've used all ${freeTier.limit} of your free events. Purchase a guest package to publish this event.`,
        })
      }
      freeSlotReserved = true
      event.invitation.totalCapacity = freeTier.guests
    }

    event.status = 'published'
    if (freeSlotReserved) {
      try {
        await event.save()
      } catch (saveError) {
        await releaseFreeEvent(req.user!._id)
        throw saveError
      }
    }
    await event.save()

    res.status(200).json({
      success: true,
      message: 'Event published successfully and is now visible to the public',
      event,
      // Present only when Paystack has not verified the payout account. The
      // event is live either way — this is a note, not a failure, and the
      // builder can show it as a quiet banner rather than an error.
      ...(payoutWarning ? { payoutWarning } : {}),
    })
  } catch (error) {
    next(error)
  }
}

interface ListEventsQuery {
  category?: string
  search?: string
  city?: string
  startDate?: string
  endDate?: string
  eventType?: string
  timeframe?: string // 'upcoming' (default, unchanged behavior) | 'past'
  page?: string
  limit?: string
}

// @route   GET /api/events
// @desc    Public — list published, upcoming events with optional filters
// Query params: category, search, city, startDate, endDate, page, limit
// Powers timeframe=all: upcoming events first (soonest first), then ended
// events (most recently started first), paginated seamlessly across both.
async function findUpcomingThenPast(
  filter: FilterQuery<IEvent>,
  skip: number,
  limit: number
): Promise<[InstanceType<typeof Event>[], number]> {
  const now = new Date()
  const upcomingFilter: FilterQuery<IEvent> = { ...filter, endDate: { $gte: now } }
  const pastFilter: FilterQuery<IEvent> = { ...filter, endDate: { $lt: now } }

  const [upcomingTotal, pastTotal] = await Promise.all([
    Event.countDocuments(upcomingFilter),
    Event.countDocuments(pastFilter),
  ])

  const upcoming =
    skip < upcomingTotal
      ? await Event.find(upcomingFilter)
          .sort({ startDate: 1 })
          .skip(skip)
          .limit(limit)
          .select('-paystackSubaccountCode -postPurchaseUrl')
      : []

  const remaining = limit - upcoming.length
  const past =
    remaining > 0
      ? await Event.find(pastFilter)
          .sort({ startDate: -1 })
          .skip(Math.max(skip - upcomingTotal, 0))
          .limit(remaining)
          .select('-paystackSubaccountCode -postPurchaseUrl')
      : []

  return [[...upcoming, ...past], upcomingTotal + pastTotal]
}

export const listEvents: RequestHandler<unknown, unknown, unknown, ListEventsQuery> = async (
  req,
  res,
  next
) => {
  try {
      const { category, search, city, startDate, endDate, eventType, timeframe, page, limit } = req.query
    const isPastTimeframe = timeframe === 'past'
    const isAllTimeframe = timeframe === 'all'

// Base filter — published events. Default (or timeframe=upcoming) shows
// events that haven't ended yet; timeframe=past shows only ones that have.
const filter: FilterQuery<IEvent> = {
  status: 'published',
  // $ne: true, not isUnlisted: false. Events created before this field
  // existed do not carry it at all, and an equality test would match none
  // of them — emptying the public events page.
  isUnlisted: { $ne: true },
  endDate: isPastTimeframe ? { $lt: new Date() } : { $gte: new Date() },
}
if (eventType === 'paid' || eventType === 'invitation') {
  filter.eventType = eventType
}
    if (category) {
      filter.category = category
    }

    if (city) {
      filter['venue.city'] = new RegExp(city, 'i') // case-insensitive partial match
    }

    if (search) {
      filter.title = new RegExp(search, 'i') // simple title search for now
    }

    if (startDate || endDate) {
      const startDateFilter: { $gte?: Date; $lte?: Date } = {}
      if (startDate) startDateFilter.$gte = new Date(startDate)
      if (endDate) startDateFilter.$lte = new Date(endDate)
      filter.startDate = startDateFilter
    }

    const pageNum = Math.max(parseInt(page ?? '1', 10) || 1, 1)
    const limitNum = Math.min(Math.max(parseInt(limit ?? '12', 10) || 12, 1), 50) // cap at 50 per page
    const skip = (pageNum - 1) * limitNum

        const [events, total] = isAllTimeframe
      ? await findUpcomingThenPast(filter, skip, limitNum)
      : await Promise.all([
      Event.find(filter)
        .sort({ startDate: isPastTimeframe ? -1 : 1 })
        .skip(skip)
        .limit(limitNum)
        .select('-paystackSubaccountCode -postPurchaseUrl'),
      Event.countDocuments(filter),
    ])

    // Attach each event's lowest active/visible tier price for card display —
    // full tier details are only needed on the single-event detail page.
    const eventIds = events.map((ev) => ev._id)
    const lowestTiers = await TicketTier.aggregate([
      { $match: { event: { $in: eventIds }, isVisible: true, isActive: true } },
      { $sort: { price: 1 } },
      { $group: { _id: '$event', price: { $first: '$price' } } },
    ])
    const priceByEventId = new Map(
      lowestTiers.map((t) => [t._id.toString(), t.price])
    )
    const eventsWithPricing = events.map((ev) => {
      const lowestPrice = priceByEventId.get(ev._id.toString())
      return {
        ...ev.toObject(),
        tiers: lowestPrice !== undefined ? [{ price: lowestPrice }] : [],
      }
    })

    res.status(200).json({
      success: true,
      count: events.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      events: eventsWithPricing,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/events/:eventId
// @desc    Public — get a single published event with its visible ticket tiers
export const getEventById: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params

    // Support both a raw MongoDB ObjectId (older/legacy links, QR codes,
    // already-sent emails) and the newer URL-friendly slug — whichever was
    // used in the link that got clicked.
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(eventId)
    const event = await (isObjectId ? Event.findById(eventId) : Event.findOne({ slug: eventId })).select(
      '-paystackSubaccountCode -postPurchaseUrl +onlineLink'
    )

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found',
      })
    }

    // Hide draft/cancelled events from the public — only the owner can preview those
    const isOwner = !!req.user && event.organizer.toString() === req.user._id.toString()

    if (event.status !== 'published' && !isOwner) {
      return res.status(404).json({
        success: false,
        message: 'Event not found',
      })
    }

    // Only show visible + active tiers to the public, but show everything to the owner
    const tierFilter = isOwner
      ? { event: event._id }
      : { event: event._id, isVisible: true, isActive: true }

    const tiers = await TicketTier.find(tierFilter).sort({ price: 1 })

    // Organizer-only field: the owner needs it to edit the event, the public
    // must never receive it.
    const eventPayload = event.toObject()
    if (!isOwner) {
      delete (eventPayload as Partial<typeof eventPayload>).onlineLink
    }

    res.status(200).json({
      success: true,
      event: eventPayload,
      tiers,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/events/:eventId/registration-window
// @desc    Set or clear the optional registration window of a FREE event.
//          Like the open/close switch it is NOT blocked by tickets already
//          claimed, because it only gates NEW activity. Send null to clear.
// Requires: protect + organizer/admin role, and ownership of the event
export const setRegistrationWindow: RequestHandler<
  { eventId: string },
  unknown,
  { registrationStartDate?: string | null; registrationEndDate?: string | null }
> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const { registrationStartDate, registrationEndDate } = req.body

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not have permission to edit this event' })
    }
    if (event.eventType !== 'invitation') {
      return res.status(400).json({ success: false, message: 'Registration dates only apply to free events' })
    }
    if (event.status === 'cancelled' || event.status === 'completed') {
      return res.status(400).json({ success: false, message: `Cannot change registration on a ${event.status} event` })
    }

    const result = parseRegistrationWindow(
      registrationStartDate !== undefined ? registrationStartDate : event.registrationStartDate,
      registrationEndDate !== undefined ? registrationEndDate : event.registrationEndDate,
      event.endDate
    )
    if ('error' in result) {
      return res.status(400).json({ success: false, message: result.error })
    }

    await Event.updateOne(
      { _id: event._id },
      { $set: { registrationStartDate: result.start, registrationEndDate: result.end } }
    )

    res.status(200).json({
      success: true,
      message: 'Registration dates updated',
      registrationStartDate: result.start,
      registrationEndDate: result.end,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/events/:eventId/registration
// @desc    Open or close registration for an event. Deliberately NOT blocked
//          by tickets-already-sold (unlike updateEvent) — it only gates NEW
//          activity and never modifies existing tickets, orders or
//          applications. Uses updateOne so it can't trip whole-document
//          validation on older events.
export const setRegistrationClosed: RequestHandler<
  { eventId: string },
  unknown,
  { closed?: boolean }
> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const { closed } = req.body

    if (typeof closed !== 'boolean') {
      return res.status(400).json({ success: false, message: '"closed" must be true or false' })
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not have permission to edit this event' })
    }
    if (event.status === 'cancelled' || event.status === 'completed') {
      return res.status(400).json({ success: false, message: `Cannot change registration on a ${event.status} event` })
    }

    await Event.updateOne({ _id: event._id }, { $set: { registrationClosed: closed } })

    res.status(200).json({
      success: true,
      message: closed ? 'Registration closed' : 'Registration reopened',
      registrationClosed: closed,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/events/:eventId/sponsors
// @desc    Replace an event's sponsor list. Allowed at any time, including on
//          published events with tickets sold — sponsors are never copied
//          onto tickets, so changing them can't affect existing buyers.
// Requires: protect + organizer/admin role, and ownership of the event
export const updateEventSponsors: RequestHandler<
  { eventId: string },
  unknown,
  { sponsors?: unknown }
> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to edit this event',
      })
    }

    const result = cleanSponsors(req.body.sponsors)
    if ('error' in result) {
      return res.status(400).json({ success: false, message: result.error })
    }

    event.sponsors = result.sponsors
    await event.save()

    res.status(200).json({ success: true, message: 'Sponsors updated', sponsors: event.sponsors })
  } catch (error) {
    next(error)
  }
}

interface UpdateEventBody {
  // Off is always allowed; on only while the event is still a draft.
  bulkTicketing?: boolean
  isUnlisted?: boolean
  // undefined leaves it alone, null clears it back to granted capacity,
  // a number sets it exactly.
  attendeeLimit?: number | null
  title?: string
  description?: string
  category?: string
  coverImage?: string
  venue?: { name: string; address: string; city: string; state: string; country?: string; lat?:number; lng?: number }
  isOnline?: boolean
  onlineLink?: string
  startDate?: string
  endDate?: string
  tags?: string[]
  checkInMode?: string
  checkInsPerDay?: number
  merchEnabled?: boolean
  merchFulfillmentMode?: string
  registrationStartDate?: string | null
  registrationEndDate?: string | null
  applicationRequired?: boolean
  applicationForm?: { questions: ApplicationQuestion[] }
}

// @route   PATCH /api/events/:eventId
// @desc    Edit an event's details — only allowed while it has 0 tickets
//          sold, so we never risk breaking data already snapshotted onto
//          real buyers' tickets (matches the same rule deleteEvent uses).
// Requires: protect + organizer/admin role, and ownership of the event
export const updateEvent: RequestHandler<{ eventId: string }, unknown, UpdateEventBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const event = await Event.findById(eventId).select('+onlineLink')

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to edit this event',
      })
    }

    // Guard: block editing once any ticket has been sold, so we never
    // silently change data that's already been snapshotted onto a real
    // buyer's ticket (e.g. venue, dates) — mirrors deleteEvent's rule.
    if (event.stats.totalTicketsSold > 0) {
      return res.status(400).json({
        success: false,
        message: 'This event cannot be edited because it already has tickets sold',
      })
    }

        const {
      title,
      description,
      category,
      coverImage,
      venue,
      isOnline,
      onlineLink,
      startDate,
      endDate,
      tags,
      checkInMode,
      checkInsPerDay,
      merchEnabled,
      merchFulfillmentMode,
      registrationStartDate,
      registrationEndDate,
      applicationRequired,
      applicationForm,
    } = req.body

    // Step 1 — basic required field checks (sameas createEvent)

    // Step 1 — basic required field checks (same as createEvent)
    const nextTitle = title ?? event.title
    const nextDescription =
      description !== undefined ? sanitizeDescription(description) : event.description
    const nextStartDate = startDate ? new Date(startDate) : event.startDate
    const nextEndDate = endDate ? new Date(endDate) : event.endDate

    if (!nextTitle || !nextDescription || !descriptionText(nextDescription)) {
      return res.status(400).json({
        success: false,
        message: 'Title and description are required',
      })
    }

    // Step 2 — date sanity check
    if (Number.isNaN(nextStartDate.getTime()) || Number.isNaN(nextEndDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Start date and end date must be valid dates',
      })
    }
    if (nextEndDate < nextStartDate) {
      return res.status(400).json({
        success: false,
        message: 'End date cannot be before start date',
      })
    }

    // Step 3 — venue required unless it's an online event
    const nextIsOnline = isOnline ?? event.isOnline
const nextVenue = venue
  ? { ...venue, country: venue.country ?? event.venue?.country ?? 'Nigeria' }
  : event.venue
   const nextOnlineLink = onlineLink ?? event.onlineLink

    if (!nextIsOnline) {
      if (!nextVenue || !nextVenue.name || !nextVenue.address || !nextVenue.city || !nextVenue.state) {
        return res.status(400).json({
          success: false,
          message: 'Venue name, address, city, and state are required for in-person events',
        })
      }
    } else {
      if (!nextOnlineLink) {
        return res.status(400).json({
          success: false,
          message: 'Online link is required for online events',
        })
      }
    }

    // Step 4 — apply the updates
    event.title = nextTitle
    event.description = nextDescription
    if (category) event.category = category as typeof event.category
    if (coverImage !== undefined) event.coverImage = coverImage
    event.venue = nextIsOnline ? undefined : nextVenue
    // Toggleable at any time, unlike bulk issuance: listing an event or
    // hiding it grants the organizer nothing and consumes no quota.
    if (req.body.isUnlisted !== undefined) {
      event.isUnlisted = !!req.body.isUnlisted
    }
    if (req.body.bulkTicketing !== undefined && event.eventType === 'invitation') {
      if (req.body.bulkTicketing === false) {
        // Always allowed — the organizer is giving a feature up, not gaining
        // one. A draft then falls back to the free tier, which is where they
        // would have been had they never ticked the box.
        event.bulkTicketing = false
      } else if (event.status === 'draft') {
        event.bulkTicketing = true
      } else {
        // A published event has already consumed a free-tier slot, so turning
        // bulk on afterwards would hand out bulk issuance without a guest
        // package ever being bought.
        return res.status(409).json({
          success: false,
          message: 'Bulk ticket issuance can only be switched on while an event is a draft.',
        })
      }
    }

    event.isOnline = nextIsOnline
    event.onlineLink = nextIsOnline ? nextOnlineLink : null
    // Switching an event online turns bulk issuance off rather than leaving
    // two settings that contradict each other.
    if (nextIsOnline) event.bulkTicketing = false

    if (req.body.attendeeLimit !== undefined && event.eventType === 'invitation') {
      const nextLimit = req.body.attendeeLimit

      if (nextLimit === null) {
        event.invitation.attendeeLimit = null
      } else if (Number.isInteger(nextLimit) && nextLimit > 0) {
        // Never let an organizer set a cap below what people have already
        // claimed — those attendees keep their tickets, and the number would
        // silently mean nothing.
        if (nextLimit < event.invitation.claimedCount) {
          return res.status(400).json({
            success: false,
            message: `${event.invitation.claimedCount} people have already claimed a spot. The limit can't be lower than that.`,
          })
        }
        event.invitation.attendeeLimit = nextLimit
      } else {
        return res
          .status(400)
          .json({ success: false, message: 'Attendee limit must be a whole number above zero' })
      }
    }
    event.startDate = nextStartDate
    event.endDate = nextEndDate
    if (event.eventType === 'invitation') {
      const windowResult = parseRegistrationWindow(
        registrationStartDate !== undefined ? registrationStartDate : event.registrationStartDate,
        registrationEndDate !== undefined ? registrationEndDate : event.registrationEndDate,
        nextEndDate
      )
      if ('error' in windowResult) {
        return res.status(400).json({ success: false, message: windowResult.error })
      }
      event.registrationStartDate = windowResult.start
      event.registrationEndDate = windowResult.end
    }
    if (tags) event.tags = tags
    if (checkInMode === 'multi-day' || checkInMode === 'single') {
      event.checkInMode = checkInMode
    }
    if (checkInsPerDay !== undefined) {
      if (!Number.isInteger(checkInsPerDay) || checkInsPerDay < 1) {
        return res.status(400).json({
          success: false,
          message: 'checkInsPerDay must be a whole number of 1 or more',
        })
      }
      event.checkInsPerDay = checkInsPerDay
    }
    if (merchEnabled !== undefined) {
      event.merchEnabled = merchEnabled
    }
    if (merchFulfillmentMode !== undefined) {
      if (!['pickup', 'ship', 'both'].includes(merchFulfillmentMode)) {
        return res.status(400).json({
          success: false,
          message: 'merchFulfillmentMode must be pickup, ship, or both',
        })
      }
      event.merchFulfillmentMode = merchFulfillmentMode as 'pickup' | 'ship' | 'both'
    }
    if (applicationRequired !== undefined) {
      event.applicationRequired = applicationRequired
      if (applicationRequired && applicationForm) {
        event.applicationForm = applicationForm
      }
    }

    await event.save()

    res.status(200).json({
      success: true,
      message: 'Event updated successfully',
      event,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/events/:eventId/unpublish
// @desc    Take a published event back to draft (hides from public)
// Requires: protect + organizer role
export const unpublishEvent: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.eventId)

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized to manage this event' })
    }

    if (event.status === 'draft') {
      return res.status(400).json({ success: false, message: 'Event is already a draft' })
    }

    event.status = 'draft'
    await event.save()

    res.status(200).json({ success: true, message: 'Event unpublished and hidden from public', event })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/events/:eventId
// @desc    Permanently delete an event — only allowed if 0 tickets sold
// Requires: protect + organizer role
export const deleteEvent: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.eventId)

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized to manage this event' })
    }

    const outcome = await deleteEventIfUncommitted(event._id)
    if (!outcome.ok) {
      return res.status(400).json({ success: false, message: outcome.message })
    }

    res.status(200).json({ success: true, message: 'Event deleted successfully' })
  } catch (error) {
    next(error)
  }
}

interface UpdateTierSalesWindowBody {
  salesStartDate?: string | null
  salesEndDate?: string | null
}

interface UpdateTierFieldsBody {
  name?: string
  description?: string
  price?: number
  totalQuantity?: number
  maxPerOrder?: number
  minPerOrder?: number
  perks?: string[]
  isEarlyBird?: boolean
  groupDiscounts?: { groupSize: number; discountPerPerson: number }[]
}

// @route   PATCH /api/events/:eventId/tiers/:tierId
// @desc    Update a ticket tier's sales window (start/end date) only —
//          deliberately NOT blocked by tickets-already-sold, since
//          extending or adjusting a sale's timing doesn't change any data
//          already snapshotted onto a buyer's existing ticket. Kept
//          separate from updateEvent, which blocks all edits once any
//          ticket has sold.
export const updateTicketTierSalesWindow: RequestHandler<
  { eventId: string; tierId: string },
  unknown,
  UpdateTierSalesWindowBody & UpdateTierFieldsBody
> = async (req, res, next) => {
  try {
    const { eventId, tierId } = req.params
    const {
      salesStartDate,
      salesEndDate,
      name,
      description,
      price,
      totalQuantity,
      maxPerOrder,
      minPerOrder,
      perks,
      isEarlyBird,
      groupDiscounts,
    } = req.body

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not have permission to edit this event' })
    }

    const tier = await TicketTier.findOne({ _id: tierId, event: eventId })
    if (!tier) {
      return res.status(404).json({ success: false, message: 'Ticket tier not found' })
    }

    const editingDetails = [
      name, description, price, totalQuantity, maxPerOrder,
      minPerOrder, perks, isEarlyBird, groupDiscounts,
    ].some((v) => v !== undefined)

    if (editingDetails) {
      const fail = (message: string) =>
        res.status(400).json({ success: false, message })

      if (event.status === 'cancelled' || event.status === 'completed') {
        return fail(`Cannot edit tiers on a ${event.status} event`)
      }

      const hasSales = tier.soldCount > 0

      if (name !== undefined) {
        if (!name.trim()) return fail('Tier name cannot be empty')
        tier.name = name.trim()
      }

      if (description !== undefined) {
        tier.description = description.trim()
      }

      const newPrice = price !== undefined ? price : tier.price
      if (price !== undefined) {
        if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
          return fail('Price cannot be negative')
        }
        if (hasSales && price !== tier.price) {
          return fail('Price cannot be changed once tickets in this tier have sold')
        }
        tier.price = price
        tier.isFree = price === 0
      }

      if (totalQuantity !== undefined) {
        if (!Number.isInteger(totalQuantity) || totalQuantity < 1) {
          return fail('Total quantity must be at least 1')
        }
        const committed = tier.soldCount + tier.heldCount
        if (totalQuantity < committed) {
          return fail(`Quantity cannot be below the ${committed} already sold or held`)
        }
        if (hasSales && totalQuantity < tier.totalQuantity) {
          return fail('Quantity can only be increased once tickets in this tier have sold')
        }
        tier.totalQuantity = totalQuantity
      }

      if (minPerOrder !== undefined || maxPerOrder !== undefined) {
        const newMin = minPerOrder !== undefined ? minPerOrder : tier.minPerOrder
        const newMax = maxPerOrder !== undefined ? maxPerOrder : tier.maxPerOrder
        if (!Number.isInteger(newMin) || !Number.isInteger(newMax) || newMin < 1 || newMax < newMin) {
          return fail('Per-order limits are invalid: minimum must be at least 1 and no more than the maximum')
        }
        tier.minPerOrder = newMin
        tier.maxPerOrder = newMax
      }

      if (perks !== undefined) {
        if (!Array.isArray(perks) || perks.some((p) => typeof p !== 'string')) {
          return fail('Perks must be an array of text')
        }
        tier.perks = perks.map((p) => p.trim()).filter(Boolean)
      }

      if (isEarlyBird !== undefined) {
        tier.isEarlyBird = !!isEarlyBird
      }

      if (groupDiscounts !== undefined) {
        if (!Array.isArray(groupDiscounts)) return fail('groupDiscounts must be an array')
        const seen = new Set<number>()
        for (const gd of groupDiscounts) {
          if (!ALLOWED_GROUP_SIZES.includes(gd.groupSize as (typeof ALLOWED_GROUP_SIZES)[number])) {
            return fail(`Group size must be one of ${ALLOWED_GROUP_SIZES.join(', ')}`)
          }
          if (seen.has(gd.groupSize)) {
            return fail(`Duplicate group size ${gd.groupSize} — each can only be configured once`)
          }
          seen.add(gd.groupSize)
          if (typeof gd.discountPerPerson !== 'number' || gd.discountPerPerson < 0) {
            return fail('Discount per person cannot be negative')
          }
        }
        if (hasSales) {
          const sig = (list: { groupSize: number; discountPerPerson: number }[]) =>
            [...list]
              .sort((a, b) => a.groupSize - b.groupSize)
              .map((g) => `${g.groupSize}:${g.discountPerPerson}`)
              .join('|')
          if (sig(groupDiscounts) !== sig(tier.groupDiscounts)) {
            return fail('Group discounts cannot be changed once tickets in this tier have sold')
          }
        }
        tier.groupDiscounts = groupDiscounts
      }

      if (tier.groupDiscounts.some((g) => g.discountPerPerson > newPrice)) {
        return fail('Discount per person cannot exceed the base ticket price')
      }
    }

    if (salesStartDate !== undefined) {
      tier.salesStartDate = salesStartDate ? new Date(salesStartDate) : null
    }
    if (salesEndDate !== undefined) {
      tier.salesEndDate = salesEndDate ? new Date(salesEndDate) : null
    }

    if (tier.salesStartDate && tier.salesEndDate && tier.salesEndDate <= tier.salesStartDate) {
      return res.status(400).json({ success: false, message: 'Sales end date must be after the start date' })
    }

    await tier.save()

    res.status(200).json({ success: true, message: 'Tier updated', tier })
  } catch (error) {
    next(error)
  }
}
