import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

/**
 * A prayer or good wish left by a guest.
 *
 * Own collection, same reasoning as RSVPs: a popular wedding would otherwise
 * grow the site document without limit.
 *
 * Nothing is public until the couple approves it. A wall anyone can post to,
 * on a page shared with three hundred relatives, will eventually carry
 * something that embarrasses someone — so 'pending' is the default and the
 * public endpoint only ever returns 'approved'.
 */

export type WishStatus = 'pending' | 'approved' | 'hidden'

export interface IWeddingWish {
  site: Types.ObjectId
  displayName: string
  message: string
  status: WishStatus
  createdAt: Date
  updatedAt: Date
}

export type WeddingWishDocument = HydratedDocument<IWeddingWish>
type WeddingWishModel = Model<IWeddingWish>

const weddingWishSchema = new Schema<IWeddingWish, WeddingWishModel>(
  {
    site: {
      type: Schema.Types.ObjectId,
      ref: 'WeddingSite',
      required: true,
    },

    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },

    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 600,
    },

    status: {
      type: String,
      enum: ['pending', 'approved', 'hidden'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true }
)

// The public wall, and the couple's moderation queue, are both this shape.
weddingWishSchema.index({ site: 1, status: 1, createdAt: -1 })

const WeddingWish = model<IWeddingWish, WeddingWishModel>('WeddingWish', weddingWishSchema)

export default WeddingWish