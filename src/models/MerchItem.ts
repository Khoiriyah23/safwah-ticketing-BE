import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

export interface MerchVariant {
  label: string // e.g. 'Medium', 'Red', 'Medium / Red'
  size?: string
  color?: string
  stock: number
  heldCount: number // reserved by pending (unpaid) orders — prevents overselling
}

export interface IMerchItem {
  organizer: Types.ObjectId
  organizerProfile: Types.ObjectId
  // Optional — if empty, item is available across all of this organizer's
  // events (a general shop item); if populated, only available for those
  // specific events.
  events: Types.ObjectId[]
  name: string
  description?: string
  images: string[] // Cloudinary URLs
  price: number // in kobo
  variants: MerchVariant[] // empty array = no variants, single stock count on the item itself
  colors: { name: string; hex: string }[] // swatch colours for the buyer's colour picker
  stock: number // used only when variants is empty
  heldCount: number // reserved by pending (unpaid) orders — used only when variants is empty
  isActive: boolean // organizer can hide/retire an item
  createdAt: Date
  updatedAt: Date
}

export type MerchItemDocument = HydratedDocument<IMerchItem>

type MerchItemModel = Model<IMerchItem>

const merchItemSchema = new Schema<IMerchItem, MerchItemModel>(
  {
    organizer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    organizerProfile: {
      type: Schema.Types.ObjectId,
      ref: 'OrganizerProfile',
      required: true,
    },

    events: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Event',
      },
    ],

    name: {
      type: String,
      required: [true, 'Item name is required'],
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    images: [String],

    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: 0,
    },

    variants: {
      type: [
        {
          label: { type: String, required: true },
          size: { type: String, trim: true },
          color: { type: String, trim: true },
          stock: { type: Number, required: true, min: 0 },
          heldCount: { type: Number, default: 0, min: 0 },
        },
      ],
      default: [],
    },

    // Presentational only: stock and orders still work off each variant's label.
    colors: {
      type: [
        {
          _id: false,
          name: { type: String, required: true, trim: true },
          hex: { type: String, required: true, match: /^#[0-9a-fA-F]{6}$/ },
        },
      ],
      default: [],
    },

    stock: {
      type: Number,
      default: 0,
      min: 0,
    },

    heldCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
)

merchItemSchema.index({ organizer: 1 })
merchItemSchema.index({ events: 1 })

const MerchItem = model<IMerchItem, MerchItemModel>('MerchItem', merchItemSchema)

export default MerchItem