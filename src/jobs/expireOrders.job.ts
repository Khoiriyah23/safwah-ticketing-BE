import type Agenda from 'agenda'
import Order from '../models/Order'
import TicketTier from '../models/TicketTier'
import { verifyTransaction } from '../services/paystack.service'
import { fulfillPaidOrder, markRefundDue } from '../controllers/order.controller'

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
    let heldForRetry = 0
    let refundDue = 0

    for (const order of staleOrders) {
      if (order.paystackReference) {
        let verification
        try {
          verification = await verifyTransaction(order.paystackReference)
        } catch (err) {
          // Paystack is unreachable, so we do not know whether this buyer
          // paid. Cancelling now would release seats belonging to an order
          // that may well have succeeded, and the buyer would be charged
          // for a ticket someone else can buy. Leave it pending; the sweep
          // runs again in a minute.
          console.error(
            `Paystack verify failed for order ${order._id} — leaving it pending for the next run`,
            err
          )
          heldForRetry += 1
          continue
        }

        if (verification.status === 'success') {
          // A 'success' alone is not enough. Someone who paid a different
          // amount from what the order says has not paid for this order,
          // and issuing a ticket for it would be giving stock away.
          if (verification.amount !== order.totalAmount) {
            console.error(
              `Amount mismatch rescuing order ${order._id}: expected ${order.totalAmount}, Paystack reports ${verification.amount}`
            )
            await markRefundDue(
              order,
              {
                paidAt: String(verification.paid_at ?? new Date().toISOString()),
                transactionId: String(verification.id ?? ''),
              },
              `Paid ${verification.amount} against an order for ${order.totalAmount}`
            )
            refundDue += 1
            continue
          }

          console.warn(
            `Order ${order._id} was paid on Paystack (ref ${order.paystackReference}) but never marked paid — rescuing`
          )

          const result = await fulfillPaidOrder(order, {
            paidAt: String(verification.paid_at ?? new Date().toISOString()),
            transactionId: String(verification.id ?? ''),
          })

          // Counted as rescued only when tickets actually exist now. This
          // used to increment regardless, so a run that fulfilled nothing
          // still reported successes.
          if (result.success) {
            rescued += 1
          } else {
            console.error(`Rescue failed for order ${order._id}: ${result.message}`)
            refundDue += 1
          }
          continue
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

    if (actuallyExpired > 0 || rescued > 0 || heldForRetry > 0 || refundDue > 0) {
      console.log(
        `Expired ${actuallyExpired} stale order(s), rescued ${rescued}, held ${heldForRetry} for retry, ${refundDue} awaiting refund`
      )
    }
  })
}

export default defineExpireOrdersJob