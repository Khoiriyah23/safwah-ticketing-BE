import { Schema, model, type HydratedDocument, type Model } from 'mongoose'

// Platform-wide guest packages for Invitation Events (weddings, walimah,
// graduations, family events, reunions). Same pricing for every organizer —
// managed by admins via /api/admin/guest-packages, not hardcoded in code.
export interface IGuestPackage {
  guests: number // package size, e.g. 100, 200, 300
  priceKobo: number // total price for this package, in kobo (e.g. ₦2,000 = 200000 kobo)
  isActive: boolean // inactive packages are hidden from organizers but preserved for history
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
      unique: true,
    },

    priceKobo: {
      type: Number,
      required: [true, 'Price is required'],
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

const GuestPackage = model<IGuestPackage, GuestPackageModel>('GuestPackage', guestPackageSchema)

export default GuestPackage
