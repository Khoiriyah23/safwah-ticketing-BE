const crypto = require('crypto')
const Order = require('../models/Order')
const Event = require('../models/Event')
const TicketTier = require('../models/TicketTier')
const Ticket = require('../models/Ticket')
const paystackService = require('../services/paystack.service')
const qrcodeService = require('../services/qrcode.service')
const emailService = require('../services/email.service')
const feeService = require('../services/fee.service')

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
const checkout = async (req, res, next) => {
  try {
    const { eventId, items } = req.body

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

    if (new Date(event.endDate) < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'This event has already ended',
      })
    }

    // Step 3 — atomically hold each tier's tickets, one at a time
    // This is the core anti-oversell mechanism: findOneAndUpdate with a
    // condition on availableCount means MongoDB guarantees only one
    // request can successfully claim the last remaining tickets, even
    // under heavy concurrent traffic.
    const heldTiers = [] // track what we've successfully held, for rollback if something later fails
    const orderItems = []
    const tierLines = [] // feeds the centralized fee calculator — never derived from client input

    try {
      for (const { tierId, quantity } of items) {
        const tier = await TicketTier.findOne({ _id: tierId, event: eventId })

        if (!tier) {
          throw { status: 404, message: `Ticket tier not found for this event` }
        }

        if (!tier.isActive || !tier.isVisible) {
          throw { status: 400, message: `${tier.name} tickets are not currently available` }
        }

        const now = new Date()
        if (tier.salesStartDate && now < tier.salesStartDate) {
          throw { status: 400, message: `${tier.name} ticket sales haven't started yet` }
        }
        if (tier.salesEndDate && now > tier.salesEndDate) {
          throw { status: 400, message: `${tier.name} ticket sales have closed` }
        }

        if (quantity > tier.maxPerOrder) {
          throw { status: 400, message: `You can only buy up to ${tier.maxPerOrder} ${tier.name} tickets per order` }
        }
        if (quantity < tier.minPerOrder) {
          throw { status: 400, message: `You must buy at least ${tier.minPerOrder} ${tier.name} ticket(s)` }
        }

        // THE ATOMIC OPERATION — this is what prevents overselling.
        // We use a MongoDB aggregation-pipeline update so the comparison
        // (totalQuantity - soldCount - heldCount >= quantity) happens
        // inside the database itself, atomically, not in our JS code.
        const updatedTier = await TicketTier.findOneAndUpdate(
          {
            _id: tierId,
            $expr: {
              $gte: [
                { $subtract: ['$totalQuantity', { $add: ['$soldCount', '$heldCount'] }] },
                quantity,
              ],
            },
          },
          { $inc: { heldCount: quantity } },
          { new: true }
        )

        if (!updatedTier) {
          throw { status: 409, message: `Not enough ${tier.name} tickets available. Please reduce the quantity.` }
        }

        heldTiers.push({ tierId, quantity }) // remember in case we need to roll back

        // unitPrice comes ONLY from our own database record — never from
        // the request body — so a manipulated client payload can never
        // alter what the buyer is actually charged.
        const unitPrice = tier.price
        const lineSubtotal = unitPrice * quantity

        orderItems.push({
          tier: tier._id,
          tierName: tier.name,
          quantity,
          unitPrice,
          subtotal: lineSubtotal,
        })

        tierLines.push({ unitPriceKobo: unitPrice, quantity })
      }
    } catch (holdError) {
      // Roll back any tiers we successfully held before the failure
      for (const held of heldTiers) {
        await TicketTier.findByIdAndUpdate(held.tierId, { $inc: { heldCount: -held.quantity } })
      }

      const status = holdError.status || 500
      const message = holdError.message || 'Could not reserve tickets, please try again'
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
      buyer: req.user._id,
      event: event._id,
      items: orderItems,
      subtotal: ticketSubtotalKobo,
      platformFee: platformFeeKobo,
      paystackFee: paystackFeeKobo,
      totalAmount: totalAmountKobo,
      status: 'pending',
      buyerSnapshot: {
        fullName: req.user.fullName,
        email: req.user.email,
        phone: req.user.phone,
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
const initiatePayment = async (req, res, next) => {
  try {
    const { orderId } = req.params

    // Step 1 — confirm the order exists and belongs to this buyer
    const order = await Order.findById(orderId)

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      })
    }

    if (order.buyer.toString() !== req.user._id.toString()) {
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
    // own processing fee (gross-up math lives in fee.service.js), so we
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
    if (error.response?.data?.message) {
      return res.status(400).json({
        success: false,
        message: error.response.data.message,
      })
    }
    next(error)
  }
}

// @route   POST /api/orders/webhook
// @desc    Paystack calls this automatically after every transaction event.
//          We verify the signature, confirm payment success, convert held
//          tickets into real sold tickets, and generate QR codes.
// NOTE: This route must receive the RAW request body for signature
// verification to work — see the express.raw() middleware note in routes.
const handleWebhook = async (req, res, next) => {
  try {
    // Step 1 — verify this request genuinely came from Paystack
    // Paystack signs the raw request body with our secret key using HMAC SHA512
    const signature = req.headers['x-paystack-signature']
    const computedSignature = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(req.body) // req.body must be the raw buffer here, not parsed JSON
      .digest('hex')

    if (signature !== computedSignature) {
      // Don't process anything — but still respond 200 so Paystack doesn't retry forever
      console.warn('Webhook signature mismatch — possible spoofed request')
      return res.status(401).json({ success: false, message: 'Invalid signature' })
    }

    const event = JSON.parse(req.body.toString())

    // We only care about successful charge events for now
    if (event.event !== 'charge.success') {
      return res.status(200).json({ success: true, message: 'Event ignored' })
    }

    const { reference, status, amount } = event.data

    // Route by reference prefix: "safwah_pkg_" = Invitation Event package
    // purchase (handled entirely separately, no Order/Ticket involved).
    // Everything else falls through to the regular ticket-order flow below.
    if (reference.startsWith('safwah_pkg_')) {
      return handleInvitationPackageWebhook({ reference, status, amount, res })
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
      order.status = 'failed'
      await order.save()
      return res.status(200).json({ success: true, message: 'Payment was not successful' })
    }

    // Step 4 — sanity check the amount paid matches what we expect
    if (amount !== order.totalAmount) {
      console.error(`Amount mismatch for order ${order._id}: expected ${order.totalAmount}, got ${amount}`)
      order.status = 'failed'
      await order.save()
      return res.status(200).json({ success: true, message: 'Amount mismatch, order flagged as failed' })
    }

    // Step 5 — mark the order as paid
    order.status = 'paid'
    order.paidAt = new Date()
    await order.save()

    // Step 6 — fetch the event for snapshot data on each ticket
    const eventDoc = await Event.findById(order.event)

    // Step 7 — for each item in the order, convert held tickets into real
    // sold tickets, one Ticket document per individual ticket purchased
    const createdTickets = [] // collected so we can email them all in one message

    for (const item of order.items) {
      const tier = await TicketTier.findById(item.tier)

      // Move quantity from heldCount to soldCount atomically
      await TicketTier.findByIdAndUpdate(item.tier, {
        $inc: { heldCount: -item.quantity, soldCount: item.quantity },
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
          },
          buyerSnapshot: order.buyerSnapshot,
        })

        // Generate the QR code for this specific ticket
        const qrCodeUrl = await qrcodeService.generateQrCode(ticket.ticketCode)
        ticket.qrCodeUrl = qrCodeUrl
        await ticket.save()

        createdTickets.push(ticket)
      }
    }

    // Step 8 — update event-level stats
    eventDoc.stats.totalTicketsSold += order.items.reduce((sum, i) => sum + i.quantity, 0)
    eventDoc.stats.totalRevenue += order.subtotal
    eventDoc.stats.totalPlatformFees += order.platformFee
    await eventDoc.save()

    // Step 9 — email the tickets to the buyer
    // This is wrapped in its own try/catch deliberately: if email sending
    // fails (bad SMTP credentials, Gmail rate limit, etc), the payment is
    // still valid and the tickets still exist in the database — we don't
    // want an email hiccup to make us respond with failure to Paystack or
    // leave the order in a broken state. The buyer can still see their
    // ticket via the app even if the email never arrives.
    try {
      await emailService.sendTicketEmail({ order, tickets: createdTickets })

      const now = new Date()
      await Ticket.updateMany(
        { _id: { $in: createdTickets.map((t) => t._id) } },
        { $set: { emailSentAt: now } }
      )
    } catch (emailError) {
      console.error(`Failed to send ticket email for order ${order._id}:`, emailError.message)
    }

    res.status(200).json({ success: true, message: 'Order processed and tickets generated' })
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
const handleInvitationPackageWebhook = async ({ reference, status, amount, res }) => {
  try {
    if (status !== 'success') {
      return res.status(200).json({ success: true, message: 'Package payment was not successful' })
    }

    // Extract the eventId out of the reference itself (format is fixed,
    // see purchasePackage in invitation.controller.js)
    const parts = reference.split('_') // ['safwah', 'pkg', '<eventId>', '<randomHex>']
    const eventId = parts[2]

    const event = await Event.findById(eventId)

    if (!event) {
      console.warn(`Invitation package webhook received for unknown event: ${eventId}`)
      return res.status(200).json({ success: true, message: 'Event not found, ignored' })
    }

    // Idempotency check — has this exact reference already been credited?
    // We check packageHistory rather than a separate Order document since
    // package purchases don't create one.
    const alreadyProcessed = event.invitation.packageHistory.some(
      (entry) => entry.paystackReference === reference
    )

    if (alreadyProcessed) {
      return res.status(200).json({ success: true, message: 'Package already processed' })
    }

    // Derive guests/pricePerGuest from the amount actually paid, since that's
    // the authoritative figure from Paystack — guards against any tampering
    // between initialization and webhook delivery.
    // amount is in kobo; pricePerGuest is fixed at 5000 kobo (₦50) for all packages.
    const PRICE_PER_GUEST_KOBO = 5000
    const guests = Math.round(amount / PRICE_PER_GUEST_KOBO)

    event.invitation.totalCapacity += guests
    event.invitation.packageHistory.push({
      guests,
      pricePerGuest: PRICE_PER_GUEST_KOBO,
      totalCostKobo: amount,
      paystackReference: reference,
      purchasedAt: new Date(),
    })

    await event.save()

    res.status(200).json({
      success: true,
      message: `Invitation capacity credited: +${guests} guests`,
    })
  } catch (error) {
    console.error('Invitation package webhook error:', error)
    res.status(200).json({ success: false, message: 'Internal error logged' })
  }
}

module.exports = { checkout, initiatePayment, handleWebhook }