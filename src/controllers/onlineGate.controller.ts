import type { RequestHandler } from 'express'
import { Types } from 'mongoose'
import Event from '../models/Event'
import OnlineAdmission from '../models/OnlineAdmission'
import Ticket from '../models/Ticket'
import {
  SESSION_STALE_MS,
  claimAdmissionSession,
  heartbeatAdmissionSession,
  releaseAdmissionSession,
} from '../services/onlineGate.service'

// The join page unlocks shortly before the event so attendees can settle in,
// and closes when the event ends.
const JOIN_OPENS_MS_BEFORE = 30 * 60 * 1000

const REJECTION_MESSAGES: Record<string, string> = {
  'not-found': "That code isn't recognised for this event",
  revoked: 'This seat has been cancelled by the organizer',
  'not-your-seat': 'This seat belongs to a different email address',
  'wrong-holder': 'This seat is already registered to someone else',
  'in-use': 'This seat is already in the meeting on another device',
}

interface JoinBody {
  accessCode?: string
  accessToken?: string
  deviceHash?: string
}

/**
 * Claims a seat and hands back a one-time path that redirects into the
 * meeting. The meeting URL itself is never returned as data.
 */
export const joinOnlineEvent: RequestHandler<{ eventId: string }, unknown, JoinBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const { accessCode, accessToken, deviceHash } = req.body

    if (!accessCode && !accessToken) {
      return res.status(400).json({ success: false, message: 'Enter your access code' })
    }

    const isObjectId = /^[0-9a-fA-F]{24}$/.test(eventId)
    const event = await (isObjectId
      ? Event.findById(eventId)
      : Event.findOne({ slug: eventId })
    ).select('+onlineLink')

    if (!event || event.status !== 'published' || !event.isOnline) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (!event.onlineLink) {
      return res
        .status(409)
        .json({ success: false, message: 'The organizer has not set the meeting link yet' })
    }

    const now = Date.now()
    if (now < event.startDate.getTime() - JOIN_OPENS_MS_BEFORE) {
      return res.status(409).json({
        success: false,
        message: 'The meeting room opens 30 minutes before the event starts',
      })
    }

    if (now > event.endDate.getTime()) {
      return res.status(409).json({ success: false, message: 'This event has ended' })
    }

    const user = req.user!
    const result = await claimAdmissionSession({
      eventId: event._id,
      accessCode,
      accessToken,
      userId: user._id,
      userEmail: user.email,
      userName: user.fullName,
      deviceHash: deviceHash ?? null,
    })

    if (!result.ok) {
      const status = result.reason === 'not-found' ? 404 : 409
      return res.status(status).json({
        success: false,
        reason: result.reason,
        lastSeenAt: result.lastSeenAt ?? null,
        message: REJECTION_MESSAGES[result.reason],
      })
    }

    // A path on our own domain, not the meeting URL. The browser navigates to
    // it and gets a redirect, so the link never exists as readable data.
    res.status(200).json({
      success: true,
      admissionId: result.admission._id,
      sessionToken: result.sessionToken,
      seatIndex: result.admission.seatIndex,
      openPath: `/api/live/open/${result.admission._id}?s=${result.sessionToken}`,
      heartbeatMs: Math.floor(SESSION_STALE_MS / 3),
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Top-level navigation target. Can't carry an Authorization header, so the
 * freshly issued session token is the credential — and it's only accepted
 * while the heartbeat it set is still fresh.
 */
export const openMeeting: RequestHandler<
  { admissionId: string },
  unknown,
  unknown,
  { s?: string }
> = async (req, res, next) => {
  try {
    const { admissionId } = req.params
    const sessionToken = req.query.s

    if (!Types.ObjectId.isValid(admissionId) || !sessionToken) {
      return res.status(400).send('Invalid join link')
    }

    const admission = await OnlineAdmission.findOne({
      _id: admissionId,
      sessionToken,
      status: { $ne: 'revoked' },
    }).select('+sessionToken')

    if (!admission || !admission.lastHeartbeatAt) {
      return res.status(403).send('This join link is no longer valid')
    }

    if (Date.now() - admission.lastHeartbeatAt.getTime() > SESSION_STALE_MS) {
      return res.status(403).send('This join link has expired — please rejoin')
    }

    const event = await Event.findById(admission.event).select('+onlineLink')
    if (!event?.onlineLink) {
      return res.status(409).send('The organizer has not set the meeting link yet')
    }

    return res.redirect(302, event.onlineLink)
  } catch (error) {
    next(error)
  }
}

export const heartbeat: RequestHandler<{ admissionId: string }, unknown, { sessionToken?: string }> =
  async (req, res, next) => {
    try {
      const { admissionId } = req.params
      const { sessionToken } = req.body

      if (!Types.ObjectId.isValid(admissionId) || !sessionToken) {
        return res.status(400).json({ success: false, message: 'Invalid session' })
      }

      const alive = await heartbeatAdmissionSession(new Types.ObjectId(admissionId), sessionToken)
      res.status(200).json({ success: true, alive })
    } catch (error) {
      next(error)
    }
  }

/**
 * The seats on a ticket, for the buyer. A "Group of 5" shows five codes here —
 * the buyer hands four of them out and keeps one.
 */
export const getTicketSeats: RequestHandler<{ ticketCode: string }> = async (req, res, next) => {
  try {
    const ticket = await Ticket.findOne({ ticketCode: req.params.ticketCode })

    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found' })
    }

    // Only the buyer sees the codes. Bulk-issued tickets have no buyer — those
    // codes reach attendees by email instead.
    if (!ticket.buyer || ticket.buyer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not your ticket' })
    }

    const seats = await OnlineAdmission.find({ ticket: ticket._id }).sort({ seatIndex: 1 })

    res.status(200).json({
      success: true,
      seats: seats.map((seat) => ({
        seatIndex: seat.seatIndex,
        accessCode: seat.accessCode,
        status: seat.status,
        intendedEmail: seat.intendedEmail,
        holderName: seat.holderName,
        holderEmail: seat.holderEmail,
      })),
    })
  } catch (error) {
    next(error)
  }
}

/**
 * The organizer's live roster: who holds each seat, and who is in the meeting
 * right now. Anyone in the meeting who isn't on this list got in some other
 * way and can be removed by the host.
 */
export const getEventRoster: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.eventId).select('+onlineLink')

    if (!event || !event.isOnline) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    const isOwner = event.organizer.toString() === req.user!._id.toString()
    if (!isOwner && req.user!.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Not your event' })
    }

    const seats = await OnlineAdmission.find({ event: event._id }).sort({ seatIndex: 1 })
    const liveAfter = Date.now() - SESSION_STALE_MS

    const rows = seats.map((seat) => ({
      admissionId: seat._id,
      seatIndex: seat.seatIndex,
      accessCode: seat.accessCode,
      status: seat.status,
      holderName: seat.holderName,
      holderEmail: seat.holderEmail ?? seat.intendedEmail,
      inMeeting: !!seat.lastHeartbeatAt && seat.lastHeartbeatAt.getTime() > liveAfter,
      lastSeenAt: seat.lastHeartbeatAt,
      joinCount: seat.joinCount,
      joinDays: seat.joinDays,
    }))

    res.status(200).json({
      success: true,
      meetingLink: event.onlineLink,
      total: rows.length,
      inMeeting: rows.filter((r) => r.inMeeting).length,
      claimed: rows.filter((r) => r.status === 'claimed').length,
      seats: rows,
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Replaces the meeting link mid-event and ends every live session, so the next
 * thing each attendee opens is the new link. Anyone who leaked the old URL is
 * cut off, and no legitimate attendee loses their seat — they just click Join
 * again. This is what makes a pasted meeting link recoverable.
 */
export const rotateMeetingLink: RequestHandler<
  { eventId: string },
  unknown,
  { onlineLink?: string }
> = async (req, res, next) => {
  try {
    const link = req.body.onlineLink?.trim()

    if (!link || !/^https?:\/\//i.test(link)) {
      return res.status(400).json({ success: false, message: 'Enter a valid meeting link' })
    }

    const event = await Event.findById(req.params.eventId).select('+onlineLink')

    if (!event || !event.isOnline) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    const isOwner = event.organizer.toString() === req.user!._id.toString()
    if (!isOwner && req.user!.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Not your event' })
    }

    event.onlineLink = link
    await event.save()

    const ended = await OnlineAdmission.updateMany(
      { event: event._id },
      { $set: { sessionToken: null, sessionStartedAt: null, lastHeartbeatAt: null } }
    )

    res.status(200).json({ success: true, sessionsEnded: ended.modifiedCount })
  } catch (error) {
    next(error)
  }
}

export const leaveMeeting: RequestHandler<
  { admissionId: string },
  unknown,
  { sessionToken?: string }
> = async (req, res, next) => {
  try {
    const { admissionId } = req.params
    const { sessionToken } = req.body

    if (!Types.ObjectId.isValid(admissionId) || !sessionToken) {
      return res.status(400).json({ success: false, message: 'Invalid session' })
    }

    await releaseAdmissionSession(new Types.ObjectId(admissionId), sessionToken)
    res.status(200).json({ success: true })
  } catch (error) {
    next(error)
  }
}