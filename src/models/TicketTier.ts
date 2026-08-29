import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// The only group sizes organizers can configure a discount for
export const ALLOWED_GROUP_SIZES = [3, 5, 7, 10] as const

export interface ITicketTier {
  event: Types.ObjectId
  name: string // e.g. 'Regular', 'VIP', 'VVIP', 'Early Bird', 'Table for 5'
  description?: string // e.g. 'Includes access to main hall and welcome drink'
  price: number // stored in kobo. 0 = free ticket. e.g. ₦5,000 = 500000 kobo
  isFree: boolean
  totalQuantity: number
  soldCount: number
  heldCount: number // tickets currently in checkout (held for 10 mins)
  salesStartDate: Date | null // null = sales open immediately when event is published
  salesEndDate: Date | null // null = sales close when event starts
  maxPerOrder: number // max tickets of this tier per single order
  minPerOrder: number
  groupDiscounts: { groupSize: number; discountPerPerson: number }[] // e.g. [{ groupSize: 5, discountPerPerson: 1000 }] — organizer-set discount off the per-person price for that group size. groupSize must be one of ALLOWED_GROUP_SIZES.
  isVisible: boolean // organizer can hide a tier temporarily
  isActive: boolean
  isEarlyBird: boolean // cosmetic flag for email wording only
  salesStartNotifiedAt: Date | null
  salesEndNotifiedAt: Date | null
  perks: string[] // e.g. ['Front row seating', 'Meet & greet', 'Gift bag']
  createdAt: Date
  updatedAt: Date
}

export interface ITicketTierVirtuals {
  availableCount: number // totalQuantity - soldCount - heldCount
  isSoldOut: boolean
}

export type TicketTierDocument = HydratedDocument<ITicketTier, ITicketTierVirtuals>

type TicketTierModel = Model<ITicketTier, object, object, ITicketTierVirtuals>

const ticketTierSchema = new Schema<ITicketTier, TicketTierModel, object, object, ITicketTierVirtuals>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    name: {
      type: String,
      required: [true, 'Tier name is required'],
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: 0,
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
      default: 0,
    },

    // Sales window
    salesStartDate: {
      type: Date,
      default: null,
    },

    salesEndDate: {
      type: Date,
      default: null,
    },

    // Per-order limits
    maxPerOrder: {
      type: Number,
      default: 10,
    },

        minPerOrder: {
      type: Number,
      default: 1,
    },

    groupDiscounts: {
      type: [
        {
          groupSize: { type: Number, enum: [3, 5, 7, 10], required: true },
          discountPerPerson: { type: Number, required: true, min: 0 },
        },
      ],
      default: [],
    },

        isVisible: {
      type: Boolean,
      default: true,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // Marks this tier as an early-bird tier for notification-email wording.
    // Purely cosmetic for emails — sales-window enforcement itself is
    // driven entirely by salesStartDate/salesEndDate regardless of this flag.
    isEarlyBird: {
      type: Boolean,
      default: false,
    },

    // Set once the "sales have started" / "sales have ended" organizer
    // notification email has actually been sent for this tier, so the
    // scheduled job never sends the same email twice.
    salesStartNotifiedAt: {
      type: Date,
      default: null,
    },
    salesEndNotifiedAt: {
      type: Date,
      default: null,
    },

    perks: [String],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
)

// Virtual: how many tickets are available right now
ticketTierSchema.virtual('availableCount').get(function (this: TicketTierDocument) {
  return this.totalQuantity - this.soldCount - this.heldCount
})

// Virtual: is this tier sold out
ticketTierSchema.virtual('isSoldOut').get(function (this: TicketTierDocument) {
  return this.availableCount <= 0
})

ticketTierSchema.index({ event: 1 })

const TicketTier = model<ITicketTier, TicketTierModel>('TicketTier', ticketTierSchema)

export default TicketTier
