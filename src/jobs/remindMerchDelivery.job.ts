import type Agenda from 'agenda'
import MerchOrder from '../models/MerchOrder'
import Event from '../models/Event'
import User from '../models/User'
import { env } from '../config/env'
import { sendMerchDeliveryReminderEmail } from '../services/email.service'

const REMIND_AFTER_DAYS = 7

// Daily sweep: merch orders that were marked shipped over a week ago and never
// marked delivered. One reminder email per event (however many orders are
// overdue), and each order is only ever reminded about once.
const defineRemindMerchDeliveryJob = (agenda: Agenda): void => {
  agenda.define('remind-undelivered-merch-orders', async () => {
    const cutoff = new Date(Date.now() - REMIND_AFTER_DAYS * 24 * 60 * 60 * 1000)

    const overdue = await MerchOrder.find({
      status: 'paid',
      fulfillmentMode: 'ship',
      fulfillmentStatus: 'shipped',
      deliveryReminderSentAt: null,
      // Orders shipped before shippedAt existed only have fulfilledAt.
      $or: [{ shippedAt: { $lte: cutoff } }, { shippedAt: null, fulfilledAt: { $lte: cutoff } }],
    }).select('_id event')

    if (overdue.length === 0) return

    const orderIdsByEvent = new Map<string, string[]>()
    for (const order of overdue) {
      const eventId = order.event.toString()
      orderIdsByEvent.set(eventId, [...(orderIdsByEvent.get(eventId) ?? []), order._id.toString()])
    }

    let reminded = 0
    for (const [eventId, orderIds] of orderIdsByEvent) {
      try {
        const event = await Event.findById(eventId).select('title organizer')
        if (!event) continue
        const organizer = await User.findById(event.organizer).select('fullName email')
        if (!organizer?.email) continue

        await sendMerchDeliveryReminderEmail({
          organizer: { fullName: organizer.fullName || 'there', email: organizer.email },
          eventTitle: event.title,
          count: orderIds.length,
          ordersUrl: `${env.frontendUrl}/organizer/events/${eventId}/merch-orders`,
        })

        // Only mark as reminded once the email actually went out.
        await MerchOrder.updateMany(
          { _id: { $in: orderIds } },
          { $set: { deliveryReminderSentAt: new Date() } }
        )
        reminded += 1
      } catch (err) {
        console.error(`Merch delivery reminder failed for event ${eventId}`, err)
      }
    }

    if (reminded > 0) {
      console.log(`Sent merch delivery reminders for ${reminded} event(s)`)
    }
  })
}

export default defineRemindMerchDeliveryJob
