const mongoose = require('mongoose')

const eventSchema = new mongoose.Schema(
  {
    organizer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    organizerProfile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganizerProfile',
      required: true,
    },

    title: {
      type: String,
      required: [true, 'Event title is required'],
      trim: true,
    },

    description: {
      type: String,
      required: [true, 'Event description is required'],
    },

    category: {
      type: String,
      enum: [
        'concert',
        'conference',
        'workshop',
        'wedding',
        'religious',
        'sports',
        'exhibition',
        'other',
      ],
      default: 'other',
    },

    coverImage: {
      type: String, // URL
      default: null,
    },

    venue: {
      name: { type: String, required: true },
      address: { type: String, required: true },
      city: { type: String, required: true },
      state: { type: String, required: true },
      country: { type: String, default: 'Nigeria' },
    },

    // for online events
    isOnline: {
      type: Boolean,
      default: false,
    },

    onlineLink: {
      type: String,
      default: null,
    },

    startDate: {
      type: Date,
      required: [true, 'Start date is required'],
    },

    endDate: {
      type: Date,
      required: [true, 'End date is required'],
    },

    status: {
      type: String,
      enum: ['draft', 'published', 'cancelled', 'completed'],
      default: 'draft',
    },

    // PAID = attendees buy tickets individually (ticket price + platform fee + paystack fee)
    // INVITATION = free for attendees; organizer pre-pays for guest capacity instead
    // (weddings, walimah, graduations, family events, reunions)
    eventType: {
      type: String,
      enum: ['paid', 'invitation'],
      default: 'paid',
    },

    // Only populated/relevant when eventType === 'invitation'
    invitation: {
      // Running total of guest capacity the organizer has paid for so far.
      // Starts at 0 until they purchase their first package. Each top-up
      // ADDS to this number (e.g. 200 then +300 later = 500 total).
      totalCapacity: {
        type: Number,
        default: 0,
      },

      // Free buffer slots on top of totalCapacity, per our business rule
      // (currently 10, but kept as a stored field rather than a hardcoded
      // constant so it could be adjusted per event in the future if needed)
      bufferCapacity: {
        type: Number,
        default: 10,
      },

      // How many free tickets/RSVPs have actually been claimed so far.
      // Effective limit at any time = totalCapacity + bufferCapacity.
      claimedCount: {
        type: Number,
        default: 0,
      },

      // Lightweight audit trail of every package purchase for this event.
      // Not used for capacity logic itself (totalCapacity is the source of
      // truth) — purely for record-keeping / future dashboard / disputes.
      packageHistory: [
        {
          guests: Number,        // package size purchased, e.g. 200
          pricePerGuest: Number, // in kobo, e.g. 5000 (₦50)
          totalCostKobo: Number, // guests * pricePerGuest
          paystackReference: String,
          purchasedAt: { type: Date, default: Date.now },
        },
      ],
    },

    // Paystack subaccount code copied from organizer at time of event creation
    // Stored here so even if organizer updates bank details later,
    // this event still pays to the correct account
    paystackSubaccountCode: {
      type: String,
      required: true,
    },

    // Safwah platform fee per ticket in kobo (150 NGN = 15000 kobo)
    platformFeePerTicket: {
      type: Number,
      default: 15000, // in kobo
    },

    // Aggregated stats — updated on each sale
    stats: {
      totalTicketsSold: { type: Number, default: 0 },
      totalRevenue: { type: Number, default: 0 }, // in kobo
      totalPlatformFees: { type: Number, default: 0 }, // in kobo
    },

    tags: [String],

    isFeatured: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
)

// Virtual: how many free invitation slots remain (only meaningful for
// eventType === 'invitation'; returns 0 for paid events automatically
// since totalCapacity/claimedCount default to 0)
eventSchema.virtual('invitation.availableSlots').get(function () {
  const limit = (this.invitation?.totalCapacity || 0) + (this.invitation?.bufferCapacity || 0)
  const claimed = this.invitation?.claimedCount || 0
  return Math.max(limit - claimed, 0)
})

// Index for fast queries
eventSchema.index({ startDate: 1, status: 1 })
eventSchema.index({ organizer: 1 })
eventSchema.index({ category: 1 })

module.exports = mongoose.model('Event', eventSchema)