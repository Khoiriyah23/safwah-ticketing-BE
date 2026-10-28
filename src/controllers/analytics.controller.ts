import type { RequestHandler } from 'express'
import type { PipelineStage } from 'mongoose'
import PageView from '../models/PageView'
import Order from '../models/Order'
import MerchOrder from '../models/MerchOrder'
import Event from '../models/Event'
import User from '../models/User'

// ---------------------------------------------------------------------
// Visitor tracking (public) + visitor / sales stats (admin).
// All money values are in kobo; the dashboard converts to naira.
// ---------------------------------------------------------------------

const BOT_RE = /bot|crawl|spider|slurp|headless|preview|monitor|curl|wget/i
const VISITOR_ID_RE = /^[a-zA-Z0-9-]{16,64}$/

const dayKey = (d: Date): string => d.toISOString().slice(0, 10)

const lastDayKeys = (days: number): string[] => {
  const since = new Date()
  since.setUTCHours(0, 0, 0, 0)
  since.setUTCDate(since.getUTCDate() - (days - 1))
  const keys: string[] = []
  for (let i = 0; i < days; i++) {
    const d = new Date(since)
    d.setUTCDate(d.getUTCDate() + i)
    keys.push(dayKey(d))
  }
  return keys
}

// @route   POST /api/analytics/track
// @desc    Record an anonymous page view. Never errors to the client.
export const trackPageView: RequestHandler = async (req, res) => {
  try {
    const { visitorId, path } = (req.body ?? {}) as { visitorId?: unknown; path?: unknown }
    const ua = req.get('user-agent') || ''

    if (
      typeof visitorId === 'string' &&
      VISITOR_ID_RE.test(visitorId) &&
      typeof path === 'string' &&
      path.startsWith('/') &&
      path.length <= 200 &&
      !path.startsWith('/admin') &&
      !BOT_RE.test(ua)
    ) {
      const cleanPath = path.split('?')[0].split('#')[0] || '/'
      const day = dayKey(new Date())
      await PageView.updateOne(
        { visitorId, path: cleanPath, day },
        { $setOnInsert: { visitorId, path: cleanPath, day, createdAt: new Date() } },
        { upsert: true }
      )
    }
  } catch {
    // Tracking must never break the site; a duplicate-key race is harmless.
  }
  res.status(200).json({ success: true })
}

const uniqueVisitorsSince = async (fromDay?: string): Promise<number> => {
  const result = await PageView.aggregate<{ n: number }>([
    { $match: fromDay ? { day: { $gte: fromDay } } : {} },
    { $group: { _id: '$visitorId' } },
    { $count: 'n' },
  ])
  return result[0]?.n ?? 0
}

// @route   GET /api/admin/stats/visitors
// @desc    Unique visitors (today / 7d / 30d / all time), daily series, top pages
export const getVisitorStats: RequestHandler = async (_req, res, next) => {
  try {
    const days = lastDayKeys(30)
    const [today, last7, last30, allTime, dailyRows, topPages] = await Promise.all([
      uniqueVisitorsSince(days[29]),
      uniqueVisitorsSince(days[23]),
      uniqueVisitorsSince(days[0]),
      uniqueVisitorsSince(),
      PageView.aggregate<{ _id: string; visitors: number }>([
        { $match: { day: { $gte: days[0] } } },
        { $group: { _id: { day: '$day', v: '$visitorId' } } },
        { $group: { _id: '$_id.day', visitors: { $sum: 1 } } },
      ]),
      PageView.aggregate<{ _id: string; visitors: number }>([
        { $match: { day: { $gte: days[0] } } },
        { $group: { _id: '$path', visitors: { $sum: 1 } } },
        { $sort: { visitors: -1 } },
        { $limit: 8 },
      ]),
    ])

    const byDay = new Map(dailyRows.map((r) => [r._id, r.visitors]))

    res.status(200).json({
      success: true,
      visitors: { today, last7, last30, allTime },
      days,
      daily: days.map((d) => byDay.get(d) ?? 0),
      topPages: topPages.map((p) => ({ path: p._id, visitors: p.visitors })),
    })
  } catch (error) {
    next(error)
  }
}

// ---------------------------------------------------------------------
// Sales flow
// ---------------------------------------------------------------------

type DaySales = { _id: string; sales: number; orders: number }
type EventSales = { _id: unknown; sales: number; orders: number }
type StatusCount = { _id: string; count: number }
type RecentRow = {
  _id: unknown
  event: unknown
  amount: number
  paidAt: Date
  buyer?: string
  item?: string
  qty?: number
}

const paidByDay = (since: Date): PipelineStage[] => [
  { $match: { status: 'paid', paidAt: { $gte: since } } },
  {
    $group: {
      _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } },
      sales: { $sum: '$subtotal' },
      orders: { $sum: 1 },
    },
  },
]

const paidByEvent = (since: Date): PipelineStage[] => [
  { $match: { status: 'paid', paidAt: { $gte: since } } },
  { $group: { _id: '$event', sales: { $sum: '$subtotal' }, orders: { $sum: 1 } } },
]

const statusCounts = (since: Date): PipelineStage[] => [
  { $match: { createdAt: { $gte: since } } },
  { $group: { _id: '$status', count: { $sum: 1 } } },
]

const toStatusObject = (rows: StatusCount[]): Record<string, number> =>
  Object.fromEntries(rows.map((r) => [r._id, r.count]))

// @route   GET /api/admin/stats/sales
// @desc    Last-30-day sales flow: ticket vs shop sales per day, funnel,
//          top events / organizers, recent orders. Organizer sales =
//          order subtotal (excludes platform and Paystack fees).
export const getSalesStats: RequestHandler = async (_req, res, next) => {
  try {
    const days = lastDayKeys(30)
    const since = new Date(`${days[0]}T00:00:00.000Z`)

    const [
      ticketDays,
      shopDays,
      ticketFunnel,
      shopFunnel,
      ticketEvents,
      shopEvents,
      recentTickets,
      recentShop,
    ] = await Promise.all([
      Order.aggregate<DaySales>(paidByDay(since)),
      MerchOrder.aggregate<DaySales>(paidByDay(since)),
      Order.aggregate<StatusCount>(statusCounts(since)),
      MerchOrder.aggregate<StatusCount>(statusCounts(since)),
      Order.aggregate<EventSales>(paidByEvent(since)),
      MerchOrder.aggregate<EventSales>(paidByEvent(since)),
      Order.aggregate<RecentRow>([
        { $match: { status: 'paid' } },
        { $sort: { paidAt: -1 } },
        { $limit: 10 },
        {
          $project: {
            event: 1,
            paidAt: 1,
            amount: '$totalAmount',
            buyer: '$buyerSnapshot.fullName',
            item: { $arrayElemAt: ['$items.tierName', 0] },
            qty: { $sum: '$items.quantity' },
          },
        },
      ]),
      MerchOrder.aggregate<RecentRow>([
        { $match: { status: 'paid' } },
        { $sort: { paidAt: -1 } },
        { $limit: 10 },
        {
          $project: {
            event: 1,
            paidAt: 1,
            amount: '$totalAmount',
            buyer: '$buyerSnapshot.fullName',
            item: { $arrayElemAt: ['$items.itemName', 0] },
            qty: { $sum: '$items.quantity' },
          },
        },
      ]),
    ])

    const ticketDayMap = new Map(ticketDays.map((r) => [r._id, r]))
    const shopDayMap = new Map(shopDays.map((r) => [r._id, r]))

    // Merge per-event totals from tickets and shop.
    const perEvent = new Map<string, { ticketSales: number; shopSales: number; orders: number }>()
    const bump = (rows: EventSales[], kind: 'ticketSales' | 'shopSales') => {
      for (const r of rows) {
        const id = String(r._id)
        const cur = perEvent.get(id) ?? { ticketSales: 0, shopSales: 0, orders: 0 }
        cur[kind] += r.sales
        cur.orders += r.orders
        perEvent.set(id, cur)
      }
    }
    bump(ticketEvents, 'ticketSales')
    bump(shopEvents, 'shopSales')

    const recent = [
      ...recentTickets.map((r) => ({ ...r, kind: 'ticket' as const })),
      ...recentShop.map((r) => ({ ...r, kind: 'shop' as const })),
    ]
      .sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())
      .slice(0, 10)

    const eventIds = Array.from(
      new Set([...perEvent.keys(), ...recent.map((r) => String(r.event))])
    )
    const events = await Event.find({ _id: { $in: eventIds } }).select('title organizer')
    const eventInfo = new Map(
      events.map((e) => [String(e._id), { title: e.title, organizer: String(e.organizer) }])
    )

    const organizerIds = Array.from(new Set(Array.from(eventInfo.values()).map((e) => e.organizer)))
    const organizers = await User.find({ _id: { $in: organizerIds } }).select('fullName')
    const organizerName = new Map(organizers.map((u) => [String(u._id), u.fullName]))

    const topEvents = Array.from(perEvent.entries())
      .map(([id, v]) => ({
        eventId: id,
        title: eventInfo.get(id)?.title ?? 'Deleted event',
        organizer: organizerName.get(eventInfo.get(id)?.organizer ?? '') ?? 'Unknown',
        ticketSales: v.ticketSales,
        shopSales: v.shopSales,
        total: v.ticketSales + v.shopSales,
        orders: v.orders,
      }))
      .sort((a, b) => b.total - a.total)

    const perOrganizer = new Map<string, { name: string; total: number; orders: number; events: number }>()
    for (const e of topEvents) {
      const orgId = eventInfo.get(e.eventId)?.organizer ?? 'unknown'
      const cur = perOrganizer.get(orgId) ?? { name: e.organizer, total: 0, orders: 0, events: 0 }
      cur.total += e.total
      cur.orders += e.orders
      cur.events += 1
      perOrganizer.set(orgId, cur)
    }
    const topOrganizers = Array.from(perOrganizer.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5)

    res.status(200).json({
      success: true,
      days,
      ticketSales: days.map((d) => ticketDayMap.get(d)?.sales ?? 0),
      shopSales: days.map((d) => shopDayMap.get(d)?.sales ?? 0),
      funnel: {
        tickets: toStatusObject(ticketFunnel),
        shop: toStatusObject(shopFunnel),
      },
      topEvents: topEvents.slice(0, 5),
      topOrganizers,
      recentOrders: recent.map((r) => ({
        kind: r.kind,
        buyer: r.buyer ?? 'Guest',
        item: r.item ?? '',
        quantity: r.qty ?? 1,
        amount: r.amount,
        paidAt: r.paidAt,
        event: eventInfo.get(String(r.event))?.title ?? 'Deleted event',
      })),
    })
  } catch (error) {
    next(error)
  }
}
