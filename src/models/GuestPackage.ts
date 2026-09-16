import { Schema, model, type HydratedDocument, type Model } from 'mongoose'

// Platform-wide guest packages for Invitation Events (weddings, walimah,
// graduations, family events, reunions). Same pricing for every organizer —
// managed by admins via /api/admin/guest-packages, not hardcoded in code.
export type GuestPackageType = 'standard' | 'application'

export interface IGuestPackage {
  guests: number // package size,e.g. 100, 200, 300
  priceKobo: number // total price for this package, in kobo (e.g. ₦2,000 = 200000 kobo)
  // 'standard' = shown for ordinary invitation events. 'application' =
  // shown only when the event's applicationRequired is true — priced
  // separately since vetting attendees is extra value.
  type: GuestPackageType
  isActive: boolean // inactive packages are hidden from organizersbut preserved for history
  createdAt: Date
  updatedAt: Date
}

export type GuestPackageDocument = HydratedDocument<IGuestPackage>

type GuestPackageModel = Model<IGuestPackage>

const guestPackageSchema = new Schema<IGuestPackage, GuestPackageModel>(
  {
    guests: {
      type: Number,
      required: [true, 'Guest count is required'],
      min: 1,
    },

    priceKobo: {
      type: Number,
      required: [true, 'Price is required'],
      min: 0,
    },

    type: {
      type: String,
      enum: ['standard', 'application'],
      default: 'standard',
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

// A given guest count can exist once per type (e.g. "100 guests" can have
// both a standard AND an application-gated price), but not duplicated
// within the same type.
guestPackageSchema.index({ guests: 1, type: 1 }, { unique: true })

const GuestPackage = model<IGuestPackage, GuestPackageModel>('GuestPackage', guestPackageSchema)

export default GuestPackage
