import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { deleteEventIfUncommitted } = await import('../src/services/eventDeletion.service')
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
})

const oid = () => new mongoose.Types.ObjectId()

async function publishedEvent() {
  const event = await Event.create({
    title: 'Deletable Event',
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
    totalQuantity: 50,
  })
  return { event, tier }
}

const orderOn = (eventId: mongoose.Types.ObjectId, tierId: mongoose.Types.ObjectId, status: string) =>
  Order.create({
    buyer: oid(),
    event: eventId,
    items: [{ tier: tierId, tierName: 'Regular', quantity: 1, groupSize: 1, unitPrice: 500_000, subtotal: 500_000 }],
    subtotal: 500_000,
    platformFee: 15_000,
    totalAmount: 515_000,
    status,
    buyerSnapshot: { fullName: 'Test Buyer', email: 'buyer@example.com' },
  })

describe('deleting an event', () => {
  it('deletes one nobody has ordered from', async () => {
    const { event, tier } = await publishedEvent()

    const outcome = await deleteEventIfUncommitted(event._id)

    expect(outcome.ok).toBe(true)
    expect(await Event.countDocuments({ _id: event._id })).toBe(0)
    expect(await TicketTier.countDocuments({ _id: tier._id })).toBe(0)
  })

  for (const status of ['paid', 'pending', 'refund_due']) {
    it(`refuses when a ${status} order exists`, async () => {
      const { event, tier } = await publishedEvent()
      await orderOn(event._id, tier._id, status)

      const outcome = await deleteEventIfUncommitted(event._id)

      expect(outcome.ok).toBe(false)
      expect(await Event.countDocuments({ _id: event._id })).toBe(1)
      expect(await TicketTier.countDocuments({ _id: tier._id })).toBe(1)
    })
  }

  it('puts the event back on sale when it refuses', async () => {
    // The event is unpublished before counting, to stop a checkout starting
    // mid-delete. An organizer who tries this on a live event must not find
    // it quietly taken offline.
    const { event, tier } = await publishedEvent()
    await orderOn(event._id, tier._id, 'paid')

    await deleteEventIfUncommitted(event._id)

    expect((await Event.findById(event._id))!.status).toBe('published')
  })

  it('refuses when a ticket has been issued, even with no order', async () => {
    // Free events and comped tickets may leave no order behind. A ticket in
    // someone's hand outranks any counter.
    const { event } = await publishedEvent()
    await Ticket.create({ event: event._id, buyer: oid() })

    const outcome = await deleteEventIfUncommitted(event._id)

    expect(outcome.ok).toBe(false)
    expect(await Event.countDocuments({ _id: event._id })).toBe(1)
  })

  it('still deletes when only a cancelled order exists', async () => {
    // Cancelled orders took no money and hold no seats.
    const { event, tier } = await publishedEvent()
    await orderOn(event._id, tier._id, 'cancelled')

    const outcome = await deleteEventIfUncommitted(event._id)

    expect(outcome.ok).toBe(true)
    expect(await Event.countDocuments({ _id: event._id })).toBe(0)
  })
})