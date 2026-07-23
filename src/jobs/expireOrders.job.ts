import type Agenda from 'agenda'
import Order from '../models/Order'
import TicketTier from '../models/TicketTier'

const defineExpireOrdersJob = (agenda: Agenda): void => {
  agenda.define('expire-stale-orders', async () => {
    const now = new Date()

    // Find candidate stale orders first (read-only, just to know what to try)
    const staleOrders = await Order.find({
      status: 'pending',
      expiresAt: { $lte: now },
    })

    if (staleOrders.length === 0) return

    let actuallyExpired = 0

    for (const order of staleOrders) {
      // ATOMIC CLAIM — only proceed if THIS call is the one that successfully
      // flips status from 'pending' to 'cancelled'. If another run of this
      // job (or a webhook marking it 'paid' in the same instant) already
      // changed the status, this returns null and we skip it entirely.
      // This prevents heldCount from ever being decremented twice for the
      // same order, even if the job overlaps itself or races a webhook.
      const claimed = await Order.findOneAndUpdate(
        { _id: order._id, status: 'pending' },
        { status: 'cancelled', cancelledAt: now },
        { new: true }
      )

      if (!claimed) continue // someone else already processed this order

      // Only now, having safely claimed the order, release the held tickets
      for (const item of claimed.items) {
        await TicketTier.findByIdAndUpdate(item.tier, {
          $inc: { heldCount: -item.quantity },
        })
      }

      actuallyExpired += 1
    }

    if (actuallyExpired > 0) {
      console.log(`Expired ${actuallyExpired} stale order(s)`)
    }
  })
}

export default defineExpireOrdersJob
