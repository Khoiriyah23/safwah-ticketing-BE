import type { RequestHandler } from 'express'
import type { FilterQuery } from 'mongoose'
import User, { type IUser } from '../models/User'
import Event, { type IEvent } from '../models/Event'
import Order, { type IOrder } from '../models/Order'
import Ticket from '../models/Ticket'
import OrganizerProfile, { type IOrganizerProfile } from '../models/OrganizerProfile'
import { refreshAllPayoutVerifications } from '../services/organizerPayout.service'
import GuestPackage from '../models/GuestPackage'
import { deleteEventIfUncommitted } from '../services/eventDeletion.service'

// @route   GET /api/admin/stats
// @desc    Platform overview stats
export const getStats: RequestHandler = async (_req, res, next) => {
  try {
    const [totalUsers, totalEvents, totalOrganizers, totalTickets, totalOrders] =
      await Promise.all([
        User.countDocuments(),
        Event.countDocuments(),
        User.countDocuments({ role: 'organizer' }),
        Ticket.countDocuments(),
        Order.countDocuments({ status: 'paid' }),
      ])

    const [ticketRevenueResult, packageRevenueResult] = await Promise.all([
      Order.aggregate<{ _id: null; total: number }>([
        { $match: { status: 'paid' } },
        { $group: { _id: null, total: { $sum: '$platformFee' } } },
      ]),
      // Guest-package purchases for invitation events are 100% platform
      // revenue (organizers pay Safwah directly for capacity) but live
      // inside Event.invitation.packageHistory, not the Order collection —
      // so they were previously invisible in every revenue figure.
      Event.aggregate<{ _id: null; total: number }>([
        { $unwind: '$invitation.packageHistory' },
        { $group: { _id: null, total: { $sum: '$invitation.packageHistory.totalCostKobo' } } },
      ]),
    ])
    const ticketPlatformRevenue = ticketRevenueResult[0]?.total ?? 0
    const packagePlatformRevenue = packageRevenueResult[0]?.total ?? 0
    const totalPlatformRevenue = ticketPlatformRevenue + packagePlatformRevenue

    res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        totalEvents,
        totalOrganizers,
        totalTickets,
        totalOrders,
        totalPlatformRevenue,
      },
    })
  } catch (error) {
    next(error)
  }
}

// Treat the admin's search text literally. Without this, regex characters
// (the "+" in plus-addresses, "(", "[") change the match or throw an error.
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

interface AdminListQuery {
  page?: string
  limit?: string
  search?: string
  role?: string
  status?: string
  eventType?: string
  isApproved?: string
}

// @route   GET /api/admin/users
// @desc    List all users, optional ?role=buyer|organizer|admin filter
export const getUsers: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { role, page, limit, search } = req.query
    const filter: FilterQuery<IUser> = {}
    if (role) filter.role = role
    if (search) {
      filter.$or = [
        { fullName: { $regex: escapeRegex(search), $options: 'i' } },
        { email: { $regex: escapeRegex(search), $options: 'i' } },
      ]
    }

    const pageNum = Number(page) || 1
       const limitNum = Math.min(Number(limit) || 20, 100)

    const total = await User.countDocuments(filter)
    const users = await User.find(filter)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      users,
    })
  } catch (error) {
    next(error)
  }
}

interface UpdateRoleBody {
  role?: string
}

// @route   PATCH /api/admin/users/:id/role
// @desc    Change a user's role
export const updateUserRole: RequestHandler<{ id: string }, unknown, UpdateRoleBody> = async (
  req,
  res,
  next
) => {
  try {
    const { role } = req.body
    if (!role || !['buyer', 'organizer', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' })
    }

    if (req.params.id === req.user!._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot change your own role' })
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { new: true }
    ).select('-password')

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }

    res.status(200).json({ success: true, message: `User role updated to ${role}`, user })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/admin/users/:id
// @desc    Delete a user
export const deleteUser: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    if (req.params.id === req.user!._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot delete yourself' })
    }

    // Guard: block deleting a user who has an organizer profile with events
    // attached, so we never silently orphan events, ticket tiers, or paid
    // orders/tickets that real buyers are relying on.
    const organizerProfile = await OrganizerProfile.findOne({ user: req.params.id })
    if (organizerProfile) {
      const eventCount = await Event.countDocuments({ organizer: req.params.id })
      if (eventCount > 0) {
        return res.status(400).json({
          success: false,
          message: `Cannot delete this user — they organize ${eventCount} event(s). Delete or transfer those events first.`,
        })
      }
      // No events, but still an organizer profile — clean it up alongside the user
      await OrganizerProfile.findByIdAndDelete(organizerProfile._id)
    }

    const user = await User.findByIdAndDelete(req.params.id)
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }

    res.status(200).json({ success: true, message: 'User deleted successfully' })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/events
// @desc    List ALL events across all organizers
export const getAllEvents: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { page, limit, status, eventType, search } = req.query
    const filter: FilterQuery<IEvent> = {}
    if (status) filter.status = status
    if (eventType) filter.eventType = eventType
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' }
      // Match the event title or the organizer's name/email
      const organizerIds = await User.find({ $or: [{ fullName: rx }, { email: rx }] }).distinct('_id')
      filter.$or = [{ title: rx }, { organizer: { $in: organizerIds } }]
    }

    const pageNum = Number(page) || 1
    const limitNum = Math.min(Number(limit) || 20, 100)

    const total = await Event.countDocuments(filter)
    const events = await Event.find(filter)
      .populate('organizer', 'fullName email')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      events,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/admin/events/:id/feature
// @desc    Toggle featured status on an event
export const toggleFeatureEvent: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.id)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    event.isFeatured = !event.isFeatured
    await event.save()

    res.status(200).json({
      success: true,
      message: `Event ${event.isFeatured ? 'featured' : 'unfeatured'}`,
      isFeatured: event.isFeatured,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/organizers
// @desc    List all organizer profiles
export const getOrganizers: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { page, limit, isApproved } = req.query
    const filter: FilterQuery<IOrganizerProfile> = {}
    if (isApproved !== undefined) filter.isApproved = isApproved === 'true'

    const pageNum = Number(page) || 1
    const limitNum = Number(limit) || 20

    const total = await OrganizerProfile.countDocuments(filter)
    const organizers = await OrganizerProfile.find(filter)
      .populate('user', 'fullName email createdAt')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean()

    // Admins can confirm payout details exist, but the full account number
    // never travels to the browser.
    const maskedOrganizers = organizers.map((o) => ({
      ...o,
      paystack: o.paystack
        ? {
            ...o.paystack,
            accountNumber: o.paystack.accountNumber
              ? `${o.paystack.accountNumber.slice(0, 2)}******${o.paystack.accountNumber.slice(-2)}`
              : null,
          }
        : null,
    }))

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      organizers: maskedOrganizers,
    })
  } catch (error) {
    next(error)
  }
}

interface ApprovalBody {
  isApproved?: unknown
}

// @route   PATCH /api/admin/organizers/:id/approve
// @desc    Approve or reject an organizer profile
export const updateOrganizerApproval: RequestHandler<{ id: string }, unknown, ApprovalBody> = async (
  req,
  res,
  next
) => {
  try {
    const { isApproved } = req.body
    if (typeof isApproved !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isApproved must be a boolean' })
    }

    const profile = await OrganizerProfile.findByIdAndUpdate(
      req.params.id,
      { isApproved },
      { new: true }
    ).populate('user', 'fullName email')

    if (!profile) {
      return res.status(404).json({ success: false, message: 'Organizer profile not found' })
    }

    res.status(200).json({
      success: true,
      message: `Organizer ${isApproved ? 'approved' : 'rejected'}`,
      profile,
    })
  } catch (error) {
    next(error)
  }
}

interface FreeTierUnlimitedBody {
  freeTierUnlimited?: unknown
}

// @route   PATCH /api/admin/organizers/:id/free-tier
// @desc    Grant or revoke unlimited free events for one organizer
export const updateOrganizerFreeTier: RequestHandler<
  { id: string },
  unknown,
  FreeTierUnlimitedBody
> = async (req, res, next) => {
  try {
    const { freeTierUnlimited } = req.body

    if (typeof freeTierUnlimited !== 'boolean') {
      return res
        .status(400)
        .json({ success: false, message: 'freeTierUnlimited must be a boolean' })
    }

    const profile = await OrganizerProfile.findByIdAndUpdate(
      req.params.id,
      { freeTierUnlimited },
      { new: true }
    ).populate('user', 'fullName email')

    if (!profile) {
      return res.status(404).json({ success: false, message: 'Organizer profile not found' })
    }

    res.status(200).json({
      success: true,
      message: freeTierUnlimited
        ? 'Organizer now has unlimited free events'
        : 'Organizer is back on the standard free tier',
      profile,
    })
  } catch (error) {
    next(error)
  }
}

interface TransactionQuery {
  page?: string
  limit?: string
  status?: string
  eventId?: string
  organizerId?: string
  dateFrom?: string
  dateTo?: string
}

// @route   GET /api/admin/transactions
// @desc    Full financial ledger — every order with organizer/buyer detail,
//          filterable by event, organizer, status, and date range.
// Normalized shape both ticket Orders and invitation-event package
// purchases get mapped into, so the admin Transactions table can render
// a single merged, sortable list without knowing which source a row
// came from. Field names deliberately match Order's own shape so the
// existing frontend needed minimal changes.
interface TransactionRow {
  _id: string
  type: 'ticket' | 'package'
  event: { title: string; organizer?: { fullName?: string; email?: string } } | null
  buyer: { fullName?: string; email?: string } | null
  subtotal: number
  platformFee: number
  paystackFee: number
  totalAmount: number
  status: string
  createdAt: Date
}

export const getTransactions: RequestHandler<unknown, unknown, unknown, TransactionQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { page, limit, status, eventId,organizerId, dateFrom, dateTo } = req.query

    const orderFilter: FilterQuery<IOrder> = {}
    if (status) orderFilter.status = status
    if (eventId) orderFilter.event = eventId
    if (dateFrom || dateTo) {
      orderFilter.createdAt = {}
      if (dateFrom) orderFilter.createdAt.$gte = new Date(dateFrom)
      if (dateTo) orderFilter.createdAt.$lte = new Date(dateTo)
    }

    let organizerEventIds: string[] | undefined
    if (organizerId) {
      const organizerEvents = await Event.find({ organizer: organizerId }).select('_id')
      organizerEventIds = organizerEvents.map((e) => e._id.toString())
      orderFilter.event = { $in: organizerEventIds }
    }

    const orders = await Order.find(orderFilter)
      .populate({
        path: 'event',
        select: 'title organizer',
        populate: { path: 'organizer', select: 'fullName email' },
      })
      .populate('buyer', 'fullName email')
      .sort({ createdAt: -1 })

    const ticketRows: TransactionRow[] = orders.map((o) => ({
      _id: o._id.toString(),
      type: 'ticket',
      event: o.event as unknown as TransactionRow['event'],
      buyer: o.buyer as unknown as TransactionRow['buyer'],
      subtotal: o.subtotal,
      platformFee: o.platformFee,
      paystackFee: o.paystackFee,
      totalAmount: o.totalAmount,
      status: o.status,
      createdAt: o.createdAt,
    }))

    // Package purchases only ever exist in a 'paid' state (packageHistory
    // is only ever appended to after a successful payment) — so if the
    // caller filtered by any OTHER status, there are none to include.
    let packageRows: TransactionRow[] = []
    if (!status || status === 'paid') {
      const eventFilter: FilterQuery<IEvent> = { 'invitation.packageHistory.0': { $exists: true } }
      if (eventId) eventFilter._id = eventId
      if (organizerEventIds) eventFilter._id = { $in: organizerEventIds }

      const eventsWithPackages = await Event.find(eventFilter)
        .select('title organizer invitation.packageHistory')
        .populate('organizer', 'fullName email')

      for (const ev of eventsWithPackages) {
        for (const pkg of ev.invitation.packageHistory) {
          const purchasedAt = new Date(pkg.purchasedAt)
          if (dateFrom && purchasedAt < new Date(dateFrom)) continue
          if (dateTo && purchasedAt > new Date(dateTo)) continue

          const organizer = ev.organizer as unknown as { fullName?: string; email?: string }
          packageRows.push({
            _id: `${ev._id.toString()}_${pkg.paystackReference ?? purchasedAt.getTime()}`,
            type: 'package',
            event: { title: ev.title, organizer },
            // The organizer IS the buyer for a package purchase — there's
            // no separate attendee involved in this transaction.
            buyer: organizer,
            subtotal: 0, // no payout to the organizer for this transaction
            platformFee: pkg.totalCostKobo, // 100% platform revenue
            paystackFee: 0, // package purchases don't gross up a separate Paystack fee
            totalAmount: pkg.totalCostKobo,
            status: 'paid',
            createdAt: purchasedAt,
          })
        }
      }
    }

    const merged = [...ticketRows, ...packageRows].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    )

    const pageNum = Number(page) || 1
    const limitNum = Math.min(Number(limit) || 20, 200)
    const total = merged.length
    const paged = merged.slice((pageNum - 1) * limitNum, pageNum * limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      orders: paged,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/organizers/payouts
// @desc    Per-organizer totals across all their paid orders — tickets
//          sold, amount due to them, platform fee earned from them.
export const getOrganizerPayoutSummary: RequestHandler = async (_req, res, next) => {
  try {
    const paidOrders = await Order.find({ status: 'paid' }).populate({
      path: 'event',
      select: 'title organizer createdAt',
      populate: { path: 'organizer', select: 'fullName email createdAt' },
    })

    const byOrganizer = new Map
    <
      string,
      {
        organizerId: string
        organizerName: string
        organizerEmail: string
        organizerJoinedAt: Date
        totalTicketsSold: number
        totalAmountDue: number
        totalPlatformFee: number
        eventIds: Set<string>
      }
    >()

    for (const order of paidOrders) {
      const event = order.event as unknown as {
        _id: { toString(): string }
        organizer?: { _id: { toString(): string }; fullName: string; email: string }
      }
      if (!event?.organizer) continue

      const organizerId = event.organizer._id.toString()
      const ticketCount = order.items.reduce((sum, i) => sum + i.quantity, 0)

      if (!byOrganizer.has(organizerId)) {
        byOrganizer.set(organizerId, {
          organizerId,
          organizerName: event.organizer.fullName,
          organizerEmail: event.organizer.email,
          organizerJoinedAt: (event.organizer as unknown as { createdAt: Date }).createdAt,
          totalTicketsSold: 0,
          totalAmountDue: 0,
          totalPlatformFee: 0,
          eventIds: new Set(),
        })
      }

      const entry = byOrganizer.get(organizerId)!
      entry.totalTicketsSold += ticketCount
      entry.totalAmountDue += order.subtotal
      entry.totalPlatformFee += order.platformFee
      entry.eventIds.add(event._id.toString())
    }

    // Whether Paystack will actually settle to each of them.
    //
    // This screen says what an organizer is owed, so it is the screen where
    // an organizer Paystack is refusing to pay must be visible. Without it,
    // "Amount Due 10,000" reads as money on its way when it is money stuck,
    // which is how a December 2026 payout went three days unnoticed.
    const profiles = await OrganizerProfile.find({
      user: { $in: Array.from(byOrganizer.keys()) },
    })
      .select('user paystack.subaccountCode paystack.payoutVerified paystack.payoutCheckedAt')
      .lean()

    const payoutByUser = new Map(profiles.map((p) => [p.user.toString(), p.paystack]))

    const organizers = Array.from(byOrganizer.values())
      .map(({ eventIds, ...rest }) => {
        const paystack = payoutByUser.get(rest.organizerId)
        return {
          ...rest,
          eventCount: eventIds.size,
          hasSubaccount: Boolean(paystack?.subaccountCode),
          // null means never checked, and is shown differently from false.
          // Treating "we have not asked" as "Paystack said no" would put a
          // warning beside every organizer onboarded before this existed.
          payoutVerified: paystack?.payoutVerified ?? null,
          payoutCheckedAt: paystack?.payoutCheckedAt ?? null,
        }
      })
      .sort((a, b) => b.totalAmountDue - a.totalAmountDue)

    res.status(200).json({ success: true, organizers })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/organizers/:id/payouts
// @desc    Per-event breakdown for a single organizer — drill-down from
//          the summary above.
export const getOrganizerPayoutDetail: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    const events = await Event.find({ organizer: req.params.id }).select(
      'title status startDate createdAt'
    )
    const eventIds = events.map((e) => e._id)

    const paidOrders = await Order.find({ event: { $in: eventIds }, status: 'paid' })

    const byEvent = new Map
    <
      string,
      { ticketsSold: number; amountDue: number; platformFee: number; lastPaidAt: Date | null }
    >()
    for (const order of paidOrders) {
      const eventId = order.event.toString()
      const ticketCount = order.items.reduce((sum, i) => sum + i.quantity, 0)
      if (!byEvent.has(eventId)) {
        byEvent.set(eventId, { ticketsSold: 0, amountDue: 0, platformFee: 0, lastPaidAt: null })
      }
      const entry = byEvent.get(eventId)!
      entry.ticketsSold += ticketCount
      entry.amountDue += order.subtotal
      entry.platformFee += order.platformFee
      if (order.paidAt && (!entry.lastPaidAt || order.paidAt > entry.lastPaidAt)) {
        entry.lastPaidAt = order.paidAt
      }
    }

    const result = events
      .map((e) => {
        const totals = byEvent.get(e._id.toString())
        return {
          eventId: e._id,
          title: e.title,
          status: e.status,
          startDate: e.startDate,
          createdAt: e.createdAt,
          lastPaidAt: totals?.lastPaidAt ?? null,
          ticketsSold: totals?.ticketsSold ?? 0,
          amountDue: totals?.amountDue ?? 0,
          platformFee: totals?.platformFee ?? 0,
        }
      })
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())

    res.status(200).json({ success: true, events: result })
  } catch (error) {
    next(error)
  }
}

interface SetEventStatusBody {
  status?: string
}

// @route   PATCH /api/admin/events/:id/status
// @desc    Admin-only: move an event between draft and published — used to
//          clear stale/test events off the public Browse Events page
//          without deleting their data, ahead of official launch.
export const adminSetEventStatus: RequestHandler<{ id: string }, unknown, SetEventStatusBody> = async (
  req,
  res,
  next
) => {
  try {
    const { status } = req.body
    if (!status || !['draft', 'published'].includes(status)) {
      return res.status(400).json({ success: false, message: 'status must be draft or published' })
    }

    const event = await Event.findByIdAndUpdate(req.params.id, { status }, { new: true })
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    res.status(200).json({ success: true, message: `Event set to ${status}`, event })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/admin/events/:id
// @desc    Permanently delete an event and its ticket tiers/tickets.
//          Paid Order records are deliberately left untouched — they're
//          the platform's financial history and must survive even if the
//          event itself is removed. The frontend warns the admin with the
//          revenue figure before calling this, since it does NOT block on
//          existing paid orders.
export const deleteEvent: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.id)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    // This used to delete the event, its tiers AND its tickets outright,
    // with no check at all — destroying what buyers had paid for. It now
    // runs the same guard as the organizer path.
    const outcome = await deleteEventIfUncommitted(event._id)
    if (!outcome.ok) {
      return res.status(400).json({ success: false, message: outcome.message })
    }

    res.status(200).json({ success: true, message: 'Event deleted' })
  } catch (error) {
    next(error)
  }
}


// @route   GET /api/admin/stats/timeseries
// @desc    Daily trend data for the last N days (default 30) — powers the
//          dashboard sparklines and revenue/ticket-mix charts.
export const getStatsTimeseries: RequestHandler = async (req, res, next) => {
  try {
    const days = Math.min(Number(req.query.days) || 30, 90)
    const since = new Date()
    since.setUTCHours(0, 0, 0, 0)
    since.setUTCDate(since.getUTCDate() - (days - 1))

    const dateKeys: string[] = []
    for (let i = 0; i < days; i++) {
      const d = new Date(since)
      d.setUTCDate(d.getUTCDate() + i)
      dateKeys.push(d.toISOString().slice(0, 10))
    }

    const [userSignups, eventCreations, ticketRevenue] = await Promise.all([
      User.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
      ]),
      Event.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
      ]),
      Order.aggregate<{ _id: string; revenue: number; tickets: number }>([
        { $match: { status: 'paid', paidAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } },
            revenue: { $sum: '$platformFee' },
            tickets: { $sum: { $sum: '$items.quantity' } },
          },
        },
      ]),
    ])

    const toMap = <T extends { _id: string }>(arr: T[]) =>
      new Map(arr.map((row) => [row._id, row]))
    const userMap = toMap(userSignups)
    const eventMap = toMap(eventCreations)
    const revenueMap = toMap(ticketRevenue)

    const users = dateKeys.map((d) => userMap.get(d)?.count ?? 0)
    const events = dateKeys.map((d) => eventMap.get(d)?.count ?? 0)
    const revenue = dateKeys.map((d) => revenueMap.get(d)?.revenue ?? 0)
    const ticketsSold = dateKeys.map((d) => revenueMap.get(d)?.tickets ?? 0)

    // Count every issued ticket: paid purchases AND free invitation/RSVP/
    // application tickets. The old query only counted paid Orders, so
    // invitation tickets (which never create an Order) were always missing.
    const ticketMixResult = await Ticket.aggregate<{ _id: string; count: number }>([
      { $group: { _id: '$ticketType', count: { $sum: 1 } } },
    ])
    const ticketMix = ticketMixResult.map((row) => ({
      type: row._id === 'invitation' ? 'Invitation' : 'Paid',
      count: row.count,
    }))

    res.status(200).json({
      success: true,
      days: dateKeys,
      users,
      events,
      revenue,
      ticketsSold,
      ticketMix,
    })
  } catch (error) {
    next(error)
  }
}


// @route   GET /api/admin/guest-packages
// @desc    List all invitation-event guest packages, including inactive ones
export const getGuestPackages: RequestHandler = async (_req, res, next) => {
  try {
    const packages = await GuestPackage.find().sort({ guests: 1 })
    res.status(200).json({ success: true, packages })
  } catch (error) {
    next(error)
  }
}

interface CreateGuestPackageBody {
  guests?: number
  priceKobo?: number
  type?: 'standard' | 'application'
}

// @route   POST /api/admin/guest-packages
// @desc    Create a new guest package tier
export const createGuestPackage: RequestHandler<unknown, unknown, CreateGuestPackageBody> = async (
  req,
  res,
  next
) => {
  try {
       const { guests, priceKobo, type } = req.body
    const safeType = type === 'application' ? 'application' : 'standard'

    if (typeof guests !== 'number' || guests < 1) {
      return res.status(400).json({ success: false, message: 'guests must be a positive number' })
    }

    if (typeof priceKobo !== 'number' || priceKobo < 0) {
      return res.status(400).json({ success: false, message: 'priceKobo must be a non-negative number' })
    }

    const existing = await GuestPackage.findOne({ guests, type: safeType })
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `A ${safeType} package for ${guests} guests already exists`,
      })
    }

    const pkg = await GuestPackage.create({ guests, priceKobo, type: safeType })

    res.status(201).json({ success: true, message: 'Package created', package: pkg })
  } catch (error) {
    next(error)
  }
}

interface UpdateGuestPackageBody {
  guests?: number
  priceKobo?: number
  isActive?: boolean
  type?: 'standard' | 'application'
}

// @route   PATCH /api/admin/guest-packages/:id
// @desc    Update a guest package's guest count, price, or active status
export const updateGuestPackage: RequestHandler<{ id: string }, unknown, UpdateGuestPackageBody> = async (
  req,
  res,
  next
) => {
  try {
    const { guests, priceKobo, isActive, type } = req.body
    const update: UpdateGuestPackageBody = {}

    if (guests !== undefined) {
      if (typeof guests !== 'number' || guests < 1) {
        return res.status(400).json({ success: false, message: 'guests must be a positive number' })
      }
      update.guests = guests
    }

    if (type !== undefined) {
      if (type !== 'standard' && type !== 'application') {
        return res.status(400).json({ success: false, message: 'type must be "standard" or "application"' })
      }
      update.type = type
    }

    if (guests !== undefined || type !== undefined) {
      const current = await GuestPackage.findById(req.params.id)
      if (!current) {
        return res.status(404).json({ success: false, message: 'Package not found' })
      }
      const nextGuests = guests ?? current.guests
      const nextType = type ?? current.type
      const conflict = await GuestPackage.findOne({
        _id: { $ne: req.params.id },
        guests: nextGuests,
        type: nextType,
      })
      if (conflict) {
        return res.status(400).json({
          success: false,
          message: `A ${nextType} package for ${nextGuests} guests already exists`,
        })
      }
    }

    if (priceKobo !== undefined) {
      if (typeof priceKobo !== 'number' || priceKobo < 0) {
        return res.status(400).json({ success: false, message: 'priceKobo must be a non-negative number' })
      }
      update.priceKobo = priceKobo
    }

    if (isActive !== undefined) {
      if (typeof isActive !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isActive must be a boolean' })
      }
      update.isActive = isActive
    }

    const pkg = await GuestPackage.findByIdAndUpdate(req.params.id, update, { new: true })

    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found' })
    }

    res.status(200).json({ success: true, message: 'Package updated', package: pkg })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/admin/guest-packages/:id
// @desc    Permanently delete a guest package tier
export const deleteGuestPackage: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    const pkg = await GuestPackage.findByIdAndDelete(req.params.id)

    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found' })
    }

    res.status(200).json({ success: true, message: 'Package deleted' })
  } catch (error) {
    next(error)
  }
}
// @route   POST /api/admin/organizers/refresh-payouts
// @desc    Re-asks Paystack whether it will settle to each organizer, and
//          records the answer. Run it after verifying subaccounts in the
//          Paystack dashboard, or any time the payouts screen looks wrong —
//          nothing tells us when Paystack changes its mind.
export const refreshOrganizerPayouts: RequestHandler = async (_req, res, next) => {
  try {
    const result = await refreshAllPayoutVerifications()
    res.status(200).json({
      success: true,
      ...result,
      message:
        result.unverified > 0
          ? `${result.unverified} organizer(s) cannot be paid by Paystack yet.`
          : 'Every organizer with a bank account can be paid.',
    })
  } catch (error) {
    next(error)
  }
}
