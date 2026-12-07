import type Agenda from 'agenda'
import Order from '../models/Order'
import TicketTier from '../models/TicketTier'
import { verifyTransaction } from '../services/paystack.service'
import { fulfillPaidOrder } from '../controllers/order.controller'

const defineExpireOrdersJob = (agenda: Agenda): void => {
  agenda.define('expire-stale-orders', async () => {
    const now = new Date()
    const staleOrders = await Order.find({
      status: 'pending',
      expiresAt: { $lte: now },
    })
    if (staleOrders.length === 0) return

    let actuallyExpired = 0
    let rescued = 0

    for (const order of staleOrders) {
      if (order.paystackReference) {
        try {
          const verification = await verifyTransaction(order.paystackReference)
          if (verification.status === 'success') {
            console.warn(
              `Order ${order._id} was paid on Paystack (ref ${order.paystackReference}) but never marked paid — rescuing`
            )
            await fulfillPaidOrder(order, {
              paidAt: String(verification.paid_at ?? new Date().toISOString()),
              transactionId: String(verification.id ?? ''),            })
            rescued += 1
            continue
          }
        } catch (err) {
          console.error(`Paystack verify failed for order ${order._id}, proceeding with normal expiry`, err)
        }
      }

      const claimed = await Order.findOneAndUpdate(
        { _id: order._id, status: 'pending' },
        { status: 'cancelled', cancelledAt: now },
        { new: true }
      )
      if (!claimed) continue

      for (const item of claimed.items) {
                await TicketTier.findByIdAndUpdate(item.tier, {
          $inc: { heldCount: -(item.quantity * (item.groupSize || 1)) },
        })
      }
      actuallyExpired += 1
    }

    if (actuallyExpired > 0 || rescued > 0) {
      console.log(`Expired ${actuallyExpired} stale order(s), rescued ${rescued} incorrectly-stale order(s)`)
    }
  })
}
export default defineExpireOrdersJob