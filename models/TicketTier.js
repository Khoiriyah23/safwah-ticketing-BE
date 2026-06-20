const mongoose = require('mongoose')

const ticketTierSchema = new mongoose.Schema(
  {
    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    name: {
      type: String,
      required: [true, 'Tier name is required'],
      trim: true,
      // e.g. 'Regular', 'VIP', 'VVIP', 'Early Bird', 'Table for 5'
    },

    description: {
      type: String,
      trim: true,
      // e.g. 'Includes access to main hall and welcome drink'
    },

    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: 0,
      // stored in kobo. 0 = free ticket
      // e.g. ₦5,000 = 500000 kobo
    },

    isFree: {
      type: Boolean,
      default: false,
    },

    totalQuantity: {
      type: Number,
      required: [true, 'Total quantity is required'],
      min: 1,
    },

    // Available = totalQuantity - soldCount - heldCount
    soldCount: {
      type: Number,
      default: 0,
    },

    heldCount: {
      type: Number,
      default: 0, // tickets currently in checkout (held for 10 mins)
    },

    // Sales window
    salesStartDate: {
      type: Date,
      default: null, // null = sales open immediately when event is published
    },

    salesEndDate: {
      type: Date,
      default: null, // null = sales close when event starts
    },

    // Per-order limits
    maxPerOrder: {
      type: Number,
      default: 10, // max tickets of this tier per single order
    },

    minPerOrder: {
      type: Number,
      default: 1,
    },

    isVisible: {
      type: Boolean,
      default: true, // organizer can hide a tier temporarily
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    perks: [String], // e.g. ['Front row seating', 'Meet & greet', 'Gift bag']
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
)

// Virtual: how many tickets are available right now
ticketTierSchema.virtual('availableCount').get(function () {
  return this.totalQuantity - this.soldCount - this.heldCount
})

// Virtual: is this tier sold out
ticketTierSchema.virtual('isSoldOut').get(function () {
  return this.availableCount <= 0
})

ticketTierSchema.index({ event: 1 })

module.exports = mongoose.model('TicketTier', ticketTierSchema)
