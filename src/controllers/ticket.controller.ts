import type { RequestHandler } from 'express'
import Ticket from '../models/Ticket'
import Event from '../models/Event'
import EventScanner from '../models/EventScanner'
import { isScanningActive } from '../utils/scanAccess'
import Attendance from '../models/Attendance'
import { watDateString } from '../utils/date'

interface CheckInBody {
  ticketCode?: string
  eventId?: string
}

// @route   POST /api/tickets/check-in
// @desc    Validate and check in a ticket at the event gate.
//          Called by the organizer's phone camera after scanning the QR code.
//          Only the event organizer or an admin can check in tickets.
// Requires: protect middleware (req.user must exist)
//
// Body shape:
// { ticketCode: "uuid-from-qr-code", eventId: "..." }
export const checkIn: RequestHandler<unknown, unknown, CheckInBody> = async (req, res, next) => {
  try {
    const { ticketCode, eventId } = req.body
    const user = req.user!

    if (!ticketCode || !eventId) {
      return res.status(400).json({
        success: false,
        message: 'ticketCode and eventId are required',
      })
    }

    // Step 1 — confirm the event exists and that this user is the organizer
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found',
      })
    }

        const isOrganizer = event.organizer.toString() === user._id.toString()
    const isAdmin = user.role === 'admin'
    let isAuthorizedScanner = false
    if (!isOrganizer && !isAdmin) {
      const scannerRecord = await EventScanner.findOne({ event: eventId, user: user._id })
      isAuthorizedScanner = !!scannerRecord && isScanningActive(event)
    }
    if (!isOrganizer && !isAdmin && !isAuthorizedScanner) {
      return res.status(403).json({
        success: false,
        valid: false,
        message: 'You are not authorized to check in tickets for this event',
      })
    }

    // Step 2 — look up the ticket by its code (fast — indexed)
    const ticket = await Ticket.findOne({ ticketCode })

    if (!ticket) {
      return res.status(404).json({
        success: false,
        valid: false,
        message: 'Invalid ticket — QR code not found',
      })
    }

    // Step 3 — confirm this ticket is for the right event
    if (ticket.event.toString() !== eventId) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: 'This ticket is for a different event',
      })
    }

    // Step 4 — check the ticket status
    if (ticket.status === 'cancelled' || ticket.status === 'refunded') {
      return res.status(400).json({
        success: false,
        valid: false,
        message: 'This ticket has been ' + ticket.status,
      })
    }

    // Step 4b — multi-day events never mark the ticket "used"; each
    // calendar day is tracked separately via Attendance instead.
    if (event.checkInMode === 'multi-day') {
      const today = new Date()
      const startOfEventDay = new Date(event.startDate)
      startOfEventDay.setHours(0, 0, 0, 0)
      const endOfEventDay = new Date(event.endDate)
      endOfEventDay.setHours(23, 59, 59, 999)

      if (today < startOfEventDay || today > endOfEventDay) {
        return res.status(400).json({
          success: false,
          valid: false,
          message: 'Check-in is only allowed during the event\'s scheduled dates',
        })
      }

      const checkInDay = watDateString(today) // "YYYY-MM-DD" in WAT, not UTC

      const startDayStr = watDateString(event.startDate)
      const dayNumber =
        Math.round(
          (new Date(`${checkInDay}T00:00:00`).getTime() -
            new Date(`${startDayStr}T00:00:00`).getTime()) /
            (1000 * 60 * 60 * 24)
        ) + 1

      const checkInsAllowed = event.checkInsPerDay || 1
      let attendanceCreated = false

      for (let attempt = 0; attempt < 2 && !attendanceCreated; attempt++) {
        const todaysCount = await Attendance.countDocuments({ ticket: ticket._id, checkInDay })

        if (todaysCount >= checkInsAllowed) {
          return res.status(409).json({
            success: false,
            valid: false,
            alreadyUsed: true,
            buyer: ticket.buyerSnapshot,
            tier: ticket.tierSnapshot.name,
            event: ticket.eventSnapshot.title,
            groupSize: ticket.tierSnapshot.groupSize || 1,
            message:
              checkInsAllowed === 1
                ? 'Already checked in today'
                : `Already checked in for all sessions today (${todaysCount}/${checkInsAllowed} used)`,
          })
        }

        try {
          await Attendance.create({
            ticket: ticket._id,
            event: event._id,
            checkInDay,
            sessionNumber: todaysCount + 1,
            scannedBy: user._id,
          })
          attendanceCreated = true
        } catch (err) {
          // Duplicate key = another scanner grabbed this exact session
          // slot a moment ago — the unique index on
          // (ticket, checkInDay, sessionNumber) enforces this atomically.
          // Loop re-counts and retries once before giving up.
          if ((err as { code?: number }).code !== 11000) throw err
          if (attempt === 1) {
            return res.status(409).json({
              success: false,
              valid: false,
              alreadyUsed: true,
              buyer: ticket.buyerSnapshot,
              tier: ticket.tierSnapshot.name,
              event: ticket.eventSnapshot.title,
              groupSize: ticket.tierSnapshot.groupSize || 1,
              message: 'Already checked in for all sessions today',
            })
          }
        }
      }

      return res.status(200).json({
        success: true,
        valid: true,
        message: 'Valid ticket — Welcome!',
        ticket: {
          ticketCode: ticket.ticketCode,
          buyer: ticket.buyerSnapshot,
          tier: ticket.tierSnapshot.name,
          groupSize: ticket.tierSnapshot.groupSize || 1,
          event: ticket.eventSnapshot.title,
          checkedInAt: new Date(),
          dayNumber,
        },
      })
    }

    // Step 5 — most important check: has this ticket already been scanned?
    if (ticket.isCheckedIn) {
      return res.status(409).json({
        success: false,
        valid: false,
        alreadyUsed: true,
        message: 'Ticket already used',
        // repeat-scan details so the usher can compare the person in front of them
        event: ticket.eventSnapshot.title,
        groupSize: ticket.tierSnapshot.groupSize || 1,
        checkedInAt: ticket.checkedInAt,
        buyer: ticket.buyerSnapshot,
        tier: ticket.tierSnapshot.name,
      })
    }

    // Step 6 — atomically mark as checked in
    // Same pattern as checkout: the condition + update happen in one operation
    // so two simultaneous scans of the same QR at different gates can't both succeed
    const checkedIn = await Ticket.findOneAndUpdate(
      { _id: ticket._id, isCheckedIn: false },
      {
        isCheckedIn: true,
        checkedInAt: new Date(),
        checkedInBy: user._id,
        status: 'used',
      },
      { new: true }
    )

    if (!checkedIn) {
      return res.status(409).json({
        success: false,
        valid: false,
        alreadyUsed: true,
        buyer: ticket.buyerSnapshot,
        tier: ticket.tierSnapshot.name,
        event: ticket.eventSnapshot.title,
        groupSize: ticket.tierSnapshot.groupSize || 1,
        message: 'Ticket was just used at another gate',
      })
    }

    res.status(200).json({
      success: true,
      valid: true,
      message: 'Valid ticket — Welcome!',
      ticket: {
        ticketCode: checkedIn.ticketCode,
        buyer: checkedIn.buyerSnapshot,
        tier: checkedIn.tierSnapshot.name,
        groupSize: checkedIn.tierSnapshot.groupSize || 1,
        event: checkedIn.eventSnapshot.title,
        checkedInAt: checkedIn.checkedInAt,
      },
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/tickets/my-tickets
// @desc    Get all tickets for the logged-in buyer
// Requires: protect middleware (req.user must exist)
export const getMyTickets: RequestHandler = async (req, res, next) => {
  try {
    const tickets = await Ticket.find({ buyer: req.user!._id })
      .select('-qrCodeUrl') // omit the heavy base64 QR data in list view
      .sort({ createdAt: -1 })

    res.status(200).json({
      success: true,
      count: tickets.length,
      tickets,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/tickets/:ticketCode
// @desc    Get a single ticket by its code — includes QR code for display
// Requires: protect middleware (req.user must exist)
export const getTicketByCode: RequestHandler<{ ticketCode: string }> = async (req, res, next) => {
  try {
    const { ticketCode } = req.params

    const ticket = await Ticket.findOne({ ticketCode })

    if (!ticket) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found',
      })
    }

    const isBuyer = ticket.buyer !== null && ticket.buyer.toString() === req.user!._id.toString()
    const isAdmin = req.user!.role === 'admin'

    if (!isBuyer && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this ticket',
      })
    }

    res.status(200).json({
      success: true,
      ticket,
    })
  } catch (error) {
    next(error)
  }
}
