import type { RequestHandler } from 'express'
import crypto from 'crypto'
import Event from '../models/Event'
import EventScanner from '../models/EventScanner'
import Ticket from '../models/Ticket'
import User from '../models/User'
import Attendance from '../models/Attendance'
import { watDateString } from '../utils/date'
import * as emailService from '../services/email.service'
import { SCAN_GRACE_MS, isScanningActive } from '../utils/scanAccess'

// Shared check: can this user scan/view check-in data for this event?
// True for the event's organizer, any admin, or anyone with an
// EventScanner record for this specific event.
export const canAccessEventScanning = async (
  eventId: string,
  user: { _id: unknown; role: string }
): Promise<boolean> => {
  const event = await Event.findById(eventId)
  if (!event) return false

  if (user.role === 'admin') return true
  if (event.organizer.toString() === String(user._id)) return true

  const scannerRecord = await EventScanner.findOne({ event: eventId, user: user._id })
  return !!scannerRecord && isScanningActive(event)
}

interface InviteScannerBody {
  email?: string
  fullName?: string
}

// @route   POST /api/organizers/events/:eventId/scanners
// @desc    Authorize someone to scan tickets for this event. If the email
//          already has a Safwah account, just links them. Otherwise creates
//          a new scanner-role account and emails a set-password link.
// Requires: protect middleware, organizer must own the event
export const inviteScanner: RequestHandler<{ eventId: string }, unknown, InviteScannerBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const { email, fullName } = req.body
    const organizer = req.user!

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' })
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to manage scanners for this event',
      })
    }

    // Look up (but don't yet create) the target user, so we can tell
    // whether this is a re-invite of someone already authorized for this
    // event — that's a no-op and must never be blocked by the cap below.
    let scannerUser = await User.findOne({ email: email.toLowerCase() }).select('+passwordResetToken')
    let isNewAccount = false

    const alreadyAuthorized = scannerUser
      ? await EventScanner.exists({ event: eventId, user: scannerUser._id })
      : null

    // Cap per event — keeps door-staff lists manageable. Only enforced
    // when this invite would actually consume a new slot.
    if (!alreadyAuthorized) {
      const existingCount = await EventScanner.countDocuments({ event: eventId })
      if (existingCount >= 10) {
        return res.status(400).json({
          success: false,
          message: 'This event already has the maximum of 10 authorized scanners',
        })
      }
    }

    if (!scannerUser) {
      if (!fullName) {
        return res.status(400).json({
          success: false,
          message: 'Full name is required when inviting someone without an existing account',
        })
      }

      // Random unusable password — they set their own via the emailed link
      const tempPassword = crypto.randomBytes(24).toString('hex')
      scannerUser = await User.create({
        fullName,
        email: email.toLowerCase(),
        password: tempPassword,
        role: 'scanner',
      })
      isNewAccount = true
    }

    await EventScanner.findOneAndUpdate(
      { event: eventId, user: scannerUser._id },
      { event: eventId, user: scannerUser._id, addedBy: organizer._id },
      { upsert: true, new: true }
    )

    const needsSetPassword =
      isNewAccount || (scannerUser.role === 'scanner' && !!scannerUser.passwordResetToken)

    if (needsSetPassword) {
      // Reuses the passwordReset fields as a "set your first password"
      // token — same mechanism, just the first use rather than a reset
      const rawToken = crypto.randomBytes(32).toString('hex')
      scannerUser.passwordResetToken = crypto.createHash('sha256').update(rawToken).digest('hex')
      scannerUser.passwordResetExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      await scannerUser.save()

      emailService
        .sendScannerInviteEmail({ scanner: scannerUser, event, eventId: eventId as string, setPasswordToken: rawToken })
        .catch((err) => console.error(`Failed to send scanner invite email for ${scannerUser!._id}`, err))
    } else {
      emailService
        .sendScannerAddedEmail({ scanner: scannerUser, event, eventId: eventId as string })
        .catch((err) => console.error(`Failed to send scanner-added email for ${scannerUser!._id}`, err))
    }

    res.status(201).json({
      success: true,
      message: needsSetPassword
        ? 'Scanner invited — they will receive an email to set their password'
        : 'Scanner access granted',
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/scanners
export const listScanners: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view scanners for this event',
      })
    }

    const scanners = await EventScanner.find({ event: eventId }).populate('user', 'fullName email')
    res.status(200).json({ success: true, scanners })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/organizers/events/:eventId/scanners/:scannerId
// :scannerId is the EventScanner document's own _id, not the user's id.
export const revokeScanner: RequestHandler<{ eventId: string; scannerId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId, scannerId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to manage scanners for this event',
      })
    }

    const deleted = await EventScanner.findOneAndDelete({ _id: scannerId, event: eventId })
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Scanner authorization not found' })
    }

    res.status(200).json({ success: true, message: 'Scanner access revoked' })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/scan-summary
// @desc    Lightweight check-in stats for the scan page — NO revenue data.
//          Accessible to organizer, admin, OR an authorized scanner.
export const getScanSummary: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const user = req.user!

    const hasAccess = await canAccessEventScanning(eventId, user)
    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to scan tickets for this event',
      })
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    const tickets = await Ticket.find({ event: eventId })

    // Multi-day events never set isCheckedIn — attendance is logged per
    // calendar day instead, so the scanner's live counter should show
    // TODAY's check-ins rather than an always-zero lifetime count.
    const checkedInCount =
      event.checkInMode === 'multi-day'
        ? await Attendance.countDocuments({
            event: eventId,
            checkInDay: watDateString(),
          })
        : tickets.filter((t) => t.isCheckedIn).length

    res.status(200).json({
      success: true,
      event: { title: event.title, checkInMode: event.checkInMode },
      summary: {
        totalIssued: tickets.length,
        checkedInCount,
      },
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/scanning/events
// @desc    Events the logged-in user is assigned to scan that are still active
//          (published, not ended + grace period). Needs no organizer role:
//          access comes from the EventScanner assignment.
export const listMyScanningEvents: RequestHandler = async (req, res, next) => {
  try {
    const records = await EventScanner.find({ user: req.user!._id }).select('event')
    const cutoff = new Date(Date.now() - SCAN_GRACE_MS)
    const events = await Event.find({
      _id: { $in: records.map((r) => r.event) },
      status: 'published',
      endDate: { $gte: cutoff },
    })
      .select('title slug startDate endDate coverImage venue isOnline')
      .sort({ startDate: 1 })

    res.status(200).json({ success: true, events })
  } catch (error) {
    next(error)
  }
}
