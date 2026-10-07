import type Agenda from 'agenda'
import MerchOrder from '../models/MerchOrder'
import MerchItem from '../models/MerchItem'
import { verifyTransaction } from '../services/paystack.service'
import { fulfillPaidMerchOrder } from '../controllers/merchOrder.controller'

// Merch checkouts hold stock for 10 minutes (MerchOrder.expiresAt). If the
// buyer never pays, this job cancels the order and releases the held stock so
// abandoned checkouts can't make an item look sold out.
const defineExpireMerchOrdersJob = (agenda: Agenda): void => {
  agenda.define('expire-stale-merch-orders', async () => {
    const now = new Date()
    const staleOrders = await MerchOrder.find({
      status: 'pending',
      expiresAt: { $lte: now },
    })
    if (staleOrders.length === 0) return

    let expired = 0
    let rescued = 0

    for (const order of staleOrders) {
      // Paid on Paystack but never marked paid (webhook and verify both missed)?
      // Rescue it instead of cancelling a real, paid order.
      if (order.paystackReference) {
        try {
          const verification = await verifyTransaction(order.paystackReference)
          if (verification.status === 'success') {
            if (verification.amount === order.totalAmount) {
              await fulfillPaidMerchOrder(order, {
                paidAt: String(verification.paid_at ?? new Date().toISOString()),
                transactionId: String(verification.id ?? ''),
              })
              rescued += 1
              continue
            }
            console.error(
              `Amount mismatch rescuing merch order ${order._id}: expected ${order.totalAmount}, got ${verification.amount}`
            )
          }
        } catch (err) {
          console.error(
            `Paystack verify failed for merch order ${order._id}, proceeding with normal expiry`,
            err
          )
        }
      }

      // Claim the order atomically so two sweeps can never release the same hold twice.
      const claimed = await MerchOrder.findOneAndUpdate(
        { _id: order._id, status: 'pending' },
        { status: 'cancelled', cancelledAt: now },
        { new: true }
      )
      if (!claimed) continue

      for (const item of claimed.items) {
        if (item.variantLabel) {
          await MerchItem.updateOne(
            { _id: item.merchItem, 'variants.label': item.variantLabel },
            { $inc: { 'variants.$.heldCount': -item.quantity } }
          )
        } else {
          await MerchItem.findByIdAndUpdate(item.merchItem, {
            $inc: { heldCount: -item.quantity },
          })
        }
      }
      expired += 1
    }

    if (expired > 0 || rescued > 0) {
      console.log(`Expired ${expired} stale merch order(s), rescued ${rescued} paid merch order(s)`)
    }
  })
}

export default defineExpireMerchOrdersJob
