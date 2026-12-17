import { cleanCheckoutAnswers } from '../utils/checkoutAnswers'
import crypto from 'crypto'
import type { RequestHandler, Response } from 'express'
import Order, { type OrderItem, type OrderDocument } from '../models/Order'
import Event from '../models/Event'
import TicketTier from '../models/TicketTier'
import Ticket, { type TicketDocument } from '../models/Ticket'
import * as paystackService from '../services/paystack.service'
import * as qrcodeService from '../services/qrcode.service'
import * as emailService from '../services/email.service'
import * as feeService from '../services/fee.service'
import { createAdmissionsForTicket } from '../services/onlineAdmission.service'
import EventApplication from '../models/EventApplication'
import { handleMerchWebhook } from './merchOrder.controller'
import { env } from '../config/env'

// Thrown inside the hold loop when a tier can't be reserved — carries the
// HTTP status so the catch block can roll back and answer correctly.
class HoldFailure extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

interface CheckoutBody {
  eventId?: string
  items?: Array<{ tierId?: string; quantity?: number; groupSize?: number }>
}

// @route   POST /api/orders/checkout
// @desc    Step 1 of checkout — atomically hold the requested tickets and
//          create a pending Order. No payment has happened yet.
// Requires: protect middleware (req.user must exist)
//
// Body shape:
// {
//   eventId: "...",
//   items: [{ tierId: "...", quantity: 2 }, { tierId: "...", quantity: 1 }]
// }
export const checkout: RequestHandler<unknown, unknown, CheckoutBody> = async (req, res, next) => {
  try {
    const { eventId, items } = req.body
    const user = req.user!

    if (!user.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email address before purchasing tickets',
      })
    }

    // Step 1 — basic request shape validation
    if (!eventId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'eventId and at least one item are required',
      })
    }

    for (const item of items) {
      if (!item.tierId || !item.quantity || item.quantity < 1) {
        return res.status(400).json({
          success: false,
          message: 'Each item must have a valid tierId and quantity of at least 1',
        })
      }
    }

    // Step 2 — confirm the event exists and is actually published
    const event = await Event.findById(eventId)

    if (!event || event.status !== 'published') {
      return res.status(404).json({
        success: false,
        message: 'Event not found or not currently on sale',
      })
    }

        if (new Date(event.endDate) < new Date()){
      return res.status(400).json({
        success: false,
        message: 'This event has already ended',
      })
    }

    if (event.applicationRequired) {
      const application = await EventApplication.findOne({ event: eventId, applicant: user._id })
      if (!application || application.status !== 'approved') {
        return res.status(403).json({
          success: false,
          message: 'You must apply and be approved before purchasing a ticket for this event',
        })
      }
    }
    // Registration closed only blocks NEW buyers. On application-gated
    // events, already-approved applicants passed the check above and may
    // still complete their purchase.
    if (event.registrationClosed && !event.applicationRequired) {
      return res.status(403).json({
        success: false,
        message: 'Registration for this event is closed',
      })
    }

    // Step 2b — checkout extras: check the buyer's answers to the organizer's questions
    // before any tickets are held, so a bad answer never leaves a hold behind.
    const answersResult = cleanCheckoutAnswers(
      event.checkoutFields,
      (req.body as unknown as { answers?: unknown }).answers
    )
    if ('error' in answersResult) {
      return res.status(400).json({ success: false, message: answersResult.error })
    }

    // Step 3 — atomically hold each tier's tickets, one at a time
    // This is the core anti-oversell mechanism: findOneAndUpdate with a
    // condition on availableCount means MongoDB guarantees only one
    // request can successfully claim the last remaining tickets, even
    // under heavy concurrent traffic.
    const heldTiers: Array<{ tierId: string; seats: number }> = [] // for rollback if something later fails — seats, not ticket count
    const orderItems: OrderItem[] = []
    const tierLines: feeService.TierLine[] = [] // feeds the centralized fee calculator — never derived from client input

       try {
      for (const { tierId, quantity, groupSize: requestedGroupSize } of items as Array<{
        tierId: string
        quantity: number
        groupSize?: number
      }>) {
        // Both of these come from the client. Without an integer check,
        // quantity 1.5 passes the min/max comparisons, holds 1.5 seats, and
        // then `for (let i = 0; i < 1.5; i++)` creates two tickets for one.
        // NaN is worse: every comparison against it is false, so it passes
        // both bounds untouched and poisons the seat counters.
        if (!Number.isInteger(quantity) || quantity < 1) {
          throw new HoldFailure(400, 'Ticket quantity must be a whole number')
        }
        if (
          requestedGroupSize !== undefined &&
          (!Number.isInteger(requestedGroupSize) || requestedGroupSize < 1)
        ) {
          throw new HoldFailure(400, 'Group size must be a whole number')
        }

        const tier = await TicketTier.findOne({ _id: tierId, event: eventId })

        if (!tier) {
          throw new HoldFailure(404, 'Ticket tier not found for this event')
        }

        if (!tier.isActive || !tier.isVisible) {
          throw new HoldFailure(400, `${tier.name} tickets are not currently available`)
        }

        const now = new Date()
        if (tier.salesStartDate && now < tier.salesStartDate) {
          throw new HoldFailure(400, `${tier.name} ticket sales haven't started yet`)
        }
        // A tier with no explicit salesEndDate closes when the EVENT starts,
        // not when it ends — selling tickets during a live event is not
        // intended behavior. See TicketTier schema comment on salesEndDate.
        const effectiveSalesEnd = tier.salesEndDate ?? event.startDate
        if (now > new Date(effectiveSalesEnd)) {
          throw new HoldFailure(400, `${tier.name} ticket sales have closed`)
        }

        // Resolve the group size — 1 means an individual ticket. Anything
        // else must match one of this tier's organizer-configured bundle
        // options; never trust a discount amount from the client.
        const groupSize = requestedGroupSize && requestedGroupSize > 1 ? requestedGroupSize : 1
        let discountPerPerson = 0
        if (groupSize !== 1) {
          const match = tier.groupDiscounts.find((gd) => gd.groupSize === groupSize)
          if (!match) {
            throw new HoldFailure(
              400,
              `${tier.name} does not offer a group of ${groupSize} option`
            )
          }
          discountPerPerson = match.discountPerPerson
        }

        // quantity = number of tickets/QR codes being purchased at this
        // group size. maxPerOrder/minPerOrder apply to that ticket count,
        // consistent with the platform fee also being per ticket, not per seat.
        if (quantity > tier.maxPerOrder) {
          throw new HoldFailure(
            400,
            `You can only buy up to ${tier.maxPerOrder} ${tier.name} tickets per order`
          )
        }
        if (quantity < tier.minPerOrder) {
          throw new HoldFailure(
            400,
            `You must buy at least ${tier.minPerOrder} ${tier.name} ticket(s)`
          )
        }

        // Seats consumed from shared stock — a group of 5 draws 5 seats
        // from the SAME pool individual tickets of this tier draw from.
        const seatsNeeded = quantity * groupSize

        // THE ATOMIC OPERATION — this is what prevents overselling.
        // We use a MongoDB aggregation-pipeline update so the comparison
        // (totalQuantity - soldCount - heldCount >= seatsNeeded) happens
        // inside the database itself, atomically, not in our JS code.
        const updatedTier = await TicketTier.findOneAndUpdate(
          {
            _id: tierId,
            $expr: {
              $gte: [
                { $subtract: ['$totalQuantity', { $add: ['$soldCount', '$heldCount'] }] },
                seatsNeeded,
              ],
            },
          },
          { $inc: { heldCount: seatsNeeded } },
          { new: true }
        )

        if (!updatedTier) {
          throw new HoldFailure(
            409,
            `Not enough ${tier.name} tickets available. Please reduce the quantity.`
          )
        }

        heldTiers.push({ tierId, seats: seatsNeeded }) // remember in case we need to roll back

        // unitPrice comes ONLY from our own database record — never from
        // the request body — so a manipulated client payload can never
        // alter what the buyer is actually charged. For a bundle, this is
        // the discounted per-person price times the group size — the
        // total cost of ONE ticket/QR that admits `groupSize` people.
        const unitPrice = (tier.price - discountPerPerson) * groupSize
        const lineSubtotal = unitPrice * quantity

        orderItems.push({
          tier: tier._id,
          tierName: tier.name,
          quantity,
          groupSize,
          unitPrice,
          subtotal: lineSubtotal,
        })

        // quantity here = number of tickets/QRs, which is exactly what the
        // platform fee should be charged per — one fee per QR issued,
        // regardless of how many people that QR admits.
        tierLines.push({ unitPriceKobo: unitPrice, quantity })
      }
    } catch (holdError) {
      // Roll back any tiers we successfully held before the failure
      for (const held of heldTiers) {
        await TicketTier.findByIdAndUpdate(held.tierId, { $inc: { heldCount: -held.seats } })
      }

      const status = holdError instanceof HoldFailure ? holdError.status : 500
      const message =
        holdError instanceof HoldFailure
          ? holdError.message
          : 'Could not reserve tickets, please try again'
      return res.status(status).json({ success: false, message })
    }

    // Step 4 — calculate totals using the centralized fee service.
    // platformFeePerTicket comes from the Event document itself (configured
    // by the organizer/admin when the event was created), not from the
    // client — so this number can never be tampered with in the browser.
    const { ticketSubtotalKobo, platformFeeKobo, paystackFeeKobo, totalAmountKobo } =
      feeService.calculateOrderTotals(tierLines, event.platformFeePerTicket)

    // Step 5 — create the pending order
    const order = await Order.create({
      checkoutAnswers: answersResult.answers,
      buyer: user._id,
      event: event._id,
      items: orderItems,
      subtotal: ticketSubtotalKobo,
      platformFee: platformFeeKobo,
      paystackFee: paystackFeeKobo,
      totalAmount: totalAmountKobo,
      status: 'pending',
      buyerSnapshot: {
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
      },
      // expiresAt defaults to now + 10 minutes via the schema
    })

    res.status(201).json({
      success: true,
      message: 'Tickets held successfully. Complete payment within 10 minutes.',
      order,
    })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/orders/:orderId/pay
// @desc    Step 2 of checkout — initialize the Paystack transaction for a
//          pending order. Returns the authorization_url the buyer is
//          redirected to in order to actually pay.
// Requires: protect middleware (req.user must exist)
export const initiatePayment: RequestHandler<{ orderId: string }> = async (req, res, next) => {
  try {
    console.log('INITIATE_PAYMENT_HIT', new Date().toISOString(), req.params)
    const { orderId } = req.params

    // Step 1 — confirm the order exists and belongs to this buyer
    const order = await Order.findById(orderId)

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      })
    }

    if (order.buyer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to pay for this order',
      })
    }

    // Step 2 — only pending orders can be paid for
    if (order.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `This order is ${order.status} and cannot be paid for`,
      })
    }

    // Step 3 — make sure the 10-minute hold hasn't already expired
    // (the Agenda job may not have swept it yet, so we double-check here too)
    if (new Date(order.expiresAt) < new Date()) {
      return res.status(410).json({
        success: false,
        message: 'This order has expired. Please start checkout again.',
      })
    }

    // Step 4 — fetch the event to get the organizer's subaccount code
    const event = await Event.findById(order.event)

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'The event for this order no longer exists',
      })
    }

    // Step 5 — generate a unique payment reference and initialize with Paystack
    // Using crypto instead of relying on Paystack's auto-generated reference
    // means we control the format and can trace it back to our own order easily.
    const reference = `safwah_${order._id}_${crypto.randomBytes(4).toString('hex')}`

    // transaction_charge = everything that must be withheld from the
    // organizer's subaccount and routed to OUR main account instead.
    // The buyer's total already includes our platform fee AND Paystack's
    // own processing fee (gross-up math lives in fee.service.ts), so we
    // withhold both — leaving the organizer with EXACTLY their ticket
    // subtotal, untouched. Paystack's bearer:'account' setting then takes
    // their processing cut out of what we just withheld, not from the
    // organizer's share, so the organizer is fully protected either way.
    const mainAccountChargeKobo = order.platformFee + order.paystackFee

    const transaction = await paystackService.initializeTransaction({
      email: order.buyerSnapshot.email,
      amountKobo: order.totalAmount,
      mainAccountChargeKobo,
      subaccountCode: event.paystackSubaccountCode,
      reference,
      metadata: {
        orderId: order._id.toString(),
        eventId: event._id.toString(),
        eventTitle: event.title,
      },
    })

    // Step 6 — save the reference on the order so the webhook can match it later
    order.paystackReference = reference
    await order.save()

    res.status(200).json({
      success: true,
      message: 'Payment initialized. Redirect the buyer to authorizationUrl to complete payment.',
      authorizationUrl: transaction.authorization_url,
      reference,
      accessCode: transaction.access_code,
    })
  } catch (error) {
    // Paystack-specific errors come back with a response object from axios
    const paystackMessage =
      typeof error === 'object' && error !== null
        ? (error as { response?: { data?: { message?: string } } }).response?.data?.message
        : undefined

    if (paystackMessage) {
      return res.status(400).json({
        success: false,
        message: paystackMessage,
      })
    }
    next(error)
  }
}

// The slice of Paystack's webhook payload we actually use
interface PaystackWebhookEvent {
  event: string
  data: {
    reference: string
    status: string
    amount: number
    metadata?: { guests?: number; eventId?: string; [key: string]: unknown }
  }
}



// Shared fulfillment logic — marks an order paid, generates tickets, and
// emails them. Used by both the Paystack webhook and the expire-orders job's
// rescue path (when a payment succeeded but the webhook never processed it
// before the order's hold expired).
/**
 * Marks a pending order failed and returns its seats to the pool.
 *
 * Claimed atomically for the same reason fulfilment is: the webhook and the
 * verify endpoint can both conclude an order failed, and releasing twice
 * would drive heldCount negative — handing the organizer inventory that
 * does not exist.
 *
 * A failed order is terminal. Paystack issues a new reference for a retry,
 * so the buyer starts a fresh checkout and takes a fresh hold; keeping these
 * seats would shrink the tier permanently, which is what used to happen.
 */
const failOrderAndRelease = async (order: OrderDocument): Promise<void> => {
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, status: 'pending' },
    { $set: { status: 'failed' } },
    { new: true }
  )
  if (!claimed) return

  for (const item of claimed.items) {
    await TicketTier.findByIdAndUpdate(item.tier, {
      $inc: { heldCount: -(item.quantity * (item.groupSize || 1)) },
    })
  }
}

/**
 * Records that money was taken which could not become a ticket.
 *
 * Claimed with { new: false } so the pre-update document comes back: that
 * tells us whether the order was still holding seats, and a null result
 * means another caller got here first — which is what keeps the alert to
 * one per order rather than one per webhook retry.
 */
/** Shown to a buyer whose money we took but whose ticket we could not issue. */
const REFUND_DUE_MESSAGE =
  'Your payment was received, but the ticket could not be issued. A refund is being arranged — our team has been notified.'

export const markRefundDue = async (
    order: OrderDocument,
  paystackData: { paidAt: string; transactionId: string },
  reason: string
): Promise<void> => {
  const previous = await Order.findOneAndUpdate(
    { _id: order._id, status: { $ne: 'refund_due' } },
    {
      $set: {
        status: 'refund_due',
        refundDueReason: reason,
        paidAt: new Date(paystackData.paidAt),
        paystackTransactionId: paystackData.transactionId,
      },
    },
    { new: false }
  )
  if (!previous) return

  // Only a pending order is still holding seats; cancelled and failed
  // orders released theirs on the way out, and releasing again would drive
  // heldCount negative.
  if (previous.status === 'pending') {
    for (const item of previous.items) {
      await TicketTier.findByIdAndUpdate(item.tier, {
        $inc: { heldCount: -(item.quantity * (item.groupSize || 1)) },
      })
    }
  }

  console.error(`Refund due on order ${order._id}: ${reason}`)

  try {
    await emailService.sendRefundDueAlert({
      orderId: String(order._id),
      amount: previous.totalAmount,
      reference: previous.paystackReference,
      buyerEmail: previous.buyerSnapshot?.email,
      reason,
    })
  } catch (err) {
    // A failed alert must not swallow the status change — the order is
    // already marked, and that is the part that must not be lost.
    console.error(`Could not send refund-due alert for order ${order._id}`, err)
  }
}

export const fulfillPaidOrder = async (
  order: OrderDocument,
  paystackData: { paidAt: string; transactionId: string }
): Promise<{ success: boolean; message: string }> => {
  // Anything that can refuse this order is checked BEFORE anything is
  // written. Marking an order paid and then finding we cannot fulfil it
  // leaves a buyer charged with nothing to show for it — which is precisely
  // what happened to every paid order whose event was later deleted.
  const eventDoc = await Event.findById(order.event)
  if (!eventDoc) {
    // The buyer's money is real even though the event is gone. Recording it
    // as refund_due stops every later retry from reopening this and gives
    // whoever processes the refund something to act on.
    await markRefundDue(order, paystackData, 'Event no longer exists')
    return { success: false, message: 'Event missing, refund due' }
  }

  // Atomic claim. The webhook, the verify endpoint and the expiry job's
  // rescue path can all arrive within milliseconds of each other; each would
  // otherwise read 'pending', pass its own guard, and fulfil the same order
  // again. Only the caller whose write flips pending -> paid carries on.
  // fulfillPaidMerchOrder has done this for a while; the ticket path, which
  // handles more money, never got it.
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, status: 'pending' },
    {
      $set: {
        status: 'paid',
        paidAt: new Date(paystackData.paidAt),
        paystackTransactionId: paystackData.transactionId,
      },
    },
    { new: true }
  )

  if (!claimed) {
    const current = await Order.findById(order._id).select('status')

    if (current?.status === 'paid') {
      return { success: true, message: 'Order already processed' }
    }

    // Cancelled or failed: the hold has gone and those seats may already
    // belong to someone else. Fulfilling anyway is how an event oversells,
    // so this stops and is picked up by hand. Re-taking seats safely is its
    // own change.
    await markRefundDue(
      order,
      paystackData,
      `Payment arrived after the order was ${current?.status ?? 'closed'}`
    )
    return {
      success: false,
      message: 'Payment arrived after the order closed, refund due',
    }
  }

  const createdTickets: TicketDocument[] = []
  for (const item of order.items) {
    const tier = await TicketTier.findById(item.tier)
    const seats = item.quantity * (item.groupSize || 1)
    await TicketTier.findByIdAndUpdate(item.tier, {
      $inc: { heldCount: -seats, soldCount: seats },
    })
    for (let i = 0; i < item.quantity; i++) {
      const ticket = await Ticket.create({
        order: order._id,
        event: order.event,
        tier: item.tier,
        buyer: order.buyer,
        eventSnapshot: {
          title: eventDoc.title,
          startDate: eventDoc.startDate,
          endDate: eventDoc.endDate,
          venueName: eventDoc.venue?.name,
          venueAddress: eventDoc.venue?.address,
          city: eventDoc.venue?.city,
          coverImage: eventDoc.coverImage,
        },
                tierSnapshot: {
          name: item.tierName,
          price: item.unitPrice,
          perks: tier?.perks || [],
          groupSize: item.groupSize || 1,
        },
        buyerSnapshot: order.buyerSnapshot,
        checkoutAnswers: (order.checkoutAnswers ?? []).map((a) => ({
          questionId: a.questionId,
          label: a.label,
          value: a.value,
        })),
      })
      if (!eventDoc.isOnline) {
        ticket.qrCodeUrl = await qrcodeService.generateQrCode(ticket.ticketCode)
        await ticket.save()
      }

      // Online events: one admission row per seat, so a "Group of 5" becomes
      // five independent codes instead of one shared entry.
      await createAdmissionsForTicket({
        eventId: eventDoc._id,
        isOnline: eventDoc.isOnline,
        ticketId: ticket._id,
        groupSize: ticket.tierSnapshot.groupSize,
        buyerEmail: order.buyerSnapshot?.email,
      })

      createdTickets.push(ticket)
    }
  }

  // $inc rather than read-modify-save. The atomic claim stops the same order
  // being fulfilled twice, but two different orders for the same event still
  // land here concurrently — and two read-then-save calls lose one of the
  // increments every time they overlap.
  await Event.updateOne(
    { _id: eventDoc._id },
    {
      $inc: {
        'stats.totalTicketsSold': order.items.reduce((sum, i) => sum + i.quantity, 0),
        'stats.totalRevenue': order.subtotal,
        'stats.totalPlatformFees': order.platformFee,
      },
    }
  )

  try {
    await emailService.sendTicketEmail({ order, tickets: createdTickets, postPurchaseUrl: eventDoc.postPurchaseUrl })
    const now = new Date()
    await Ticket.updateMany(
      { _id: { $in: createdTickets.map((t) => t._id) } },
      { $set: { emailSentAt: now } }
    )
  } catch (emailError) {
    const reason = emailError instanceof Error ? emailError.message : emailError
    console.error(`Failed to send ticket email for order ${order._id}:`, reason)
  }

  return { success: true, message: 'Order processed and tickets generated' }
}

// @route   POST /api/orders/verify/:reference
// @desc    Called by the frontend immediately after the buyer returns from
//          Paystack checkout. Verifies the transaction directly with
//          Paystack's API and fulfills the order right away, instead of
//          waiting on the webhook — gives the buyer their ticket instantly
//          rather than depending on webhook delivery timing.
export const verifyOrderPayment: RequestHandler<{ reference: string }> = async (req, res, next) => {
  try {
    const { reference } = req.params
    const user = req.user!

    const order = await Order.findOne({ paystackReference: reference })
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    if (order.buyer.toString() !== user._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not have permission to view this order' })
    }

    // Fast path — the webhook (or an earlier call to this endpoint) already
    // fulfilled this order. Just return the tickets.
    if (order.status === 'paid') {
      const tickets = await Ticket.find({ order: order._id })
      return res.status(200).json({ success: true, status: 'paid', tickets })
    }

    if (order.status === 'refund_due') {
      return res.status(200).json({
        success: true,
        status: 'refund_due',
        tickets: [],
        message: REFUND_DUE_MESSAGE,
      })
    }

    if (order.status === 'failed' || order.status === 'refunded') {
      return res.status(200).json({ success: true, status: order.status, tickets: [] })
    }

    // A cancelled order is still checked with Paystack rather than answered
    // from our own record. The hold can expire seconds before a transfer
    // lands, and telling that buyer "cancelled" would hide a payment we
    // actually took.
    const verification = await paystackService.verifyTransaction(reference)

    const paidAt = typeof verification.paid_at === 'string' ? verification.paid_at : new Date().toISOString()
    const transactionId = verification.id !== undefined ? String(verification.id) : ''

    if (verification.status !== 'success') {
      // Not necessarily a failure — bank transfer and USSD can still be
      // clearing, so a pending order stays pending and the frontend retries.
      // A cancelled one answers 'cancelled': there is nothing left to wait for.
      const status = order.status === 'cancelled' ? 'cancelled' : verification.status
      return res.status(200).json({ success: true, status, tickets: [] })
    }

    if (verification.amount !== order.totalAmount) {
      console.error(
        `Amount mismatch for order ${order._id} on direct verify: expected ${order.totalAmount}, got ${verification.amount}`
      )
      // The payment succeeded, for the wrong amount. Money was taken, so
      // this is a refund, not a failure — marking it failed would release
      // the seats and leave no record that anyone is owed anything.
      await markRefundDue(
        order,
        { paidAt, transactionId },
        `Paid ${verification.amount} against an order for ${order.totalAmount}`
      )
      return res.status(200).json({
        success: true,
        status: 'refund_due',
        tickets: [],
        message: REFUND_DUE_MESSAGE,
      })
    }

    const result = await fulfillPaidOrder(order, { paidAt, transactionId })

    // Do not announce 'paid' on the strength of having called it. Fulfilment
    // refuses when the event is gone or the order had already closed, and
    // this used to answer 'paid' with an empty ticket list either way.
    if (!result.success) {
      const after = await Order.findById(order._id).select('status')
      return res.status(200).json({
        success: true,
        status: after?.status ?? 'refund_due',
        tickets: [],
        message: REFUND_DUE_MESSAGE,
      })
    }

    const tickets = await Ticket.find({ order: order._id })
    res.status(200).json({ success: true, status: 'paid', tickets })
  } catch (error) {
    next(error)
  }
}
//          We verify the signature, confirm payment success, convert held
//          tickets into real sold tickets, and generate QR codes.
// NOTE: This route must receive the RAW request body for signature
// verification to work — see the express.raw() middleware note in app.ts.
export const handleWebhook: RequestHandler = async (req, res) => {
  try {
    // Step 1 — verify this request genuinely came from Paystack
    // Paystack signs the raw request body with our secret key using HMAC SHA512
    const rawBody = req.body as Buffer
    const signature = req.headers['x-paystack-signature']
    const computedSignature = crypto
      .createHmac('sha512', env.paystackSecretKey)
      .update(rawBody) // req.body must be the raw buffer here, not parsed JSON
      .digest('hex')

    if (signature !== computedSignature) {
      // Don't process anything — but still respond 200 so Paystack doesn't retry forever
      console.warn('Webhook signature mismatch — possible spoofed request')
      return res.status(401).json({ success: false, message: 'Invalid signature' })
    }

    const webhookEvent = JSON.parse(rawBody.toString()) as PaystackWebhookEvent

    // We only care about successful charge events for now
    if (webhookEvent.event !== 'charge.success') {
      return res.status(200).json({ success: true, message: 'Event ignored' })
    }

       const { reference, status, amount, metadata } = webhookEvent.data
    // Route by reference prefix: "safwah_pkg_" = Invitation Event package
    // purchase (handled entirely separately, no Order/Ticket involved).
    // Everything else falls through to the regular ticket-order flow below.
        if (reference.startsWith('safwah_pkg_')) {
      return handleInvitationPackageWebhook({reference, status, amount, metadata, res })
    }

    if (reference.startsWith('safwah_merch_')) {
      return handleMerchWebhook({ reference, status, amount, res })
    }

    // Step 2 — find the matching order by reference
    const order = await Order.findOne({ paystackReference: reference })

    if (!order) {
      console.warn(`Webhook received for unknown order reference: ${reference}`)
      return res.status(200).json({ success: true, message: 'Order not found, ignored' })
    }

    // Step 3 — idempotency check: never process the same order twice,
    // even if Paystack sends the webhook more than once (which it can)
    if (order.status === 'paid') {
      return res.status(200).json({ success: true, message: 'Order already processed' })
    }

    if (status !== 'success') {
      await failOrderAndRelease(order)
      return res.status(200).json({ success: true, message: 'Payment was not successful' })
    }

    // Step 4 — sanity check the amount paid matches what we expect.
    // Only a charge.success event reaches here, so the money moved; it just
    // moved in the wrong quantity. Marking it failed would release the seats
    // and leave nothing recording that this buyer is owed a refund — the
    // same mistake the verify endpoint used to make.
    if (amount !== order.totalAmount) {
      console.error(
        `Amount mismatch for order ${order._id}: expected ${order.totalAmount}, got ${amount}`
      )
      await markRefundDue(
        order,
        { paidAt: new Date().toISOString(), transactionId: '' },
        `Paid ${amount} against an order for ${order.totalAmount}`
      )
      return res.status(200).json({ success: true, message: 'Amount mismatch, refund due' })
    }

    // Steps 5-9 — mark paid, generate tickets, send email (shared with the
    // expire-orders job's rescue path — see fulfillPaidOrder above)
    const result = await fulfillPaidOrder(order, {
      paidAt: new Date().toISOString(),
      transactionId: '', // webhook payload doesn't include a numeric transaction id in this event shape; harmless placeholder
    })
res.status(200).json(result)
  } catch (error) {
    console.error('Webhook processing error:', error)
    // Always respond 200 to Paystack even on our internal errors, so it
    // doesn't keep retrying indefinitely — we log the error for ourselves instead
    res.status(200).json({ success: false, message: 'Internal error logged' })
  }
}
// Handles the "safwah_pkg_" branch of the webhook — an Invitation Event
// guest-capacity package purchase. Separate from the ticket-order flow
// since there's no Order/Ticket/TicketTier involved at all here, just a
// direct credit to the Event's invitation.totalCapacity.
//
// Reference format: safwah_pkg_{eventId}_{randomHex}
// Shared fulfillment logic for an Invitation Event guest-capacity package
// purchase. Used by both the Paystack webhook and the instant-verify
// endpoint (verifyPackagePayment). Idempotent — checking packageHistory
// for this reference, since package purchases don't create an Order.
export const fulfillGuestPackage = async (
  eventId: string,
  params: { reference: string; guests: number; totalCostKobo: number; purchasedAt: Date }
): Promise<{ success: boolean; message: string; totalCapacity?: number }> => {
  const event = await Event.findById(eventId)
  if (!event) {
    return { success: false, message: 'Event not found' }
  }

  const alreadyProcessed = event.invitation.packageHistory.some(
    (entry) => entry.paystackReference === params.reference
  )
  if (alreadyProcessed) {
    return {
      success: true,
      message: 'Package already processed',
      totalCapacity: event.invitation.totalCapacity,
    }
  }

  const pricePerGuest = params.guests > 0 ? Math.round(params.totalCostKobo / params.guests) : 0

  event.invitation.totalCapacity += params.guests
  event.invitation.packageHistory.push({
    guests: params.guests,
    pricePerGuest,
    totalCostKobo: params.totalCostKobo,
    paystackReference: params.reference,
    purchasedAt: params.purchasedAt,
  })
  await event.save()

  return {
    success: true,
    message: `Invitation capacity credited: +${params.guests} guests`,
    totalCapacity: event.invitation.totalCapacity,
  }
}

const handleInvitationPackageWebhook = async ({
  reference,
  status,
  amount,
  metadata,
  res,
}: {
  reference: string
  status: string
  amount: number
  metadata?: { guests?: number; [key: string]: unknown }
  res: Response
}): Promise<void> => {
  try {
    if (status !== 'success') {
      res.status(200).json({ success: true, message: 'Package payment was not successful' })
      return
    }
    // Extract the eventId out of the reference itself (format is fixed,
    // see purchasePackage in invitation.controller.ts)
    const parts = reference.split('_') // ['safwah', 'pkg', '<eventId>', '<randomHex>']
    const eventId = parts[2]

    // The authoritative guest count is the one embedded in the transaction's
    // metadata at initialization time (see purchasePackage) — NOT derived
    // from a fixed per-guest rate, since packages are admin-managed and
    // priced arbitrarily per tier (see GuestPackage model).
    const guests = typeof metadata?.guests === 'number' ? metadata.guests : 0
    if (guests <= 0) {
      console.error(`Invitation package webhook for ${reference} missing valid guests in metadata`)
      res.status(200).json({ success: false, message: 'Missing guest count in metadata, logged for review' })
      return
    }

    const result = await fulfillGuestPackage(eventId, {
      reference,
      guests,
      totalCostKobo: amount,
      purchasedAt: new Date(),
    })

    res.status(200).json(result)
  } catch (error) {
    console.error('Invitation package webhook error:', error)
    res.status(200).json({ success: false, message: 'Internal error logged' })
  }
}