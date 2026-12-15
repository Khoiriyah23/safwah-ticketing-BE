import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

/**
 * A guest's response to a wedding site.
 *
 * Kept in its own collection rather than embedded in the site, so a popular
 * wedding cannot grow the site document past Mongo's limit and the owner's
 * RSVP list can be paged and exported on its own.
 */

export type RsvpAttending = 'yes' | 'no' | 'maybe'

export interface IWeddingRsvp {
  site: Types.ObjectId
  guestName: string
  phone: string | null
  email: string | null
  attending: RsvpAttending
  /** Which partner invited them. Null when the template does not ask. */
  side: 'partner1' | 'partner2' | null
  /** How they know the couple, in the guest's own words. */
  relationship: string | null
  // Total people coming, including the person responding.
  guests: number
  message: string | null
  // Generated once per form load in the browser. A guest who taps twice, or
  // whose connection drops after the write already landed, sends the same
  // value — so the repeat is recognised instead of inflating the headcount.
  submissionId: string | null
  createdAt: Date
  updatedAt: Date
}

export type WeddingRsvpDocument = HydratedDocument<IWeddingRsvp>
type WeddingRsvpModel = Model<IWeddingRsvp>

const weddingRsvpSchema = new Schema<IWeddingRsvp, WeddingRsvpModel>(
  {
    site: {
      type: Schema.Types.ObjectId,
      ref: 'WeddingSite',
      required: true,
    },

    guestName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },

    phone: {
      type: String,
      default: null,
      trim: true,
      maxlength: 40,
    },

    email: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
      maxlength: 160,
    },

    attending: {
      type: String,
      enum: ['yes', 'no', 'maybe'],
      required: true,
    },

    side: {
      type: String,
      enum: ['partner1', 'partner2', null],
      default: null,
    },

    relationship: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },

    guests: {
      type: Number,
      default: 1,
      min: 1,
      max: 10,
    },

    message: {
      type: String,
      default: null,
      trim: true,
      maxlength: 600,
    },

    submissionId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 64,
    },
  },
  { timestamps: true }
)

// The owner's RSVP list, newest first, and the export.
weddingRsvpSchema.index({ site: 1, createdAt: -1 })

// Partial, so the rows with no key — a guest with scripting off, an older
// invitation — do not all collide on null. The database is the arbiter
// deliberately: checking first and then writing leaves a window between the
// two, which is exactly the double-tap this is meant to catch.
weddingRsvpSchema.index(
  { site: 1, submissionId: 1 },
  { unique: true, partialFilterExpression: { submissionId: { $type: 'string' } } }
)

const WeddingRsvp = model<IWeddingRsvp, WeddingRsvpModel>('WeddingRsvp', weddingRsvpSchema)

export default WeddingRsvp