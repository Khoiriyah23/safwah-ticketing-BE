import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Everything that reaches outside the database is stubbed. These tests are
// about what the database ends up holding, not about email or QR codes.
vi.mock('../src/services/email.service', () => ({
  sendTicketEmail: vi.fn().mockResolvedValue(undefined),
  sendRefundDueAlert: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../src/services/qrcode.service', () => ({
  generateQrCode: vi.fn().mockResolvedValue('https://qr.test/code.png'),
}))
vi.mock('../src/services/onlineAdmission.service', () => ({
  createAdmissionsForTicket: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../src/services/paystack.service', () => ({
  verifyTransaction: vi.fn(),
  initializeTransaction: vi.fn(),
}))

const { sendRefundDueAlert } = await import('../src/services/email.service')
const { fulfillPaidOrder } = await import('../src/controllers/order.controller')
const { default: Order } = await import('../src/models/Order')
const { default: Event } = await import('../src/models/Event')
const { default: TicketTier } = await import('../src/models/TicketTier')
const { default: Ticket } = await import('../src/models/Ticket')

let mongo: MongoMemoryServer

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  await mongoose.connect(mongo.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongo.stop()
})

beforeEach(async () => {
  for (const c of await mongoose.connection.db!.collections()) await c.deleteMany({})
  vi.clearAllMocks()
})

const oid = () => new mongoose.Types.ObjectId()

/** One event, one tier with `seats` seats, one pending order holding them. */
async function scenario({ seats = 1, quantity = 1, groupSize = 1 } = {}) {
  const event = await Event.create({
    title: 'Test Event',
    description: 'An event that exists only inside this test run.',
    organizer: oid(),
    organizerProfile: oid(),
    paystackSubaccountCode: 'ACCT_test',
    venue: {
      name: 'Test Hall',
      address: '1 Test Road',
      city: 'Lagos',
      state: 'Lagos',
    },
    startDate: new Date(Date.now() + 86_400_000),
    endDate: new Date(Date.now() + 90_000_000),
    status: 'published',
    eventType: 'paid',
  })

  const held = quantity * groupSize
  const tier = await TicketTier.create({
    event: event._id,
    name: 'Regular',
    price: 500_000,
    totalQuantity: seats,
    soldCount: 0,
    heldCount: held,
  })

  const order = await Order.create({
    buyer: oid(),
    event: event._id,
    items: [{ tier: tier._id, tierName: 'Regular', quantity, groupSize, unitPrice: 500_000, subtotal: 500_000 }],
    subtotal: 500_000,
    platformFee: 15_000,
    totalAmount: 515_000,
    status: 'pending',
    paystackReference: 'ref_' + Math.random().toString(36).slice(2),
    buyerSnapshot: { fullName: 'Test Buyer', email: 'buyer@example.com' },
  })

  return { event, tier, order }
}

const payment = () => ({ paidAt: new Date().toISOString(), transactionId: 'txn_1' })

describe('fulfilling a paid order', () => {
  it('creates the tickets once', async () => {
    const { order, tier } = await scenario()
    await fulfillPaidOrder(order, payment())

    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
    const after = await TicketTier.findById(tier._id)
    expect(after!.heldCount).toBe(0)
    expect(after!.soldCount).toBe(1)
  })

  it('does not fulfil the same order twice when two callers race', async () => {
    // The webhook and the verify endpoint, landing together. Both hold a
    // document that says 'pending'; only one write may win.
    const { order, tier } = await scenario()
    const a = await Order.findById(order._id)
    const b = await Order.findById(order._id)

    await Promise.all([fulfillPaidOrder(a!, payment()), fulfillPaidOrder(b!, payment())])

    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
    const after = await TicketTier.findById(tier._id)
    expect(after!.heldCount).toBe(0)
    expect(after!.soldCount).toBe(1)
  })

  it('survives five callers at once', async () => {
    const { order, tier } = await scenario()
    const copies = await Promise.all([1, 2, 3, 4, 5].map(() => Order.findById(order._id)))

    await Promise.all(copies.map((c) => fulfillPaidOrder(c!, payment())))

    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
    const after = await TicketTier.findById(tier._id)
    expect(after!.heldCount).toBe(0)
    expect(after!.soldCount).toBe(1)
  })

  it('counts seats, not tickets, for a group booking', async () => {
    const { order, tier } = await scenario({ seats: 5, quantity: 1, groupSize: 5 })
    await fulfillPaidOrder(order, payment())

    const after = await TicketTier.findById(tier._id)
    expect(after!.heldCount).toBe(0)
    expect(after!.soldCount).toBe(5)
    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
  })

  it('refuses a late payment on a cancelled order', async () => {
    // The hold expired, the seats went back, someone else may hold them now.
    const { order, tier } = await scenario()
    await Order.updateOne({ _id: order._id }, { $set: { status: 'cancelled' } })
    await TicketTier.updateOne({ _id: tier._id }, { $set: { heldCount: 0 } })

    const result = await fulfillPaidOrder(order, payment())

    expect(result.success).toBe(false)
    expect(await Ticket.countDocuments({ order: order._id })).toBe(0)

    const updated = await Order.findById(order._id)
    expect(updated!.status).toBe('refund_due')
    expect(updated!.refundDueReason).toContain('cancelled')

    // Cancelling already released these seats. Marking refund_due must not
    // release them a second time and drive heldCount negative.
    const after = await TicketTier.findById(tier._id)
    expect(after!.soldCount).toBe(0)
    expect(after!.heldCount).toBe(0)
  })

  it('records a refund when its event has been deleted', async () => {
    // This is what stranded 22 orders: marked paid, then the event lookup
    // failed — no tickets, no refund, and the expiry job retrying forever.
    const { order, event, tier } = await scenario()
    await Event.deleteOne({ _id: event._id })

    const result = await fulfillPaidOrder(order, payment())

    expect(result.success).toBe(false)
    expect(await Ticket.countDocuments({ order: order._id })).toBe(0)

    const after = await Order.findById(order._id)
    expect(after!.status).toBe('refund_due')
    expect(after!.refundDueReason).toBe('Event no longer exists')
    // The payment is recorded even though nothing was delivered — whoever
    // processes the refund needs the transaction id.
    expect(after!.paystackTransactionId).toBe('txn_1')

    // It was still pending, so its seats go back rather than being held
    // against a tier nobody can buy from.
    expect((await TicketTier.findById(tier._id))!.heldCount).toBe(0)
  })

  it('alerts the admin once, however many times the webhook retries', async () => {
    const { order, event } = await scenario()
    await Event.deleteOne({ _id: event._id })

    await fulfillPaidOrder(order, payment())
    const second = await Order.findById(order._id)
    await fulfillPaidOrder(second!, payment())

    expect(vi.mocked(sendRefundDueAlert)).toHaveBeenCalledTimes(1)
  })

  it('reports an already-paid order as done without creating more', async () => {
    const { order } = await scenario()
    await fulfillPaidOrder(order, payment())

    const again = await Order.findById(order._id)
    const result = await fulfillPaidOrder(again!, payment())

    expect(result.success).toBe(true)
    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
  })
})