import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'
import { v4 as uuidv4 } from 'uuid'
import type { BuyerSnapshot } from './Order'

// Distinguishes a paid ticket (bought via Order/TicketTier) from a
// free invitation RSVP claim — useful for filtering/reporting without
// having to infer it from order/tier being null every time
export type TicketType = 'paid' | 'invitation'

export type TicketStatus = 'active' | 'used' | 'cancelled' | 'refunded'

// Snapshots — so the ticket is still readable even if event/tier is edited
export interface TicketEventSnapshot {
  title: string
  startDate: Date
  endDate: Date
  venueName?: string
  venueAddress?: string
  city?: string
  coverImage?: string | null
}

export interface TicketTierSnapshot {
  name: string // e.g. 'VIP'
  price: number // in kobo
  perks: string[]
  groupSize: number // 1 for a normal ticket; >1 for a bundle (e.g. "Group of 5")
}

export interface ITicket {
  // order/tier are null for Invitation Event tickets (no payment, no
  // TicketTier involved) — they're only populated for paid-event tickets
  order: Types.ObjectId | null
  event: Types.ObjectId
  tier: Types.ObjectId | null
  buyer: Types.ObjectId | null
  ticketType: TicketType
  ticketCode: string // unique ticket identifier — used in QR code
  eventSnapshot: TicketEventSnapshot
  tierSnapshot: TicketTierSnapshot
  checkoutAnswers: { questionId: string; label: string; value: string }[] // copied from the order or RSVP
  buyerSnapshot: BuyerSnapshot
  qrCodeUrl: string | null // generated after payment confirms
  status: TicketStatus
  isCheckedIn: boolean
  checkedInAt: Date | null
  checkedInBy: Types.ObjectId | null // the staff member or organizer who scanned the QR
  emailSentAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type TicketDocument = HydratedDocument<ITicket>

type TicketModel = Model<ITicket>

const ticketSchema = new Schema<ITicket, TicketModel>(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },

    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    tier: {
      type: Schema.Types.ObjectId,
      ref: 'TicketTier',
      default: null,
    },

    buyer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: false,
    },

    ticketType: {
      type: String,
      enum: ['paid', 'invitation'],
      default: 'paid',
    },

    ticketCode: {
      type: String,
      unique: true,
      default: () => uuidv4(), // e.g. 'a1b2c3d4-e5f6-...'
    },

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
      name: String,
      price: Number,
      perks: [String],
      groupSize: { type: Number, default: 1 },
    },

    checkoutAnswers: [
      {
        questionId: { type: String, required: true },
        label: { type: String, required: true },
        value: { type: String, default: '' },
      },
    ],

    buyerSnapshot: {
      fullName: String,
      email: String,
      phone: String,
    },

    qrCodeUrl: {
      type: String,
      default: null,
    },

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
      type: Schema.Types.ObjectId,
      ref: 'User',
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

// ticketCode already has a unique index from its field definition —
// that same index serves the fast QR scan lookup.
ticketSchema.index({ order: 1 })
ticketSchema.index({ event: 1 })
ticketSchema.index({ buyer: 1 })

const Ticket = model<ITicket, TicketModel>('Ticket', ticketSchema)

export default Ticket
