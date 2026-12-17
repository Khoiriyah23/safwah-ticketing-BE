import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'cancelled'
  | 'refunded'
  | 'failed'
  // Money taken that could not be turned into a ticket — the event was
  // deleted, or payment landed after the order closed. Terminal, and the
  // only status meaning a human owes the buyer their money back.
  | 'refund_due'

export interface OrderItem {
  tier: Types.ObjectId
  tierName: string // snapshot — in case tier name changes later
  quantity: number // number of tickets/QR codes purchased for this line
  groupSize: number // 1 for individual; N for a group bundle (matches a tier's configured groupDiscounts entry)
  unitPrice: number // price per ticket/QR in kobo — for a bundle, this is (perPersonPrice - discount) * groupSize
  subtotal: number // unitPrice * quantity in kobo
}

export interface BuyerSnapshot {
  fullName: string
  email: string
  phone?: string
}

export interface IOrder {
  buyer: Types.ObjectId
  event: Types.ObjectId
  items: OrderItem[]
  subtotal: number // sum of all item subtotals in kobo
  platformFee: number // our flat fee, total across all tickets in this order
  paystackFee: number // Paystack's own processing fee, grossed up onto the buyer
  totalAmount: number // subtotal + platformFee + paystackFee — this is what buyer pays
  status: OrderStatus
  refundDueReason?: string // set only alongside status 'refund_due'
  paystackReference?: string // Paystack payment reference — unique per transaction
  checkoutAnswers: { questionId: string; label: string; value: string }[] // answers to the organizer's checkout questions
  paystackTransactionId: string | null
  paidAt: Date | null
  cancelledAt: Date | null
  expiresAt: Date
  buyerSnapshot: BuyerSnapshot // in case they delete their account
  createdAt: Date
  updatedAt: Date
}

export type OrderDocument = HydratedDocument<IOrder>

type OrderModel = Model<IOrder>

const orderSchema = new Schema<IOrder, OrderModel>(
  {
    buyer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },

    // Snapshot of items in this order
    items: [
      {
        tier: {
          type: Schema.Types.ObjectId,
          ref: 'TicketTier',
          required: true,
        },
        tierName: String,
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        groupSize: {
          type: Number,
          required: true,
          min: 1,
          default: 1,
        },
        unitPrice: Number,
        subtotal: Number,
      },
    ],

    // Totals
    subtotal: {
      type: Number,
      required: true,
    },

    platformFee: {
      type: Number,
      required: true,
    },

    paystackFee: {
      type: Number,
      default: 0,
    },

    totalAmount: {
      type: Number,
      required: true,
    },

    // Order status lifecycle
    status: {
      type: String,
      enum: ['pending', 'paid', 'cancelled', 'refunded', 'failed', 'refund_due'],
      default: 'pending',
    },

    // Why money was taken that could not become a ticket. Written only
    // alongside status 'refund_due', for whoever processes the refund.
    refundDueReason: {
      type: String,
    },

    // The unique+sparse index for this field is declared once below via
    // orderSchema.index() — declaring it here too would duplicate it.
    paystackReference: {
      type: String,
    },

    checkoutAnswers: [
      {
        questionId: { type: String, required: true },
        label: { type: String, required: true },
        value: { type: String, default: '' },
      },
    ],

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

const Order = model<IOrder, OrderModel>('Order', orderSchema)

export default Order
