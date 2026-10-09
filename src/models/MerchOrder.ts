import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'
import type { BuyerSnapshot } from './Order'

export type MerchOrderStatus = 'pending' | 'paid' | 'cancelled' | 'refunded' | 'failed'
export type MerchFulfillmentStatus = 'pending' | 'fulfilled' | 'shipped' | 'delivered'

export interface MerchOrderItem {
  merchItem: Types.ObjectId
  itemName: string // snapshot — in case the item is later renamed
  variantLabel?: string // snapshot of which size/variant was bought, if any
  unitPrice: number // in kobo — snapshot of MerchItem.price at purchase time
  quantity: number
  subtotal: number // unitPrice * quantity, in kobo
}

export interface ShippingAddress {
  fullName: string
  phone: string
  address: string
  city: string
  state: string
  country: string
}

export interface IMerchOrder {
  buyer: Types.ObjectId
  event: Types.ObjectId
  items: MerchOrderItem[]
  subtotal: number // sum of all item subtotals in kobo
  platformFee: number // our flat fee, total across all items in this order
  paystackFee: number // Paystack's own processing fee, grossed up onto the buyer
  totalAmount: number // subtotal + platformFee + paystackFee — this is what buyer pays
  status: MerchOrderStatus
  paystackReference?: string
  paystackTransactionId: string | null
  paidAt: Date | null
  cancelledAt: Date | null
  expiresAt: Date
  buyerSnapshot: BuyerSnapshot
  fulfillmentMode: 'pickup' | 'ship' // resolved at checkout time from the event's setting
  shippingAddress?: ShippingAddress // only present if fulfillmentMode === 'ship'
  fulfillmentStatus: MerchFulfillmentStatus
  trackingNumber: string | null
  fulfilledAt: Date | null
  fulfilledBy: Types.ObjectId | null // organizer/staff who marked it fulfilled/shipped
  shippedAt: Date | null
  deliveredAt: Date | null
  deliveryReminderSentAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type MerchOrderDocument = HydratedDocument<IMerchOrder>

type MerchOrderModel = Model<IMerchOrder>

const merchOrderSchema = new Schema<IMerchOrder, MerchOrderModel>(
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

    items: [
      {
        merchItem: {
          type: Schema.Types.ObjectId,
          ref: 'MerchItem',
          required: true,
        },
        itemName: String,
        variantLabel: String,
        unitPrice: Number,
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        subtotal: Number,
      },
    ],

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

    status: {
      type: String,
      enum: ['pending', 'paid', 'cancelled', 'refunded', 'failed'],
      default: 'pending',
    },

    paystackReference: {
      type: String,
    },

    paystackTransactionId: {
      type: String,
      default: null,
    },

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
      // Same 10-minute hold window as ticket orders — Agenda.js cleanup applies here too.
      default: () => new Date(Date.now() + 10 * 60 * 1000),
    },

    buyerSnapshot: {
      fullName: String,
      email: String,
      phone: String,
    },

    fulfillmentMode: {
      type: String,
      enum: ['pickup', 'ship'],
      required: true,
    },

    shippingAddress: {
      fullName: String,
      phone: String,
      address: String,
      city: String,
      state: String,
      country: String,
    },

    fulfillmentStatus: {
      type: String,
      enum: ['pending', 'fulfilled', 'shipped', 'delivered'],
      default: 'pending',
    },

    trackingNumber: {
      type: String,
      default: null,
    },

    fulfilledAt: {
      type: Date,
      default: null,
    },

    shippedAt: {
      type: Date,
      default: null,
    },

    deliveryReminderSentAt: {
      type: Date,
      default: null,
    },

    deliveredAt: {
      type: Date,
      default: null,
    },

    fulfilledBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
)

merchOrderSchema.index({ buyer: 1 })
merchOrderSchema.index({ event: 1 })
merchOrderSchema.index({ paystackReference: 1 }, { unique: true, sparse: true })
merchOrderSchema.index({ status: 1, expiresAt: 1 }) // for Agenda cleanup job

const MerchOrder = model<IMerchOrder, MerchOrderModel>('MerchOrder', merchOrderSchema)

export default MerchOrder