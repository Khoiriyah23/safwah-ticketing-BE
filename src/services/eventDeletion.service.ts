import { Types } from 'mongoose'
import Event from '../models/Event'
import Order from '../models/Order'
import Ticket from '../models/Ticket'
import TicketTier from '../models/TicketTier'

type Outcome = { ok: true } | { ok: false; message: string }

/**
 * Deletes an event, but only when nobody has committed money to it.
 *
 * Both delete paths used to get this wrong. The organizer path checked
 * `stats.totalTicketsSold`, which is only written after tickets are created
 * — so an order that paid but never received tickets left the counter at
 * zero and the event looked safe to delete. The admin path checked nothing
 * at all and deleted the buyers' tickets along with the event.
 *
 * The event is unpublished BEFORE counting. Checkout refuses events that
 * are not published, so this closes the door first; a checkout starting
 * between the count and the delete would otherwise hold seats on an event
 * that no longer exists. If the delete is then refused, the previous status
 * is restored — an organizer who tries to delete a live event should not
 * find it quietly taken offline.
 */
export const deleteEventIfUncommitted = async (
  eventId: Types.ObjectId | string
): Promise<Outcome> => {
  const previous = await Event.findOneAndUpdate(
    { _id: eventId },
    { $set: { status: 'draft' } },
    { new: false }
  )
  if (!previous) return { ok: false, message: 'Event not found' }

  const restore = () =>
    Event.updateOne({ _id: eventId }, { $set: { status: previous.status } })

  // The orders themselves, not a counter derived from them. refund_due is
  // included because those still need the event record for the refund.
  const committed = await Order.countDocuments({
    event: eventId,
    status: { $in: ['paid', 'pending', 'refund_due'] },
  })

  if (committed > 0) {
    await restore()
    return {
      ok: false,
      message: `Cannot delete this event — ${committed} order(s) have been placed against it. Unpublish it instead.`,
    }
  }

  // Belt and braces: free events and comped tickets may not leave an order
  // behind, and a ticket in someone's hand outranks any counter.
  const issued = await Ticket.countDocuments({ event: eventId })
  if (issued > 0) {
    await restore()
    return {
      ok: false,
      message: `Cannot delete this event — ${issued} ticket(s) have been issued. Unpublish it instead.`,
    }
  }

  await Event.findByIdAndDelete(eventId)
  await TicketTier.deleteMany({ event: eventId })
  return { ok: true }
}