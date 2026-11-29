import { registrationWindowState } from '../utils/registrationWindow'
import { cleanCheckoutAnswers } from '../utils/checkoutAnswers'
import crypto from 'crypto'
import type { RequestHandler } from 'express'
import Event from '../models/Event'
import Ticket from '../models/Ticket'
import * as paystackService from '../services/paystack.service'
import { env } from '../config/env'
import * as qrcodeService from '../services/qrcode.service'
import * as emailService from '../services/email.service'
import { createAdmissionsForTicket } from '../services/onlineAdmission.service'
import GuestPackage from '../models/GuestPackage'
import EventApplication from '../models/EventApplication'
import { fulfillGuestPackage } from './order.controller'

// Free extra guests granted per package purchase, on top of the paid guest count.
const BUFFER_CAPACITY = 10

// @route   GET /api/invitations/packages?type=standard|application
// @desc    Public — list the fixed guest packagesavailable for purchase.
//          type defaults to 'standard' if omitted or invalid.
export const listPackages: RequestHandler<unknown, unknown, unknown, { type?: string }> = async (
  req,
  res,
  next
) => {
  try {
    const safeType = req.query.type === 'application' ? 'application' : 'standard'
    const docs = await GuestPackage.find({ isActive: true, type: safeType }).sort({ guests: 1 })
    const packages = docs.map((pkg) => ({
      guests: pkg.guests,
      pricePerGuest: Math.round(pkg.priceKobo / pkg.guests),
      totalCostKobo: pkg.priceKobo,
      effectiveCapacity: pkg.guests + BUFFER_CAPACITY, // includes the free buffer
    }))

    res.status(200).json({ success: true, bufferCapacity: BUFFER_CAPACITY, packages })
  } catch (error) {
    next(error)
  }
}

interface PurchasePackageBody {
  guests?: number
}

// @route   POST /api/invitations/:eventId/purchase-package
// @desc    Organizer buys (or tops up) guest capacity for an Invitation Event.
//          Payment goes 100% to Safwah's main account — no subaccount split,
//          since this isn't a ticket sale, it's the organizer paying us
//          directly for platform capacity.
// Requires: protect middleware (req.user must exist)
//
// Body shape: { guests: 200 }
export const purchasePackage: RequestHandler<{ eventId: string }, unknown, PurchasePackageBody> =
  async (req, res, next) => {
    try {
      const { eventId } = req.params
      const { guests } = req.body
      const user = req.user!

      // Step 1 — confirm the event exists, belongs to this organizer, and is an invitation event
      const event = await Event.findById(eventId)

      if (!event) {
        return res.status(404).json({ success: false, message: 'Event not found' })
      }

      if (event.organizer.toString() !== user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'You do not have permission to modify this event',
        })
      }

      if (event.eventType !== 'invitation') {
        return res.status(400).json({
          success: false,
          message: 'This event is not an Invitation Event',
        })
      }

      // Step 2 — validate the requested package against the admin-managed list
           const packageType = event.applicationRequired ? 'application' : 'standard'
      const pkgDoc =
        typeof guests === 'number'
          ? await GuestPackage.findOne({ guests, isActive: true, type: packageType })
          : null

      if (!pkgDoc) {
        const available = await GuestPackage.find({ isActive: true, type: packageType }).sort({ guests: 1 })
        return res.status(400).json({
          success: false,
          message: `Invalid package. Choose from: ${available.map((p) => p.guests).join(', ')} guests`,
        })
      }

      const pkg = {
        guests: pkgDoc.guests,
        pricePerGuest: Math.round(pkgDoc.priceKobo / pkgDoc.guests),
        totalCostKobo: pkgDoc.priceKobo,
      }

      // Step 3 — initialize payment with Paystack, 100% to our main account
      // Reference prefix "safwah_pkg_" lets the shared webhook tell this
      // apart from a regular ticket-order payment.
      const reference = `safwah_pkg_${event._id}_${crypto.randomBytes(4).toString('hex')}`

      const transaction = await paystackService.initializeDirectTransaction({
        email: user.email,
        amountKobo: pkg.totalCostKobo,
        reference,
        callbackUrl: `${env.frontendUrl}/organizer/events/${event._id}/package-verify`,
        metadata: {
          type: 'invitation_package',
          eventId: event._id.toString(),
          guests: pkg.guests,
          pricePerGuest: pkg.pricePerGuest,
        },
      })

      res.status(200).json({
        success: true,
        message: 'Package payment initialized. Redirect to authorizationUrl to complete payment.',
        authorizationUrl: transaction.authorization_url,
        reference,
        package: pkg,
      })
    } catch (error) {
      const paystackMessage =
        typeof error === 'object' && error !== null
          ? (error as { response?: { data?: { message?: string } } }).response?.data?.message
          : undefined

      if (paystackMessage) {
        return res.status(400).json({ success: false, message: paystackMessage })
      }
      next(error)
    }
  }

// @route   POST /api/invitations/:eventId/claim
// @desc    Attendee claims a free ticket/RSVP for a published Invitation Event.
//          Atomic capacity check — same anti-overselling pattern as paid
//          ticket holds, just simpler since there's no payment step:
//          claim and confirm happen in a single atomic operation.
// Requires: protect middleware (req.user must exist)
export const claimInvitation: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const user = req.user!

    // Step 1 — confirm the event exists, is published, and is an invitation event
    const event = await Event.findById(eventId)

    if (!event || event.status !== 'published') {
      return res.status(404).json({
        success: false,
        message: 'Event not found or not currently open for RSVPs',
      })
    }

        if (event.eventType !== 'invitation'){
      return res.status(400).json({
        success: false,
        message: 'This event does not useinvitation RSVPs',
      })
    }

    if (event.applicationRequired) {
      const application = await EventApplication.findOne({ event: eventId, applicant: user._id })
      if (!application || application.status !== 'approved') {
        return res.status(403).json({
          success: false,
          message: 'You must apply and be approved before claiming a ticket for this event',
        })
      }
    }

    if (new Date(event.endDate) < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'This event has already ended',
      })
    }

    // Same rule as checkout: closed registration blocks new claimants, but
    // approved applicants on gated events can still claim.
    if (event.registrationClosed && !event.applicationRequired) {
      return res.status(403).json({
        success: false,
        message: 'Registration for this event is closed',
      })
    }

    // Optional claim window. On application-gated events the window governs
    // applying instead, so approved applicants can still claim.
    if (!event.applicationRequired) {
      const windowState = registrationWindowState(event, 'RSVPs')
      if (windowState.state !== 'open') {
        return res.status(403).json({ success: false, message: windowState.message })
      }
    }

    // Step 2 — prevent the same person claiming twice for the same event
    const existing = await Ticket.findOne({ event: eventId, buyer: user._id })

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'You have already claimed an invitation for this event',
        ticketCode: existing.ticketCode,
      })
    }

    // Step 2b — checkout extras: check the answers before a seat is taken.
    const answersResult = cleanCheckoutAnswers(
      event.checkoutFields,
      (req.body as unknown as { answers?: unknown } | undefined)?.answers
    )
    if ('error' in answersResult) {
      return res.status(400).json({ success: false, message: answersResult.error })
    }

    // Step 3 — THE ATOMIC CLAIM. Same philosophy as ticket holds: the
    // capacity check and the increment happen in ONE database operation,
    // so two people RSVPing in the same instant can never both succeed
    // past the limit. effectiveCapacity = totalCapacity + bufferCapacity.
    const claimedEvent = await Event.findOneAndUpdate(
      {
        _id: eventId,
                $expr: {
          $gt: [
            {
              // The organizer's own limit wins when they've set one, used
              // exactly as typed. Otherwise fall back to granted capacity plus
              // buffer, which is how every older event already behaves.
              $cond: [
                { $gt: [{ $ifNull: ['$invitation.attendeeLimit', 0] }, 0] },
                '$invitation.attendeeLimit',
                { $add: ['$invitation.totalCapacity', '$invitation.bufferCapacity'] },
              ],
            },
            '$invitation.claimedCount',
          ],
        },
      },
      { $inc: { 'invitation.claimedCount': 1 } },
      { new: true }
    )

    if (!claimedEvent) {
      return res.status(409).json({
        success: false,
        message: 'Sorry, this event has reached full capacity',
      })
    }

    // Step 4 — create the free ticket (no order, no tier — invitation type)
    const ticket = await Ticket.create({
      event: event._id,
      buyer: user._id,
      ticketType: 'invitation',
      checkoutAnswers: answersResult.answers,
      eventSnapshot: {
        title: event.title,
        startDate: event.startDate,
        endDate: event.endDate,
        venueName: event.venue?.name,
        venueAddress: event.venue?.address,
        city: event.venue?.city,
        coverImage: event.coverImage,
      },
      tierSnapshot: {
        name: 'Guest',
        price: 0,
        perks: [],
      },
      buyerSnapshot: {
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
      },
    })

    // Step 5 — generate QR code. Online events admit by access code, so there
    // is nothing to scan and no QR worth generating or uploading.
    if (!event.isOnline) {
      ticket.qrCodeUrl = await qrcodeService.generateQrCode(ticket.ticketCode)
      await ticket.save()
    }

    // Online events: one admission row per seat. No-op for physical events.
    await createAdmissionsForTicket({
      eventId: event._id,
      isOnline: event.isOnline,
      ticketId: ticket._id,
      groupSize: ticket.tierSnapshot.groupSize,
      buyerEmail: user.email,
    })

    // Step 6 — email the invitation (best-effort, doesn't fail the request)
    try {
      await emailService.sendTicketEmail({ order: null, tickets: [ticket], postPurchaseUrl: event.postPurchaseUrl })
      ticket.emailSentAt = new Date()
      await ticket.save()
    } catch (emailError) {
      const reason = emailError instanceof Error ? emailError.message : emailError
      console.error(`Failed to send invitation email for ticket ${ticket._id}:`, reason)
    }

    res.status(201).json({
      success: true,
      message: 'Invitation claimed successfully! Check your email for your QR code.',
      ticket,
    })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/invitations/:eventId/verify-package/:reference
// @desc    Called by the frontend immediately after the organizer returns
//          from Paystack checkout for a guest-capacity package purchase.
//          Verifies directly with Paystack and credits capacity right away,
//          instead of waiting on the webhook — same pattern as
//          verifyOrderPayment in order.controller.ts for ticket orders.
export const verifyPackagePayment: RequestHandler<{ eventId: string; reference: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId, reference } = req.params
    const user = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== user._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not have permission to view this event' })
    }

    const alreadyCredited = event.invitation.packageHistory.some(
      (entry) => entry.paystackReference === reference
    )
    if (alreadyCredited) {
      return res.status(200).json({
        success: true,
        status: 'paid',
        totalCapacity: event.invitation.totalCapacity,
      })
    }

    const verification = await paystackService.verifyTransaction(reference)

    if (verification.status !== 'success') {
      return res.status(200).json({ success: true, status: verification.status })
    }

    const guests = typeof verification.metadata?.guests === 'number' ? verification.metadata.guests : 0
    if (guests <= 0) {
      console.error(`verifyPackagePayment for ${reference} missing valid guests in metadata`)
      return res.status(400).json({ success: false, message: 'Missing guest count in payment metadata' })
    }

    const result = await fulfillGuestPackage(eventId, {
      reference,
      guests,
      totalCostKobo: verification.amount,
      purchasedAt:
        typeof verification.paid_at === 'string' ? new Date(verification.paid_at) : new Date(),
    })

    res.status(200).json({
      success: true,
      status: 'paid',
      message: result.message,
      totalCapacity: result.totalCapacity,
    })
  } catch (error) {
    next(error)
  }
}
