const crypto = require('crypto')
const Event = require('../models/Event')
const Ticket = require('../models/Ticket')
const paystackService = require('../services/paystack.service')
const qrcodeService = require('../services/qrcode.service')
const emailService = require('../services/email.service')
const { INVITATION_PACKAGES, BUFFER_CAPACITY, getPackageByGuests } = require('../config/invitationPackages')

// @route   GET /api/invitations/packages
// @desc    Public — list the fixed guest packages available for purchase
const listPackages = async (req, res, next) => {
  try {
    const packages = INVITATION_PACKAGES.map((pkg) => ({
      guests: pkg.guests,
      pricePerGuest: pkg.pricePerGuest,
      totalCostKobo: pkg.guests * pkg.pricePerGuest,
      effectiveCapacity: pkg.guests + BUFFER_CAPACITY, // includes the free buffer
    }))

    res.status(200).json({ success: true, bufferCapacity: BUFFER_CAPACITY, packages })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/invitations/:eventId/purchase-package
// @desc    Organizer buys (or tops up) guest capacity for an Invitation Event.
//          Payment goes 100% to Safwah's main account — no subaccount split,
//          since this isn't a ticket sale, it's the organizer paying us
//          directly for platform capacity.
// Requires: protect middleware (req.user must exist)
//
// Body shape: { guests: 200 }
const purchasePackage = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const { guests } = req.body

    // Step 1 — confirm the event exists, belongs to this organizer, and is an invitation event
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user._id.toString()) {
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

    // Step 2 — validate the requested package against our fixed list
    const pkg = getPackageByGuests(guests)

    if (!pkg) {
      return res.status(400).json({
        success: false,
        message: `Invalid package. Choose from: ${INVITATION_PACKAGES.map((p) => p.guests).join(', ')} guests`,
      })
    }

    // Step 3 — initialize payment with Paystack, 100% to our main account
    // Reference prefix "safwah_pkg_" lets the shared webhook tell this
    // apart from a regular ticket-order payment.
    const reference = `safwah_pkg_${event._id}_${crypto.randomBytes(4).toString('hex')}`

    const transaction = await paystackService.initializeDirectTransaction({
      email: req.user.email,
      amountKobo: pkg.totalCostKobo,
      reference,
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
    if (error.response?.data?.message) {
      return res.status(400).json({ success: false, message: error.response.data.message })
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
const claimInvitation = async (req, res, next) => {
  try {
    const { eventId } = req.params

    // Step 1 — confirm the event exists, is published, and is an invitation event
    const event = await Event.findById(eventId)

    if (!event || event.status !== 'published') {
      return res.status(404).json({
        success: false,
        message: 'Event not found or not currently open for RSVPs',
      })
    }

    if (event.eventType !== 'invitation') {
      return res.status(400).json({
        success: false,
        message: 'This event does not use invitation RSVPs',
      })
    }

    if (new Date(event.endDate) < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'This event has already ended',
      })
    }

    // Step 2 — prevent the same person claiming twice for the same event
    const existing = await Ticket.findOne({ event: eventId, buyer: req.user._id })

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'You have already claimed an invitation for this event',
        ticketCode: existing.ticketCode,
      })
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
            { $add: ['$invitation.totalCapacity', '$invitation.bufferCapacity'] },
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
      buyer: req.user._id,
      ticketType: 'invitation',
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
        fullName: req.user.fullName,
        email: req.user.email,
        phone: req.user.phone,
      },
    })

    // Step 5 — generate QR code
    const qrCodeUrl = await qrcodeService.generateQrCode(ticket.ticketCode)
    ticket.qrCodeUrl = qrCodeUrl
    await ticket.save()

    // Step 6 — email the invitation (best-effort, doesn't fail the request)
    try {
      await emailService.sendTicketEmail({ order: null, tickets: [ticket] })
      ticket.emailSentAt = new Date()
      await ticket.save()
    } catch (emailError) {
      console.error(`Failed to send invitation email for ticket ${ticket._id}:`, emailError.message)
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

module.exports = { listPackages, purchasePackage, claimInvitation }