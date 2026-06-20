const mongoose = require('mongoose')
const { v4: uuidv4 } = require('uuid')

const ticketSchema = new mongoose.Schema(
  {
    // Relationships
    // order/tier are null for Invitation Event tickets (no payment, no
    // TicketTier involved) — they're only populated for paid-event tickets
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },

    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    tier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TicketTier',
      default: null,
    },

    buyer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    // Distinguishes a paid ticket (bought via Order/TicketTier) from a
    // free invitation RSVP claim — useful for filtering/reporting without
    // having to infer it from order/tier being null every time
    ticketType: {
      type: String,
      enum: ['paid', 'invitation'],
      default: 'paid',
    },

    // Unique ticket identifier — used in QR code
    ticketCode: {
      type: String,
      unique: true,
      default: () => uuidv4(), // e.g. 'a1b2c3d4-e5f6-...'
    },

    // Snapshots — so ticket is still readable even if event/tier is edited
    eventSnapshot: {
      title: String,
      startDate: Date,
      endDate: Date,
      venueName: String,
      venueAddress: String,
      city: String,
      coverImage: String,
    },

    tierSnapshot: {
      name: String,       // e.g. 'VIP'
      price: Number,      // in kobo
      perks: [String],
    },

    buyerSnapshot: {
      fullName: String,
      email: String,
      phone: String,
    },

    // QR Code
    qrCodeUrl: {
      type: String,
      default: null, // generated after payment confirms
    },

    // Ticket status
    status: {
      type: String,
      enum: ['active', 'used', 'cancelled', 'refunded'],
      default: 'active',
    },

    // Check-in at the gate
    isCheckedIn: {
      type: Boolean,
      default: false,
    },

    checkedInAt: {
      type: Date,
      default: null,
    },

    checkedInBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User', // the staff member or organizer who scanned the QR
      default: null,
    },

    // Email delivery tracking
    emailSentAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
)

ticketSchema.index({ ticketCode: 1 })   // fast QR scan lookup
ticketSchema.index({ order: 1 })
ticketSchema.index({ event: 1 })
ticketSchema.index({ buyer: 1 })

module.exports = mongoose.model('Ticket', ticketSchema)