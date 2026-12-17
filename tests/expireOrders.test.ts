import type Agenda from 'agenda'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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

const { verifyTransaction } = await import('../src/services/paystack.service')
const { default: defineExpireOrdersJob } = await import('../src/jobs/expireOrders.job')
const { default: Order } = await import('../src/models/Order')
const { default: Event } = await import('../src/models/Event')
const { default: TicketTier } = await import('../src/models/TicketTier')
const { default: Ticket } = await import('../src/models/Ticket')

// The job registers a handler with Agenda. Capture it so the test can run
// the real thing rather than a copy of its logic.
let runSweep: () => Promise<void>
const fakeAgenda = {
  define: (_name: string, fn: () => Promise<void>) => {
    runSweep = fn
  },
} as unknown as Agenda

let mongo: MongoMemoryServer

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  await mongoose.connect(mongo.getUri())
  defineExpireOrdersJob(fakeAgenda)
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

/** An event, a tier holding one seat, and an order that expired a minute ago. */
async function staleOrder({ reference = 'ref_test' } = {}) {
  const event = await Event.create({
    title: 'Test Event',
    description: 'An event that exists only inside this test run.',
    organizer: oid(),
    organizerProfile: oid(),
    paystackSubaccountCode: 'ACCT_test',
    venue: { name: 'Test Hall', address: '1 Test Road', city: 'Lagos', state: 'Lagos' },
    startDate: new Date(Date.now() + 86_400_000),
    endDate: new Date(Date.now() + 90_000_000),
    status: 'published',
    eventType: 'paid',
  })
  const tier = await TicketTier.create({
    event: event._id,
    name: 'Regular',
    price: 500_000,
    totalQuantity: 10,
    heldCount: 1,
  })
  const order = await Order.create({
    buyer: oid(),
    event: event._id,
    items: [{ tier: tier._id, tierName: 'Regular', quantity: 1, groupSize: 1, unitPrice: 500_000, subtotal: 500_000 }],
    subtotal: 500_000,
    platformFee: 15_000,
    totalAmount: 515_000,
    status: 'pending',
    paystackReference: reference,
    expiresAt: new Date(Date.now() - 60_000),
    buyerSnapshot: { fullName: 'Test Buyer', email: 'buyer@example.com' },
  })
  return { event, tier, order }
}

describe('the stale-order sweep', () => {
  it('leaves an order pending when Paystack cannot be reached', async () => {
    // We do not know whether this buyer paid. Cancelling would release
    // seats for an order that may have succeeded.
    const { order, tier } = await staleOrder()
    vi.mocked(verifyTransaction).mockRejectedValue(new Error('socket timed out'))

    await runSweep()

    const after = await Order.findById(order._id)
    expect(after!.status).toBe('pending')
    expect((await TicketTier.findById(tier._id))!.heldCount).toBe(1)
  })

  it('does not issue tickets when the amount paid is wrong', async () => {
    const { order, tier } = await staleOrder()
    vi.mocked(verifyTransaction).mockResolvedValue({
      status: 'success',
      amount: 100_000, // order is for 515,000
      reference: 'ref_test',
      paid_at: new Date().toISOString(),
    })

    await runSweep()

    expect(await Ticket.countDocuments({ order: order._id })).toBe(0)
    const after = await Order.findById(order._id)
    expect(after!.status).toBe('refund_due')
    expect((await TicketTier.findById(tier._id))!.soldCount).toBe(0)
  })

  it('rescues an order that really was paid', async () => {
    const { order, tier } = await staleOrder()
    vi.mocked(verifyTransaction).mockResolvedValue({
      status: 'success',
      amount: 515_000,
      reference: 'ref_test',
      paid_at: new Date().toISOString(),
    })

    await runSweep()

    const after = await Order.findById(order._id)
    expect(after!.status).toBe('paid')
    expect(await Ticket.countDocuments({ order: order._id })).toBe(1)
    const tierAfter = await TicketTier.findById(tier._id)
    expect(tierAfter!.soldCount).toBe(1)
    expect(tierAfter!.heldCount).toBe(0)
  })

  it('cancels and releases an order that was never paid', async () => {
    const { order, tier } = await staleOrder()
    vi.mocked(verifyTransaction).mockResolvedValue({
      status: 'abandoned',
      amount: 0,
      reference: 'ref_test',
    })

    await runSweep()

    const after = await Order.findById(order._id)
    expect(after!.status).toBe('cancelled')
    expect((await TicketTier.findById(tier._id))!.heldCount).toBe(0)
  })
})