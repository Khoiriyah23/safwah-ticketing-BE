import crypto from 'crypto'
import type { RequestHandler, Response } from 'express'
import MerchOrder, { type MerchOrderItem, type MerchOrderDocument } from '../models/MerchOrder'
import MerchItem from '../models/MerchItem'
import Event from '../models/Event'
import * as paystackService from '../services/paystack.service'
import * as feeService from '../services/fee.service'
import * as emailService from '../services/email.service'
import { env } from '../config/env'

// Thrown inside the hold loop when an item can't be reserved — carries the
// HTTP status so the catch block can roll back and answer correctly.
class HoldFailure extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

interface CheckoutItem {
  merchItemId?: string
  variantLabel?: string
  quantity?: number
}

interface ShippingAddressBody {
  fullName?: string
  phone?: string
  address?: string
  city?: string
  state?: string
  country?: string
}

interface CheckoutBody {
  eventId?: string
  items?: CheckoutItem[]
  fulfillmentMode?: 'pickup' | 'ship'
  shippingAddress?: ShippingAddressBody
}

// @route   POST /api/merch-orders/checkout
// @desc    Step 1 of merch checkout — atomically hold the requested merch
//          stock and create a pending MerchOrder. No payment has happened yet.
// Requires: protect middleware (req.user must exist)
export const checkoutMerch: RequestHandler<unknown, unknown, CheckoutBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId, items, fulfillmentMode, shippingAddress } = req.body
    const user = req.user!

    if (!user.isVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email address before shopping',
      })
    }

    if (!eventId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'eventId and at least one item are required',
      })
    }

    for (const item of items) {
      if (!item.merchItemId || !item.quantity || item.quantity < 1) {
        return res.status(400).json({
          success: false,
          message: 'Each item must have a valid merchItemId and quantity of at least 1',
        })
      }
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (!event.merchEnabled) {
      return res.status(400).json({
        success: false,
        message: 'The shop is not available for this event',
      })
    }

    // Step — resolve which fulfillment mode applies to this order
    let resolvedMode: 'pickup' | 'ship'
    if (event.merchFulfillmentMode === 'both') {
      if (fulfillmentMode !== 'pickup' && fulfillmentMode !== 'ship') {
        return res.status(400).json({
          success: false,
          message: 'Please choose pickup or shipping for this order',
        })
      }
      resolvedMode = fulfillmentMode
    } else {
      resolvedMode = event.merchFulfillmentMode as 'pickup' | 'ship'
    }

    let validatedShippingAddress: ShippingAddressBody | undefined
    if (resolvedMode === 'ship') {
      const { fullName, phone, address, city, state, country } = shippingAddress || {}
      if (!fullName || !phone || !address || !city || !state) {
        return res.status(400).json({
          success: false,
          message: 'Full name, phone, address, city and state are required for shipping',
        })
      }
      validatedShippingAddress = {
        fullName,
        phone,
        address,
        city,
        state,
        country: country || 'Nigeria',
      }
    }

    // Step — atomically hold stock for each item, one at a time
    const heldItems: Array<{ merchItemId: string; variantLabel?: string; quantity: number }> = []
    const orderItems: MerchOrderItem[] = []
    const feeLines: feeService.TierLine[] = []

    try {
      for (const { merchItemId, variantLabel, quantity } of items as Array<{
        merchItemId: string
        variantLabel?: string
        quantity: number
      }>) {
        const merchItem = await MerchItem.findById(merchItemId)

        if (!merchItem) {
          throw new HoldFailure(404, 'Product not found')
        }

        if (!merchItem.isActive) {
          throw new HoldFailure(400, `${merchItem.name} is no longer available`)
        }

        // An item with an empty `events` array is available for every one
        // of this organizer's events; otherwise it must explicitly include
        // this event.
        const availableForEvent =
          merchItem.events.length === 0 ||
          merchItem.events.some((e) => e.toString() === eventId)
        if (!availableForEvent) {
          throw new HoldFailure(400, `${merchItem.name} is not available for this event`)
        }

        let updatedItem
        if (merchItem.variants.length > 0) {
          if (!variantLabel) {
            throw new HoldFailure(400, `Please choose a size/variant for ${merchItem.name}`)
          }
          updatedItem = await MerchItem.findOneAndUpdate(
            {
              _id: merchItemId,
              'variants.label': variantLabel,
              $expr: {
                $let: {
                  vars: {
                    variant: {
                      $first: {
                        $filter: {
                          input: '$variants',
                          as: 'v',
                          cond: { $eq: ['$$v.label', variantLabel] },
                        },
                      },
                    },
                  },
                  in: { $gte: [{ $subtract: ['$$variant.stock', '$$variant.heldCount'] }, quantity] },
                },
              },
            },
            { $inc: { 'variants.$[v].heldCount': quantity } },
            { new: true, arrayFilters: [{ 'v.label': variantLabel }] }
          )
          if (!updatedItem) {
            throw new HoldFailure(
              409,
              `Not enough ${merchItem.name} (${variantLabel}) in stock. Please reduce the quantity.`
            )
          }
        } else {
          updatedItem = await MerchItem.findOneAndUpdate(
            {
              _id: merchItemId,
              $expr: { $gte: [{ $subtract: ['$stock', '$heldCount'] }, quantity] },
            },
            { $inc: { heldCount: quantity } },
            { new: true }
          )
          if (!updatedItem) {
            throw new HoldFailure(
              409,
              `Not enough ${merchItem.name} in stock. Please reduce the quantity.`
            )
          }
        }

        heldItems.push({ merchItemId, variantLabel, quantity })

        const unitPrice = merchItem.price
        const lineSubtotal = unitPrice * quantity

        orderItems.push({
          merchItem: merchItem._id,
          itemName: merchItem.name,
          variantLabel,
          unitPrice,
          quantity,
          subtotal: lineSubtotal,
        })

        feeLines.push({ unitPriceKobo: unitPrice, quantity })
      }
    } catch (holdError) {
      if (!(holdError instanceof HoldFailure)) {
        console.error('Merch checkout hold error:', holdError)
      }
      for (const held of heldItems) {
        if (held.variantLabel) {
          await MerchItem.updateOne(
            { _id: held.merchItemId, 'variants.label': held.variantLabel },
            { $inc: { 'variants.$.heldCount': -held.quantity } }
          )
        } else {
          await MerchItem.findByIdAndUpdate(held.merchItemId, {
            $inc: { heldCount: -held.quantity },
          })
        }
      }

      const status = holdError instanceof HoldFailure ? holdError.status : 500
      const message =
        holdError instanceof HoldFailure
          ? holdError.message
          : 'Could not reserve your items, please try again'
      return res.status(status).json({ success: false, message })
    }

    const { ticketSubtotalKobo, platformFeeKobo, paystackFeeKobo, totalAmountKobo } =
      feeService.calculateOrderTotals(feeLines, event.merchPlatformFeePerItem)

    const order = await MerchOrder.create({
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
      fulfillmentMode: resolvedMode,
      shippingAddress: validatedShippingAddress,
    })

    res.status(201).json({
      success: true,
      message: 'Your order is held. Complete payment within 10 minutes.',
      order,
    })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/merch-orders/:orderId/pay
// @desc    Step 2 — initialize the Paystack transaction for a pending merch order.
export const initiateMerchPayment: RequestHandler<{ orderId: string }> = async (req, res, next) => {
  try {
    const { orderId } = req.params
    const order = await MerchOrder.findById(orderId)

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    if (order.buyer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to pay for this order',
      })
    }

    if (order.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `This order is ${order.status} and cannot be paid for`,
      })
    }

    if (new Date(order.expiresAt) < new Date()) {
      return res.status(410).json({
        success: false,
        message: 'This order has expired. Please start checkout again.',
      })
    }

    const event = await Event.findById(order.event)
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'The event for this order no longer exists',
      })
    }

    const reference = `safwah_merch_${order._id}_${crypto.randomBytes(4).toString('hex')}`
    const mainAccountChargeKobo = order.platformFee + order.paystackFee

    const transaction = await paystackService.initializeTransaction({
      email: order.buyerSnapshot.email,
      amountKobo: order.totalAmount,
      mainAccountChargeKobo,
      subaccountCode: event.paystackSubaccountCode,
      reference,
      metadata: {
        merchOrderId: order._id.toString(),
        eventId: event._id.toString(),
        eventTitle: event.title,
      },
    })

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
    const paystackMessage =
      typeof error === 'object' && error !== null
        ? (error as { response?: { data?: { message?: string } } }).response?.data?.message
        : undefined

    if (paystackMessage) {
      return res.status(400).json({ success: false, message: paystackMessage })
    }
    next(error)
  }
}

// Shared fulfillment logic — marks a merch order paid and converts held
// stock into sold stock. Used by both the Paystack webhook and the
// instant-verify endpoint.
export const fulfillPaidMerchOrder = async (
  order: MerchOrderDocument,
  paystackData: { paidAt: string; transactionId: string }
): Promise<{ success: boolean; message: string }> => {
  // Atomic claim: the webhook and the verify endpoint can land within seconds
  // of each other. Only the caller that flips the order to 'paid' converts
  // held stock and sends the confirmation email; the other is a no-op.
  const claimed = await MerchOrder.findOneAndUpdate(
    { _id: order._id, status: { $ne: 'paid' } },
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
    return { success: true, message: 'Order already processed' }
  }
  // If this order was already cancelled (hold released by the expiry job) and a
  // late payment arrives, don't release the same hold twice.
  const holdStillReserved = order.status === 'pending'
  // Keep the in-memory document in sync for callers that use it afterwards.
  order.status = 'paid'
  order.paidAt = claimed.paidAt
  order.paystackTransactionId = claimed.paystackTransactionId

  for (const item of order.items) {
    if (item.variantLabel) {
      await MerchItem.updateOne(
        { _id: item.merchItem, 'variants.label': item.variantLabel },
        {
          $inc: {
            ...(holdStillReserved ? { 'variants.$.heldCount': -item.quantity } : {}),
            'variants.$.stock': -item.quantity,
          },
        }
      )
    } else {
      await MerchItem.findByIdAndUpdate(item.merchItem, {
        $inc: {
          ...(holdStillReserved ? { heldCount: -item.quantity } : {}),
          stock: -item.quantity,
        },
      })
    }
  }

  // Confirmation email — best-effort; never fail a successful payment over email.
  try {
    const buyerEmail = order.buyerSnapshot?.email
    if (buyerEmail) {
      const event = await Event.findById(order.event).select('title')
      await emailService.sendMerchOrderConfirmedEmail({
        buyer: { fullName: order.buyerSnapshot.fullName || 'there', email: buyerEmail },
        eventTitle: event?.title ?? 'your event',
        items: order.items.map((i) => ({
          itemName: i.itemName,
          variantLabel: i.variantLabel,
          quantity: i.quantity,
        })),
        totalKobo: order.totalAmount,
        fulfillmentMode: order.fulfillmentMode,
        pickupCode: merchPickupCode(order._id),
        ordersUrl: `${env.frontendUrl}/my-orders`,
      })
    }
  } catch (emailError) {
    console.error('Merch confirmation email failed:', emailError)
  }

  return { success: true, message: 'Order processed' }
}

// @route   POST /api/merch-orders/verify/:reference
export const verifyMerchOrderPayment: RequestHandler<{ reference: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { reference } = req.params
    const user = req.user!

    const order = await MerchOrder.findOne({ paystackReference: reference })
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    if (order.buyer.toString() !== user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this order',
      })
    }

    if (order.status === 'paid') {
      return res.status(200).json({ success: true, status: 'paid', order })
    }

    if (order.status === 'failed' || order.status === 'cancelled' || order.status === 'refunded') {
      return res.status(200).json({ success: true, status: order.status, order })
    }

    const verification = await paystackService.verifyTransaction(reference)

    if (verification.status !== 'success') {
      return res.status(200).json({ success: true, status: verification.status, order })
    }

    if (verification.amount !== order.totalAmount) {
      console.error(
        `Amount mismatch for merch order ${order._id}: expected ${order.totalAmount}, got ${verification.amount}`
      )
      order.status = 'failed'
      await order.save()
      return res.status(400).json({ success: false, message: 'Amount mismatch, order flagged as failed' })
    }

    const paidAt = typeof verification.paid_at === 'string' ? verification.paid_at : new Date().toISOString()
    const transactionId = verification.id !== undefined ? String(verification.id) : ''

    await fulfillPaidMerchOrder(order, { paidAt, transactionId })

    res.status(200).json({ success: true, status: 'paid', order })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/merch-orders
// @desc    Organizer view — all paid merch orders for an event, for
//          fulfillment (pickup scan / shipping) tracking.
export const listEventMerchOrders: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const event = await Event.findById(eventId)

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    if (event.organizer.toString() !== req.user!._id.toString() && req.user!.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view this event',
      })
    }

    const orders = await MerchOrder.find({ event: eventId, status: 'paid' })
      .select('-platformFee -paystackFee -totalAmount')
      .sort({ paidAt: -1 })

    res.status(200).json({ success: true, orders })
  } catch (err) {
    next(err)
  }
}

// Short code a pickup buyer shows at the event. Derived from the order id
// (no extra field). The organizer merch-orders page computes it the same way.
export const merchPickupCode = (id: unknown): string => String(id).slice(-6).toUpperCase()

// @route   GET /api/merch-orders/mine
// @desc    The logged-in buyer's paid merch orders, newest first.
export const listMyMerchOrders: RequestHandler = async (req, res, next) => {
  try {
    const orders = await MerchOrder.find({ buyer: req.user!._id, status: 'paid' })
      .sort({ paidAt: -1 })
      .populate('event', 'title startDate venue')

    res.status(200).json({
      success: true,
      orders: orders.map((o) => ({
        _id: o._id,
        event: o.event,
        items: o.items,
        totalAmount: o.totalAmount,
        fulfillmentMode: o.fulfillmentMode,
        fulfillmentStatus: o.fulfillmentStatus,
        trackingNumber: o.trackingNumber,
        shippingAddress: o.shippingAddress,
        paidAt: o.paidAt,
        shippedAt: o.shippedAt,
        deliveredAt: o.deliveredAt,
        fulfilledAt: o.fulfilledAt,
        pickupCode: merchPickupCode(o._id),
      })),
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/merch-orders/:orderId/received
// @desc    The buyer confirms they received a shipped order. Only the order's
//          own buyer can do this, and only while it is in the shipped state.
export const markMerchOrderReceived: RequestHandler<{ orderId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { orderId } = req.params
    const user = req.user!
    const now = new Date()

    const updated = await MerchOrder.findOneAndUpdate(
      {
        _id: orderId,
        buyer: user._id,
        status: 'paid',
        fulfillmentMode: 'ship',
        fulfillmentStatus: 'shipped',
      },
      { $set: { fulfillmentStatus: 'delivered', deliveredAt: now, fulfilledAt: now } },
      { new: true }
    )

    if (updated) {
      return res.status(200).json({
        success: true,
        order: {
          _id: updated._id,
          fulfillmentStatus: updated.fulfillmentStatus,
          deliveredAt: updated.deliveredAt,
        },
      })
    }

    const existing = await MerchOrder.findOne({ _id: orderId, buyer: user._id })
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }
    if (existing.fulfillmentStatus === 'delivered') {
      return res.status(200).json({ success: true, message: 'Already marked as delivered' })
    }
    return res.status(400).json({
      success: false,
      message: 'This order can only be marked as received after it has shipped',
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/merch-orders/summary
// @desc    For the organizer's dashboard: how many paid merch orders are still
//          waiting for action (pickup or shipping), per event.
export const getMerchOrderSummary: RequestHandler = async (req, res, next) => {
  try {
    const events = await Event.find({ organizer: req.user!._id }).select('_id')
    if (events.length === 0) {
      return res.status(200).json({ success: true, counts: {} })
    }

    const rows = await MerchOrder.aggregate<{ _id: unknown; count: number }>([
      {
        $match: {
          event: { $in: events.map((e) => e._id) },
          status: 'paid',
          fulfillmentStatus: 'pending',
        },
      },
      { $group: { _id: '$event', count: { $sum: 1 } } },
    ])

    const counts: Record<string, number> = {}
    for (const row of rows) counts[String(row._id)] = row.count

    res.status(200).json({ success: true, counts })
  } catch (error) {
    next(error)
  }
}

// Organizers see item totals only: platform and Paystack fees stay private.
const organizerOrderView = (orderId: unknown) =>
  MerchOrder.findById(orderId).select('-platformFee -paystackFee -totalAmount').lean()

interface FulfillBody {
  status?: 'fulfilled' | 'shipped' | 'delivered'
  trackingNumber?: string
}

// @route   PATCH /api/organizers/merch-orders/:orderId/fulfill
// @desc    Organizer marks a merch order picked up / shipped / delivered,
//          optionally attaching a tracking number.
export const updateMerchOrderFulfillment: RequestHandler<
  { orderId: string },
  unknown,
  FulfillBody
> = async (req, res, next) => {
  try {
    const { orderId } = req.params
    const { status, trackingNumber } = req.body

    if (!status || !['fulfilled', 'shipped', 'delivered'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'status must be fulfilled, shipped, or delivered',
      })
    }

    const order = await MerchOrder.findById(orderId)
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    const event = await Event.findById(order.event)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event for this order no longer exists' })
    }

    if (event.organizer.toString() !== req.user!._id.toString() && req.user!.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to update this order',
      })
    }

    if (order.status !== 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Only paid orders can be marked fulfilled/shipped',
      })
    }

    // Repeating the same status is a no-op (also keeps future emails to one per change).
    if (order.fulfillmentStatus === status) {
      return res.status(200).json({ success: true, order: await organizerOrderView(order._id) })
    }
    if (status === 'fulfilled' && order.fulfillmentMode !== 'pickup') {
      return res.status(400).json({
        success: false,
        message: 'Only pickup orders can be marked picked up',
      })
    }
    if ((status === 'shipped' || status === 'delivered') && order.fulfillmentMode !== 'ship') {
      return res.status(400).json({
        success: false,
        message: 'Only shipped orders can be marked shipped or delivered',
      })
    }
    if (status === 'delivered' && order.fulfillmentStatus !== 'shipped') {
      return res.status(400).json({
        success: false,
        message: 'Mark the order as shipped before marking it delivered',
      })
    }

    const now = new Date()
    order.fulfillmentStatus = status
    if (trackingNumber !== undefined) order.trackingNumber = trackingNumber.trim() || null
    if (status === 'shipped') order.shippedAt = now
    if (status === 'delivered') order.deliveredAt = now
    order.fulfilledAt = now
    order.fulfilledBy = req.user!._id
    await order.save()

    // Tell the buyer — best-effort; never block the organizer's update on email.
    try {
      const buyerEmail = order.buyerSnapshot?.email
      if (buyerEmail) {
        const buyer = { fullName: order.buyerSnapshot.fullName || 'there', email: buyerEmail }
        const ordersUrl = `${env.frontendUrl}/my-orders`
        if (status === 'shipped') {
          await emailService.sendMerchOrderShippedEmail({
            buyer,
            eventTitle: event.title,
            trackingNumber: order.trackingNumber,
            ordersUrl,
          })
        } else {
          await emailService.sendMerchOrderCompletedEmail({
            buyer,
            eventTitle: event.title,
            fulfillmentMode: order.fulfillmentMode,
            ordersUrl,
          })
        }
      }
    } catch (emailError) {
      console.error('Merch status email failed:', emailError)
    }

    res.status(200).json({ success: true, order: await organizerOrderView(order._id) })
  } catch (err) {
    next(err)
  }
}

// Called from order.controller.ts's handleWebhook when a reference starts// with "safwah_merch_" — same pattern as the invitation-package webhook branch.
export const handleMerchWebhook = async ({
  reference,
  status,
  amount,
  res,
}: {
  reference: string
  status: string
  amount: number
  res: Response
}): Promise<void> => {
  try {
    const order = await MerchOrder.findOne({ paystackReference: reference })

    if (!order) {
      console.warn(`Merch webhook received for unknown order reference: ${reference}`)
      res.status(200).json({ success: true, message: 'Order not found, ignored' })
      return
    }

    if (order.status === 'paid') {
      res.status(200).json({ success: true, message: 'Order already processed' })
      return
    }

    if (status !== 'success') {
      order.status = 'failed'
      await order.save()
      res.status(200).json({ success: true, message: 'Payment was not successful' })
      return
    }

    if (amount !== order.totalAmount) {
      console.error(
        `Amount mismatch for merch order ${order._id}: expected ${order.totalAmount}, got ${amount}`
      )
      order.status = 'failed'
      await order.save()
      res.status(200).json({ success: true, message: 'Amount mismatch, order flagged as failed' })
      return
    }

    const result = await fulfillPaidMerchOrder(order, {
      paidAt: new Date().toISOString(),
      transactionId: '',
    })
    res.status(200).json(result)
  } catch (error) {
    console.error('Merch webhook processing error:', error)
    res.status(200).json({ success: false, message: 'Internal error logged' })
  }
}