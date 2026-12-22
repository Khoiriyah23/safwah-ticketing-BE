import type { RequestHandler } from 'express'
import type { FilterQuery } from 'mongoose'
import { csvCell } from './application.controller'
import TicketBatch from '../models/TicketBatch'
import { agenda } from '../services/agenda.service'
import OrganizerProfile from '../models/OrganizerProfile'
import User from '../models/User'
import Event, { type IEvent } from '../models/Event'
import Ticket, { type ITicket } from '../models/Ticket'
import Attendance from '../models/Attendance'
import * as paystackService from '../services/paystack.service'

// Axios errors from Paystack carry the HTTP status of their response —
// a 422 means "invalid account/bank combo" and deserves a clean message.
const paystackResponseStatus = (error: unknown): number | undefined =>
  typeof error === 'object' && error !== null
    ? (error as { response?: { status?: number } }).response?.status
    : undefined

// @route   GET /api/organizers/banks
// @desc    Get list of Nigerian banks for the dropdown on organizer onboarding form
export const getBanks: RequestHandler = async (_req, res, next) => {
  try {
    const banks = await paystackService.listBanks()
    res.status(200).json({ success: true, banks })
  } catch (error) {
    next(error)
  }
}

interface ResolveAccountBody {
  accountNumber?: string
  bankCode?: string
}

// @route   POST /api/organizers/resolve-account
// @desc    Verify an account number belongs to the stated bank before saving it
export const resolveAccount: RequestHandler<unknown, unknown, ResolveAccountBody> = async (
  req,
  res,
  next
) => {
  try {
    const { accountNumber, bankCode } = req.body

    if (!accountNumber || !bankCode) {
      return res.status(400).json({
        success: false,
        message: 'Account number and bank code are required',
      })
    }

    const resolved = await paystackService.resolveAccountNumber(accountNumber, bankCode)

    res.status(200).json({
      success: true,
      accountName: resolved.account_name,
    })
  } catch (error) {
    // Paystack returns a 422 for invalid account/bank combos — surface a clean message
    if (paystackResponseStatus(error) === 422) {
      return res.status(400).json({
        success: false,
        message: 'Could not verify this account number. Please check the details and try again.',
      })
    }
    next(error)
  }
}

interface CreateProfileBody {
  organizationName?: string
  description?: string
  website?: string
  businessEmail?: string
  phone?: string
  bankCode?: string
  bankName?: string
  accountNumber?: string
  logo?: string
}

// @route   POST /api/organizers/profile
// @desc    Create the organizer profile + Paystack subaccount in one step
// Requires: protect middleware (req.user must exist)
export const createProfile: RequestHandler<unknown, unknown, CreateProfileBody> = async (
  req,
  res,
  next
) => {
  try {
    const { organizationName, description, website, businessEmail, phone, bankCode, bankName, accountNumber, logo } = req.body
    const user = req.user!

    if (!user.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email address before creating an organizer profile',
      })
    }

    if (!organizationName || !bankCode || !accountNumber) {
      return res.status(400).json({
        success: false,
        message: 'Organization name, bank, and account number are required',
      })
    }

    // Prevent duplicate profiles for the same user
    const existingProfile = await OrganizerProfile.findOne({ user: user._id })
    if (existingProfile) {
      return res.status(400).json({
        success: false,
        message: 'You already have an organizer profile',
      })
    }

    // Step 1 — verify the account number actually matches the bank before creating anything
    const resolved = await paystackService.resolveAccountNumber(accountNumber, bankCode)

    // Step 2 — create the Paystack subaccount using the verified account name
    const subaccount = await paystackService.createSubaccount({
      businessName: organizationName,
      bankCode,
      accountNumber,
    })

    // Step 3 — save everything to our database
      const profile = await OrganizerProfile.create({
      user: user._id,
      organizationName,
      description,
      website,
      businessEmail,
      phone,
      logo: logo || null,
      paystack: {
        subaccountCode: subaccount.subaccount_code,
        businessName: organizationName,
        bankName,
        bankCode,
        accountNumber,
        accountName: resolved.account_name,
        isVerified: true,
      },
    })

    // Promote the user's role to organizer if they registered as a buyer
    if (user.role !== 'organizer') {
      await User.findByIdAndUpdate(user._id, { role: 'organizer' })
    }

    // Mask the account number in the response, same as getMyProfile/updateProfile
    const profileObj = profile.toObject()
    if (profileObj.paystack?.accountNumber) {
      profileObj.paystack.accountNumber = `•••• ${profileObj.paystack.accountNumber.slice(-4)}`
    }

    res.status(201).json({
      success: true,
      message: 'Organizer profile created successfully',
      profile: profileObj,
    })
  } catch (error) {
    if (paystackResponseStatus(error) === 422) {
      return res.status(400).json({
        success: false,
        message: 'Could not verify this account number with the bank. Please check the details.',
      })
    }
    next(error)
  }
}
interface UpdateProfileBody {
  organizationName?: string
  description?: string
  website?: string
  businessEmail?: string
  phone?: string
  bankCode?: string
  bankName?: string
  accountNumber?: string
  logo?: string
}

// @route   PATCH /api/organizers/profile
// @desc    Update the logged-in organizer's profile. organizationName/
//          description/website are always editable. If bankCode +
//          accountNumber are both provided, re-verifies with Paystack and
//          creates a fresh subaccount — otherwise bank details are untouched.
// Requires: protect middleware (req.user must exist)
export const updateProfile: RequestHandler<unknown, unknown, UpdateProfileBody> = async (
  req,
  res,
  next
) => {
  try {
       const { organizationName, description, website, businessEmail, phone, bankCode, bankName, accountNumber, logo } = req.body
    const user = req.user!

    const profile = await OrganizerProfile.findOne({ user: user._id })
    if (!profile) {
      return res.status(404).json({
        success: false,
        message: 'No organizer profile found for this account',
      })
    }

    if (organizationName) profile.organizationName = organizationName
    if (description !== undefined) profile.description = description
    if (website !== undefined) profile.website = website
    if (businessEmail !== undefined) profile.businessEmail = businessEmail
    if (phone !== undefined) profile.phone = phone
    if (logo !== undefined) profile.logo = logo || null

    // Only touch bank details if BOTH are provided together — a partial
    // update here would leave verification in an inconsistent state
    const isChangingBank = !!bankCode && !!accountNumber
    if (isChangingBank) {
      // Step 1 — verify the new account number matches the bank
      const resolved = await paystackService.resolveAccountNumber(accountNumber, bankCode)

      // Step 2 — create a fresh Paystack subaccount for the new details
      const subaccount = await paystackService.createSubaccount({
        businessName: organizationName || profile.organizationName,
        bankCode,
        accountNumber,
      })

      profile.paystack = {
        subaccountCode: subaccount.subaccount_code,
        businessName: organizationName || profile.organizationName,
        bankName: bankName || null,
        bankCode,
        accountNumber,
        accountName: resolved.account_name,
        isVerified: true,
        // Paystack's own answer, recorded as given. A fresh subaccount is
        // normally not yet verified, and saying so here is the point —
        // storing an optimistic true is what hid the problem last time.
        payoutVerified:
          typeof subaccount.is_verified === 'boolean' ? subaccount.is_verified : null,
        payoutCheckedAt: new Date(),
      }
    }

    await profile.save()

    // Mask the account number in the response, same as getMyProfile
    const profileObj = profile.toObject()
    if (profileObj.paystack?.accountNumber) {
      profileObj.paystack.accountNumber = `•••• ${profileObj.paystack.accountNumber.slice(-4)}`
    }

    res.status(200).json({
      success: true,
      message: isChangingBank
        ? 'Profile updated and new payout account verified'
        : 'Profile updated successfully',
      profile: profileObj,
    })
  } catch (error) {
    if (paystackResponseStatus(error) === 422) {
      return res.status(400).json({
        success: false,
        message: 'Could not verify this account number with the bank. Please check the details.',
      })
    }
    next(error)
  }
}

// @route   GET /api/organizers/me
// @desc    Get the logged-in user's organizer profile
export const getMyProfile: RequestHandler = async (req, res, next) => {
  try {
    const profile = await OrganizerProfile.findOne({ user: req.user!._id })
    if (!profile) {
      return res.status(404).json({
        success: false,
        message: 'No organizer profile found for this account',
      })
    }

    // Never send the full account number to the client — mask it to the
    // last 4 digits, same convention as banking apps. This is purely for
    // the organizer's own reference display on their settings page.
    const profileObj = profile.toObject()
    if (profileObj.paystack?.accountNumber) {
      profileObj.paystack.accountNumber = `•••• ${profileObj.paystack.accountNumber.slice(-4)}`
    }

    res.status(200).json({ success: true, profile: profileObj })
  } catch (error) {
    next(error)
  }
}

interface MyEventsQuery {
  status?: string
  eventType?: string
  page?: string
  limit?: string
}

// @route   GET /api/organizers/events
// @desc    List all events belonging to the logged-in organizer, with
//          quick summary stats per event. Supports status filtering and
//          pagination, same conventions as the public listing endpoint.
// Requires: protect middleware (req.user must exist)
export const getMyEvents: RequestHandler<unknown, unknown, unknown, MyEventsQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { status, eventType, page, limit } = req.query

    const filter: FilterQuery<IEvent> = { organizer: req.user!._id }

    if (status) filter.status = status
    if (eventType) filter.eventType = eventType

    const pageNum = Math.max(parseInt(page ?? '1', 10) || 1, 1)
    const limitNum = Math.min(Math.max(parseInt(limit ?? '20', 10) || 20, 1), 50)
    const skip = (pageNum - 1) * limitNum

    const [events, total] = await Promise.all([
      Event.find(filter)
        .sort({ createdAt: -1 }) // most recently created first
        .skip(skip)
        .limit(limitNum)
        .select('-paystackSubaccountCode'),
      Event.countDocuments(filter),
    ])

    res.status(200).json({
      success: true,
      count: events.length,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      events,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/analytics
// @desc    Detailed sales/attendance breakdown for one event the
//          organizer owns. Pulls live numbers from Ticket documents
//          rather than only trusting the cached Event.stats fields,
//          so this is always accurate even if a webhook partially failed.
// Requires: protect middleware (req.user must exist)
export const getEventAnalytics: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params

    const event = await Event.findById(eventId).select('-paystackSubaccountCode')

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this event',
      })
    }

    const tickets = await Ticket.find({ event: eventId })

    const totalIssued = tickets.length
    const checkedInCount = tickets.filter((t) => t.isCheckedIn).length
    const activeCount = tickets.filter((t) => t.status === 'active').length
    const cancelledCount = tickets.filter((t) => t.status === 'cancelled').length

    // Breakdown by tier name (works for both paid tiers and the
    // single "Guest" tier used by invitation events)
    const byTier: Record<string, { issued: number; checkedIn: number; revenueKobo: number }> = {}
    for (const ticket of tickets) {
      const name = ticket.tierSnapshot?.name || 'Unknown'
      if (!byTier[name]) {
        byTier[name] = { issued: 0, checkedIn: 0, revenueKobo: 0 }
      }
      byTier[name].issued += 1
      if (ticket.isCheckedIn) byTier[name].checkedIn += 1
      byTier[name].revenueKobo += ticket.tierSnapshot?.price || 0
    }

    res.status(200).json({
      success: true,
      event: {
        id: event._id,
        title: event.title,
        eventType: event.eventType,
        status: event.status,
        startDate: event.startDate,
      },
      summary: {
        totalIssued,
        checkedInCount,
        activeCount,
        cancelledCount,
        checkInRate: totalIssued > 0 ? Math.round((checkedInCount / totalIssued) * 100) : 0,
      },
      // Cached running totals from the Event document itself (kept in sync
      // by the webhook on every paid-ticket sale) — shown alongside the
      // live ticket-derived numbers above for cross-checking
      revenueStats: event.stats,
      invitationStats: event.eventType === 'invitation' ? event.invitation : undefined,
      byTier,
    })
  } catch (error) {
    next(error)
  }
}

interface AttendeesQuery {
  checkedIn?: string
  page?: string
  limit?: string
}

// @route   GET /api/organizers/events/:eventId/attendees
// @desc    Full attendee list for one event — used for the organizer's
//          guest list view / export. Includes check-in status per person.
// Requires: protect middleware (req.user must exist)
export const getEventAttendees: RequestHandler<{ eventId: string }, unknown, unknown, AttendeesQuery> =
  async (req, res, next) => {
    try {
      const { eventId } = req.params
      const { checkedIn, page, limit } = req.query

      const event = await Event.findById(eventId)

      if (!event) {
        return res.status(404).json({ success: false, message: 'Event not found' })
      }

      if (event.organizer.toString() !== req.user!._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'You do not have permission to view this event',
        })
      }

      const filter: FilterQuery<ITicket> = { event: eventId }

      if (checkedIn === 'true') filter.isCheckedIn = true
      if (checkedIn === 'false') filter.isCheckedIn = false

      const pageNum = Math.max(parseInt(page ?? '1', 10) || 1, 1)
      const limitNum = Math.min(Math.max(parseInt(limit ?? '50', 10) || 50, 1), 100)
      const skip = (pageNum - 1) * limitNum

      const [tickets, total] = await Promise.all([
        Ticket.find(filter)
          .select('ticketCode buyerSnapshot tierSnapshot status isCheckedIn checkedInAt createdAt checkoutAnswers')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum),
        Ticket.countDocuments(filter),
      ])

            res.status(200).json({
        success: true,
        count: tickets.length,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum),
        attendees: tickets,
      })
    } catch (error) {
      next(error)
    }
  }

// @route   GET /api/organizers/events/:eventId/attendance
// @desc    Multi-day check-in event only — daily attendance counts plus a
//          full per-record list (ticket/attendee/day), for the organizer's
//          dashboard to show who showed up which day of a multi-day event.
export const getEventAttendance: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this event',
      })
    }

    if (event.checkInMode !== 'multi-day') {
      return res.status(400).json({
        success: false,
        message: 'This event does not use multi-day check-in',
      })
    }

    const records = await Attendance.find({ event: eventId })
      .populate('ticket', 'ticketCode buyerSnapshot tierSnapshot')
      .sort({ checkInDay: 1, checkedInAt: 1 })

    const dailyCounts = records.reduce<Record<string, number>>((acc, r) => {
      acc[r.checkInDay] = (acc[r.checkInDay] ?? 0) + 1
      return acc
    }, {})

    // Day 1 = the organizer's chosen event start date, regardless of which
    // calendar days actually saw check-ins — so a day with zero scans still
    // numbers correctly relative to the ones around it.
    const startDay = new Date(event.startDate)
    startDay.setHours(0, 0, 0, 0)
    const dayNumberByDate: Record<string, number> = {}
    for (const day of Object.keys(dailyCounts)) {
      const d = new Date(`${day}T00:00:00`)
      const diffDays = Math.round((d.getTime() - startDay.getTime()) / (1000 * 60 * 60 * 24))
      dayNumberByDate[day] = diffDays + 1
    }

    res.status(200).json({
      success: true,
      eventStartDate: event.startDate,
      dailyCounts,
      dayNumberByDate,
      records,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/attendance/export
// @desc    CSV of every ticket holder for a multi-day check-in event, with
//          a Present/Absent summary per day plus a detailed per-session
//          breakdown — so the organizer can see who showed up AND who
//          didn't, not just who scanned (Attendance only has scan records).
export const exportEventAttendance: RequestHandler<{ eventId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to export attendance for this event',
      })
    }
    if (event.checkInMode !== 'multi-day') {
      return res.status(400).json({
        success: false,
        message: 'This event does not use multi-day check-in',
      })
    }

    const [tickets, records] = await Promise.all([
      Ticket.find({ event: eventId }),
      Attendance.find({ event: eventId }).sort({ checkInDay: 1, sessionNumber: 1 }),
    ])

    const checkInsAllowed = event.checkInsPerDay || 1

    // Distinct days that actually saw at least one scan, in order —
    // avoids listing every calendar day of the event's span if scanning
    // only happened on some of them.
    const days = Array.from(new Set(records.map((r) => r.checkInDay))).sort()

    const startDay = new Date(event.startDate)
    startDay.setHours(0, 0, 0, 0)
    const dayNumberByDate: Record<string, number> = {}
    for (const day of days) {
      const d = new Date(`${day}T00:00:00`)
      const diffDays = Math.round((d.getTime() - startDay.getTime()) / (1000 * 60 * 60 * 24))
      dayNumberByDate[day] = diffDays + 1
    }

    // ticketId -> day -> Set of sessionNumbers that were scanned
    const attendanceByTicket = new Map<string, Map<string, Set<number>>>()
    for (const r of records) {
      const ticketId = r.ticket.toString()
      if (!attendanceByTicket.has(ticketId)) attendanceByTicket.set(ticketId, new Map())
      const byDay = attendanceByTicket.get(ticketId)!
      if (!byDay.has(r.checkInDay)) byDay.set(r.checkInDay, new Set())
      byDay.get(r.checkInDay)!.add(r.sessionNumber)
    }

    const summaryHeaders = days.map((day) => `Day ${dayNumberByDate[day]}`)
    const detailHeaders =
      checkInsAllowed > 1
        ? days.flatMap((day) =>
            Array.from({ length: checkInsAllowed }, (_, i) => `Day ${dayNumberByDate[day]} Session ${i + 1}`)
          )
        : []

    const header = [
      'Name',
      'Email',
      'Ticket Code',
      ...summaryHeaders,
      ...detailHeaders,
    ]
      .map(csvCell)
      .join(',')

    const rows = tickets.map((ticket) => {
      const byDay = attendanceByTicket.get(ticket._id.toString()) ?? new Map<string, Set<number>>()

      const summaryCells = days.map((day) => {
        const count = byDay.get(day)?.size ?? 0
        if (checkInsAllowed === 1) return count > 0 ? 'Present' : 'Absent'
        return `${count}/${checkInsAllowed}`
      })

      const detailCells =
        checkInsAllowed > 1
          ? days.flatMap((day) =>
              Array.from({ length: checkInsAllowed }, (_, i) =>
                byDay.get(day)?.has(i + 1) ? 'Present' : 'Absent'
              )
            )
          : []

      const cells = [
        ticket.buyerSnapshot.fullName,
        ticket.buyerSnapshot.email,
        ticket.ticketCode,
        ...summaryCells,
        ...detailCells,
      ]
      return cells.map(csvCell).join(',')
    })

    const csv = [header, ...rows].join('\r\n')
    const filename = `${event.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-attendance.csv`

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.status(200).send(csv)
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/organizers/events/:eventId/bulk-tickets
// @desc    Organizer uploads a CSV of attendees (Name, Email, Phone) to
//          bulk-generate tickets with no buyer account and no self-claim —
//          the organizer distributes each QR code themselves (email/
//          WhatsApp). Processing happens in a background job since 2,000+
//          QR generations plus a zip build is too slow for one HTTP request;
//          this just creates the TicketBatch record and schedules the job.
export const uploadBulkTickets: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!
    const file = (req as unknown as { file?: Express.Multer.File }).file

    if (!file) {
      return res.status(400).json({ success: false, message: 'No CSV file uploaded' })
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to issue bulk tickets for this event',
      })
    }
    if (event.isOnline) {
      return res.status(409).json({
        success: false,
        message:
          'Bulk ticket issuance is for physical events. Online events admit attendees with access codes instead of scannable QR tickets.',
      })
    }
    if (!event.bulkTicketing) {
      return res.status(403).json({
        success: false,
        message: 'Bulk ticket issuance is not enabled for this event',
      })
    }
    if (event.status !== 'published') {
      return res.status(403).json({
        success: false,
        message: 'Publish your event before issuing bulk tickets',
      })
    }

    const csvText = file.buffer.toString('utf-8')

    const batch = await TicketBatch.create({
      event: event._id,
      organizer: organizer._id,
      status: 'processing',
    })

    await agenda.now('bulk-ticket-issuance', { batchId: batch._id.toString(), csvText })

    res.status(202).json({
      success: true,
      message: 'Processing your attendee list — this may take a few minutes for large lists',
      batchId: batch._id,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/bulk-tickets
// @desc    List an event's bulk-ticket batches (newest first) so the
//          organizer can re-download zips after leaving the page.
export const listBulkTicketBatches: RequestHandler<{ eventId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view these batches',
      })
    }
    if (!event.bulkTicketing) {
      return res.status(403).json({
        success: false,
        message: 'Bulk ticket issuance is not enabled for this event',
      })
    }

    const batches = await TicketBatch.find({ event: eventId }).sort({ createdAt: -1 }).limit(50)
    res.status(200).json({ success: true, batches })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/bulk-tickets/:batchId
// @desc    Poll a bulk-ticket batch's progress/result.
export const getBulkTicketBatch: RequestHandler<{ eventId: string; batchId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId, batchId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this batch',
      })
    }
    if (!event.bulkTicketing) {
      return res.status(403).json({
        success: false,
        message: 'Bulk ticket issuance is not enabled for this event',
      })
    }

    const batch = await TicketBatch.findOne({ _id: batchId, event: eventId })
    if (!batch) {
      return res.status(404).json({ success: false, message: 'Batch not found' })
    }

    res.status(200).json({ success: true, batch })
  } catch (error) {
    next(error)
  }
}
