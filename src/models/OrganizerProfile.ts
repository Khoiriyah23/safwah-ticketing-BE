import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// Paystack subaccount details — populated during organizer onboarding
export interface OrganizerPaystackDetails {
  subaccountCode: string | null // e.g. ACCT_xxxxxxxxxx — set after onboarding
  businessName: string | null
  bankName: string | null
  bankCode: string | null // Paystack bank code e.g. '058' for GTBank
  accountNumber: string | null
  accountName: string | null // verified account name from Paystack
  isVerified: boolean // true after Paystack subaccount is created successfully
  /**
   * Paystack's OWN verification of the subaccount, which is a different
   * thing from isVerified above and the reason this field exists. A
   * subaccount can be created, active, and carry a resolved account name
   * while Paystack still refuses to settle to it. That happened in
   * December 2026: an organizer's money sat in a pending settlement for
   * days while this admin panel showed him a green tick.
   *
   * null means never checked — not the same as false, and must never be
   * treated as a failure.
   */
  payoutVerified: boolean | null
  payoutCheckedAt: Date | null
}

export interface IOrganizerProfile {
  user: Types.ObjectId
    organizationName: string
  description?: string
  website?: string
  businessEmail?: string
  phone?: string
  logo: string | null
  paystack: OrganizerPaystackDetails
  totalEventsCreated: number
  totalTicketsSold: number
  freeEventsUsed: number
  freeTierUnlimited: boolean
  isApproved: boolean
  createdAt: Date
  updatedAt: Date
}

export type OrganizerProfileDocument = HydratedDocument<IOrganizerProfile>

type OrganizerProfileModel = Model<IOrganizerProfile>

const organizerProfileSchema = new Schema<IOrganizerProfile, OrganizerProfileModel>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true, // one profile per user
    },

    organizationName: {
      type: String,
      required: [true, 'Organization name is required'],
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

        website: {
      type: String,
      trim: true,
    },
    businessEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    logo: {
      type: String, // URL
      default: null,
    },

    paystack: {
      subaccountCode: {
        type: String,
        default: null,
      },
      businessName: {
        type: String,
        default: null,
      },
      bankName: {
        type: String,
        default: null,
      },
      bankCode: {
        type: String,
        default: null,
      },
      accountNumber: {
        type: String,
        default: null,
      },
      accountName: {
        type: String,
        default: null,
      },
      isVerified: {
        type: Boolean,
        default: false,
      },
      // Deliberately null by default. An organizer onboarded before this
      // existed has not failed verification — nobody has asked yet.
      payoutVerified: {
        type: Boolean,
        default: null,
      },
      payoutCheckedAt: {
        type: Date,
        default: null,
      },
    },

    // Platform stats
    totalEventsCreated: {
      type: Number,
      default: 0,
    },

    // How many free-tier events this organizer has used. Kept on the profile
    // (not counted from events) so deleting an event never refunds one.
    freeEventsUsed: {
      type: Number,
      default: 0,
    },

    // Admin-granted exemption: this organizer never runs out of free events.
    // Every read compares against true rather than trusting the default, so
    // older profiles that lack the field are safe without a backfill.
    freeTierUnlimited: {
      type: Boolean,
      default: false,
    },

    totalTicketsSold: {
      type: Number,
      default: 0,
    },

    isApproved: {
      type: Boolean,
      default: true, // set to false if you want manual approval flow later
    },
  },
  {
    timestamps: true,
  }
)

const OrganizerProfile = model<IOrganizerProfile, OrganizerProfileModel>(
  'OrganizerProfile',
  organizerProfileSchema
)

export default OrganizerProfile
