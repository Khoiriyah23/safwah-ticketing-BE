import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// Mirrors Ticket's relationship to Order: Order is the payment/transaction
// record (now carrying merch line items alongside ticket tier items);
// MerchOrderItem is the per-line deliverable, created after payment
// confirms, tracked independently of payment status.
export type MerchFulfillmentStatus = 'pending' | 'fulfilled' | 'shipped' | 'delivered'

export interface MerchItemSnapshot {
  name: string
  price: number // in kobo
  variantLabel?: string
  image?: string | null
}

export interface ShippingAddress {
  fullName: string
  phone: string
  address: string
  city: string
  state: string
  country: string
}

export interface IMerchOrderItem {
  order: Types.ObjectId
  event: Types.ObjectId | null // null if this merch item wasn't tied to a specific event
  merchItem: Types.ObjectId
  buyer: Types.ObjectId
  itemSnapshot: MerchItemSnapshot
  quantity: number
  subtotal: number // itemSnapshot.price * quantity, in kobo
  fulfillmentMode: 'pickup' | 'ship'
  shippingAddress?: ShippingAddress // only present if fulfillmentMode === 'ship'
  status: MerchFulfillmentStatus
  trackingNumber: string | null
  fulfilledAt: Date | null
  fulfilledBy: Types.ObjectId | null // organizer/staff who marked it fulfilled/picked-up
  createdAt: Date
  updatedAt: Date
}

export type MerchOrderItemDocument = HydratedDocument<IMerchOrderItem>

type MerchOrderItemModel = Model<IMerchOrderItem>

const merchOrderItemSchema = new Schema<IMerchOrderItem, MerchOrderItemModel>(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
    },

    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      default: null,
    },

    merchItem: {
      type: Schema.Types.ObjectId,
      ref: 'MerchItem',
      required: true,
    },

    buyer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    itemSnapshot: {
      name: String,
      price: Number,
      variantLabel: String,
      image: String,
    },

    quantity: {
      type: Number,
      required: true,
      min: 1,
    },

    subtotal: {
      type: Number,
      required: true,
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

    status: {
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

merchOrderItemSchema.index({ order: 1 })
merchOrderItemSchema.index({ event: 1 })
merchOrderItemSchema.index({ buyer: 1 })
merchOrderItemSchema.index({ status: 1 })

const MerchOrderItem = model<IMerchOrderItem, MerchOrderItemModel>(
  'MerchOrderItem',
  merchOrderItemSchema
)

export default MerchOrderItem