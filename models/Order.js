const mongoose = require('mongoose')

const orderSchema = new mongoose.Schema(
  {
    buyer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    // Snapshot of items in this order
    items: [
      {
        tier: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'TicketTier',
          required: true,
        },
        tierName: String,     // snapshot — in case tier name changes later
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        unitPrice: Number,    // price per ticket in kobo at time of purchase
        subtotal: Number,     // unitPrice * quantity in kobo
      },
    ],

    // Totals
    subtotal: {
      type: Number,
      required: true, // sum of all item subtotals in kobo
    },

    platformFee: {
      type: Number,
      required: true, // our flat fee, total across all tickets in this order
    },

    paystackFee: {
      type: Number,
      default: 0, // Paystack's own processing fee, grossed up onto the buyer
    },

    totalAmount: {
      type: Number,
      required: true, // subtotal + platformFee + paystackFee — this is what buyer pays
    },

    // Order status lifecycle
    status: {
      type: String,
      enum: ['pending', 'paid', 'cancelled', 'refunded', 'failed'],
      default: 'pending',
    },

    // Paystack payment reference — unique per transaction
    paystackReference: {
      type: String,
      sparse: true,
    },

    paystackTransactionId: {
      type: String,
      default: null,
    },

    // Timestamps for order lifecycle
    paidAt: {
      type: Date,
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    expiresAt: {
      type: Date,
      // Order expires if not paid within 10 minutes — Agenda.js will handle cleanup
      default: () => new Date(Date.now() + 10 * 60 * 1000),
    },

    // Buyer contact snapshot (in case they delete account)
    buyerSnapshot: {
      fullName: String,
      email: String,
      phone: String,
    },
  },
  {
    timestamps: true,
  }
)

orderSchema.index({ buyer: 1 })
orderSchema.index({ event: 1 })
orderSchema.index({ paystackReference: 1 }, { unique: true, sparse: true })
orderSchema.index({ status: 1, expiresAt: 1 }) // for Agenda cleanup job

module.exports = mongoose.model('Order', orderSchema)
