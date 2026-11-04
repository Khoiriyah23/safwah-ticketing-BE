import { Router } from 'express'
import { protect } from '../middleware/auth.middleware'
import Event from '../models/Event'
import Ticket from '../models/Ticket'
import { cleanCheckoutFields, cleanPostPurchaseUrl } from '../utils/checkoutExtras'

const router = Router()

// Checkout extras (buyer questions and the after-booking link) have their
// own endpoints on purpose:
//  - the link is private to the organizer and to people who booked, so it is
//    never part of the public event data;
//  - organizers must be able to change it after tickets are sold (for
//    example when a WhatsApp group is full), which the main edit blocks.

type AuthUser = { _id: unknown; role?: string }

const isOwnerOrAdmin = (user: AuthUser | undefined, organizerId: unknown): boolean =>
  !!user && (user.role === 'admin' || String(user._id) === String(organizerId))

const OBJECT_ID = /^[0-9a-fA-F]{24}$/

// @route   GET /api/event-extras/:eventId
// @desc    Organizer only: the event's checkout questions and after-booking link
router.get('/:eventId', protect, async (req, res, next) => {
  try {
    const eventId = String(req.params.eventId)
    if (!OBJECT_ID.test(eventId)) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    const event = await Event.findById(eventId)
    if (!event) return res.status(404).json({ success: false, message: 'Event not found' })

    const user = (req as unknown as { user?: AuthUser }).user
    if (!isOwnerOrAdmin(user, event.organizer)) {
      return res.status(403).json({ success: false, message: 'Not allowed' })
    }

    res.status(200).json({
      success: true,
      checkoutFields: event.checkoutFields ?? [],
      postPurchaseUrl: event.postPurchaseUrl ?? null,
    })
  } catch (error) {
    next(error)
  }
})

// @route   PATCH /api/event-extras/:eventId
// @desc    Organizer only: update checkout questions and/or the after-booking link
router.patch('/:eventId', protect, async (req, res, next) => {
  try {
    const eventId = String(req.params.eventId)
    if (!OBJECT_ID.test(eventId)) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    const event = await Event.findById(eventId)
    if (!event) return res.status(404).json({ success: false, message: 'Event not found' })

    const user = (req as unknown as { user?: AuthUser }).user
    if (!isOwnerOrAdmin(user, event.organizer)) {
      return res.status(403).json({ success: false, message: 'Not allowed' })
    }

    const body = (req.body ?? {}) as { checkoutFields?: unknown; postPurchaseUrl?: unknown }

    if (body.checkoutFields !== undefined) {
      const result = cleanCheckoutFields(body.checkoutFields)
      if ('error' in result) {
        return res.status(400).json({ success: false, message: result.error })
      }
      event.checkoutFields = result.fields
    }

    if (body.postPurchaseUrl !== undefined) {
      const result = cleanPostPurchaseUrl(body.postPurchaseUrl)
      if ('error' in result) {
        return res.status(400).json({ success: false, message: result.error })
      }
      event.postPurchaseUrl = result.url
    }

    await event.save()

    res.status(200).json({
      success: true,
      message: 'Checkout extras updated',
      checkoutFields: event.checkoutFields,
      postPurchaseUrl: event.postPurchaseUrl,
    })
  } catch (error) {
    next(error)
  }
})

// @route   GET /api/event-extras/by-ticket/:ticketCode/join-link
// @desc    For the person who holds the ticket: the organizer's after-booking
//          link (for example a WhatsApp group), or null when there is none.
//          Anyone else is refused, so the link is never public.
router.get('/by-ticket/:ticketCode/join-link', protect, async (req, res, next) => {
  try {
    const ticketCode = String(req.params.ticketCode)
    const ticket = await Ticket.findOne({ ticketCode }).select('event buyer')
    const user = (req as unknown as { user?: AuthUser }).user
    if (!ticket || !user || String(ticket.buyer) !== String(user._id)) {
      return res.status(403).json({ success: false, message: 'Not allowed' })
    }
    const event = await Event.findById(ticket.event).select('postPurchaseUrl')
    res.status(200).json({ success: true, url: event?.postPurchaseUrl ?? null })
  } catch (error) {
    next(error)
  }
})

export default router
