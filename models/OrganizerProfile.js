const mongoose = require('mongoose')

const organizerProfileSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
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

    logo: {
      type: String, // URL
      default: null,
    },

    // Paystack subaccount details
    paystack: {
      subaccountCode: {
        type: String,
        default: null, // e.g. ACCT_xxxxxxxxxx — set after onboarding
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
        default: null, // Paystack bank code e.g. '058' for GTBank
      },
      accountNumber: {
        type: String,
        default: null,
      },
      accountName: {
        type: String,
        default: null, // verified account name from Paystack
      },
      isVerified: {
        type: Boolean,
        default: false, // true after Paystack subaccount is created successfully
      },
    },

    // Platform stats
    totalEventsCreated: {
      type: Number,
      default: 0,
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

module.exports = mongoose.model('OrganizerProfile', organizerProfileSchema)
