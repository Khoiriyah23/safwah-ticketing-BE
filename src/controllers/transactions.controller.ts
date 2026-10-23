import type { RequestHandler } from 'express'
import { Types, type FilterQuery } from 'mongoose'
import Event from '../models/Event'
import Order, { type IOrder } from '../models/Order'

// Treat the search text literally ("+" in plus-addresses, "(", "[", ...)
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const VISIBLE_STATUSES = ['paid', 'refunded']

interface TransactionsQuery {
  page?: string
  limit?: string
  search?: string
  status?: string
  eventId?: string
  from?: string
  to?: string
}

// @route   GET /api/organizers/transactions
// @desc    The organizer's own ticket sales across their events, with filters
//          (search, status, event, paid-date range), paging and summary
//          figures for the same filtered set.
//          Organizers only ever see what they sold (the order subtotal).
//          Platform fees, Paystack fees, the buyer-paid total and payment
//          references are stripped out here, on the server, so they can never
//          reach an organizer's browser.
export const listOrganizerTransactions: RequestHandler<
  unknown,
  unknown,
  unknown,
  TransactionsQuery
> = async (req, res, next) => {
  try {
    const { page, limit, search, status, eventId, from, to } = req.query

    const events = await Event.find({ organizer: req.user!._id }).select('_id title')
    const eventList = events.map((e) => ({ _id: String(e._id), title: e.title }))
    const titleById = new Map(eventList.map((e) => [e._id, e.title]))

    const pageNum = Math.max(Number(page) || 1, 1)
    const limitNum = Math.min(Math.max(Number(limit) || 25, 1), 100)

    if (events.length === 0) {
      return res.status(200).json({
        success: true,
        orders: [],
        total: 0,
        page: pageNum,
        totalPages: 1,
        stats: { sales: 0, refunded: 0 },
        events: [],
      })
    }

    // Only ever the organizer's own events, even if another eventId is sent
    const eventIds =
      eventId && titleById.has(eventId)
        ? [new Types.ObjectId(eventId)]
        : events.map((e) => e._id)

    const filter: FilterQuery<IOrder> = {
      event: { $in: eventIds },
      status: status && VISIBLE_STATUSES.includes(status) ? status : { $in: VISIBLE_STATUSES },
    }

    // Dates are calendar days in Nigeria (UTC+1, no daylight saving)
    const paidAt: { $gte?: Date; $lte?: Date } = {}
    if (from && DATE_ONLY.test(from)) {
      const d = new Date(`${from}T00:00:00+01:00`)
      if (!isNaN(d.getTime())) paidAt.$gte = d
    }
    if (to && DATE_ONLY.test(to)) {
      const d = new Date(`${to}T23:59:59.999+01:00`)
      if (!isNaN(d.getTime())) paidAt.$lte = d
    }
    if (paidAt.$gte || paidAt.$lte) filter.paidAt = paidAt

    const q = search?.trim()
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' }
      const or: FilterQuery<IOrder>[] = [
        { 'buyerSnapshot.fullName': rx },
        { 'buyerSnapshot.email': rx },
        { 'items.tierName': rx },
      ]
      // A transaction code is the last 6 characters of the order id
      if (/^[0-9a-f]{6}$/i.test(q)) {
        or.push({
          $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${q}$`, options: 'i' } },
        })
      }
      filter.$or = or
    }

    const [total, amountRows, orders] = await Promise.all([
      Order.countDocuments(filter),
      Order.aggregate<{ _id: string; amount: number }>([
        { $match: filter as Record<string, unknown> },
        { $group: { _id: '$status', amount: { $sum: '$subtotal' } } },
      ]),
      Order.find(filter)
        .select(
          '-platformFee -paystackFee -totalAmount -paystackReference -paystackTransactionId -buyer -expiresAt'
        )
        .sort({ paidAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
    ])

    const amountFor = (s: string) => amountRows.find((r) => r._id === s)?.amount ?? 0

    res.status(200).json({
      success: true,
      orders: orders.map((o) => ({ ...o, eventTitle: titleById.get(String(o.event)) ?? '' })),
      total,
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
      // sales = what the organizer sold (item totals), not what buyers paid
      stats: { sales: amountFor('paid'), refunded: amountFor('refunded') },
      events: eventList,
    })
  } catch (error) {
    next(error)
  }
}
