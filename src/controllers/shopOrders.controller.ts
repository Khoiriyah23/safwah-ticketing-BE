import type { RequestHandler } from 'express'
import { Types, type FilterQuery } from 'mongoose'
import Event from '../models/Event'
import MerchOrder, { type IMerchOrder } from '../models/MerchOrder'

// Treat the search text literally ("+" in plus-addresses, "(", "[", ...)
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const FULFILLMENT_STATUSES = ['pending', 'fulfilled', 'shipped', 'delivered']

interface ShopOrdersQuery {
  page?: string
  limit?: string
  search?: string
  status?: string
  eventId?: string
  mode?: string
  from?: string
  to?: string
}

// @route   GET /api/organizers/merch-orders
// @desc    Every paid shop order across the organizer's own events, with
//          filters (search, status, event, delivery type, paid-date range),
//          paging and summary figures for the same filtered set.
export const listOrganizerShopOrders: RequestHandler<
  unknown,
  unknown,
  unknown,
  ShopOrdersQuery
> = async (req, res, next) => {
  try {
    const { page, limit, search, status, eventId, mode, from, to } = req.query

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
        stats: { awaiting: 0, revenue: 0 },
        events: [],
      })
    }

    // Only ever the organizer's own events, even if another eventId is sent
    const eventIds =
      eventId && titleById.has(eventId)
        ? [new Types.ObjectId(eventId)]
        : events.map((e) => e._id)

    const filter: FilterQuery<IMerchOrder> = {
      event: { $in: eventIds },
      status: 'paid',
    }

    if (status && FULFILLMENT_STATUSES.includes(status)) filter.fulfillmentStatus = status
    if (mode === 'pickup' || mode === 'ship') filter.fulfillmentMode = mode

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
      const or: FilterQuery<IMerchOrder>[] = [
        { 'buyerSnapshot.fullName': rx },
        { 'buyerSnapshot.email': rx },
        { 'items.itemName': rx },
      ]
      // An order code is the last 6 characters of the order id
      if (/^[0-9a-f]{6}$/i.test(q)) {
        or.push({
          $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${q}$`, options: 'i' } },
        })
      }
      filter.$or = or
    }

    const [total, awaiting, revenueRows, orders] = await Promise.all([
      MerchOrder.countDocuments(filter),
      MerchOrder.countDocuments({ $and: [filter, { fulfillmentStatus: 'pending' }] }),
      MerchOrder.aggregate<{ _id: null; revenue: number }>([
        { $match: filter as Record<string, unknown> },
        { $group: { _id: null, revenue: { $sum: '$subtotal' } } },
      ]),
      MerchOrder.find(filter)
        .select('-platformFee -paystackFee -totalAmount')
        .sort({ paidAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
    ])

    res.status(200).json({
      success: true,
      orders: orders.map((o) => ({ ...o, eventTitle: titleById.get(String(o.event)) ?? '' })),
      total,
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
      // revenue = what the organizer sold (item totals), not what buyers paid
      stats: { awaiting, revenue: revenueRows[0]?.revenue ?? 0 },
      events: eventList,
    })
  } catch (error) {
    next(error)
  }
}
