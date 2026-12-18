import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

export type EventCategory =
  | 'concert'
  | 'conference'
  | 'workshop'
  | 'wedding'
  | 'religious'
  | 'sports'
  | 'exhibition'
  | 'other'

export type EventStatus = 'draft' | 'published' | 'cancelled' | 'completed'

// SINGLE = one scan admits and permanently uses the ticket (default, matches
// all existing behavior). MULTI_DAY = for events spanning several days
// (bootcamps, multi-day conferences) — the ticket is never marked "used";
// instead each calendar day's attendance is logged separately via the
// Attendance model, so the same ticket can be scanned again on a later day.
export type CheckInMode = 'single' | 'multi-day'

// PAID = attendees buy tickets individually (ticket price + platform fee + paystack fee)
// INVITATION = free for attendees; organizer pre-pays for guest capacity instead
// (weddings, walimah, graduations, family events, reunions)
export type EventType = 'paid' | 'invitation'

export type ApplicationQuestionType = 'text' | 'textarea' | 'select' | 'multiselect' | 'number'

export interface ApplicationQuestion {
  id: string
  label: string
  type: ApplicationQuestionType
  required: boolean
  options?: string[] // only used for 'select' / 'multiselect'
}

export interface EventVenue {
  name: string
  address: string
  city: string
  state: string
  country: string
  lat?: number
  lng?: number
  directions?: string // optional landmarks or directions typed by the organizer
}

export interface PackageHistoryEntry {
  guests: number // package size purchased, e.g. 200
  pricePerGuest: number // in kobo, e.g. 5000 (₦50)
  totalCostKobo: number // guests * pricePerGuest
  paystackReference?: string
  purchasedAt: Date
}

export interface EventInvitation {
  totalCapacity: number
  bufferCapacity: number
  claimedCount: number
  // How many attendees the ORGANIZER wants, set by them like a paid tier's
  // quantity. null falls back to totalCapacity + bufferCapacity, which is how
  // every event created before this field behaves — so nothing live changes.
  attendeeLimit: number | null
  packageHistory: PackageHistoryEntry[]
}

export interface EventStats {
  totalTicketsSold: number
  totalRevenue: number // in kobo
  totalPlatformFees: number // in kobo
}

export interface IEvent {
  organizer: Types.ObjectId
  organizerProfile: Types.ObjectId
  title: string
  slug: string
  description: string
  category: EventCategory
  coverImage: string | null
  sponsors: { name: string; logoUrl: string; link: string | null; label: string; showName: boolean }[]
  venue?: EventVenue
  isOnline: boolean
  onlineLink: string | null
  startDate: Date
  endDate: Date
  status: EventStatus
  eventType: EventType
  invitation: EventInvitation
  checkInMode: CheckInMode
  checkInsPerDay: number
  merchEnabled: boolean
  merchFulfillmentMode: 'pickup' | 'ship' | 'both'
  merchPlatformFeePerItem: number
  // When true, attendees must submit an application (answering
  // applicationForm.questions) and be approved by the organizer before
  // they're allowed to claim/buy a ticket. Default false — purely
  // additive, no existing event's behavior changes.
    applicationRequired:boolean
  // When true, the organizer issues tickets via CSV upload (bulk issuance)
  // instead of attendees claiming/buying. Opt-in at creation. Default false.
  bulkTicketing: boolean
  // Published and fully working — tickets, bulk issuance, scanning — but
  // kept out of the public events list. Reachable only by its direct link,
  // for private group contracts, corporate bookings and invitations.
  isUnlisted: boolean
  applicationForm: { questions: ApplicationQuestion[] }
  checkoutFields: ApplicationQuestion[] // extra questions buyers answer at checkout / RSVP
  postPurchaseUrl: string | null // e.g. a WhatsApp group; shown to buyers only
  // Organizer-controlled switch that stops NEW applications (and new
  // purchases/claims on non-gated events) while the event stays published.
  // Never touches existing tickets, orders or applications.
  registrationClosed: boolean
  // Optional window for free events: when RSVPs/applications open and close.
  // null = open from publish / until the event ends.
  registrationStartDate: Date | null
  registrationEndDate: Date | null
  paystackSubaccountCode: string
  platformFeePerTicket: number
  stats: EventStats
  tags: string[]
  isFeatured: boolean
  createdAt: Date
  updatedAt: Date
}

export type EventDocument = HydratedDocument<IEvent>

type EventModel = Model<IEvent>

const eventSchema = new Schema<IEvent, EventModel>(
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

    title: {
      type: String,
      required: [true, 'Event title is required'],
      trim: true,
    },
    // URL-friendly identifier derived from the title at creation time, e.g.
    // "al-firdaus-youth-summit-2". Generated once and never changed even if
    // the title is later edited, so shared links stay stable. Sparse+unique
    // so older events created before this field existed can have no slug
    // without violating the unique index.
    slug: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },

    description: {
      type: String,
      required: [true, 'Event description is required'],
    },

    category: {
      type: String,
      enum: [
        'concert',
        'conference',
        'workshop',
        'wedding',
        'religious',
        'sports',
        'exhibition',
        // Group meal services, iftar sittings and catering contracts — a
        // restaurant hosting people rather than an event hiring a venue.
        'dining',
        'other',
      ],
      default: 'other',
    },

    coverImage: {
      type: String, // URL
      default: null,
    },

    sponsors: {
      type: [
        {
          _id: false,
          name: { type: String, required: true, trim: true, maxlength: 60 },
          logoUrl: { type: String, required: true },
          link: { type: String, default: null },
          showName: { type: Boolean, default: true },
          label: {
            type: String,
            enum: ['Powered by', 'Sponsored by', 'In partnership with'],
            default: 'Powered by',
          },
        },
      ],
      default: [],
    },

        venue: {
      // Nested paths, not a sub-schema — so Mongoose validates these on every
      // document even when venue is never set. An online event has no venue,
      // so each required is gated on the event being physical.
      name: {
        type: String,
        required: function (this: { isOnline?: boolean }) {
          return !this.isOnline
        },
      },
      address: {
        type: String,
        required: function (this: { isOnline?: boolean }) {
          return !this.isOnline
        },
      },
      city: {
        type: String,
        required: function (this: { isOnline?: boolean }) {
          return !this.isOnline
        },
      },
      state: {
        type: String,
        required: function (this: { isOnline?: boolean }) {
          return !this.isOnline
        },
      },
      country: { type: String, default: 'Nigeria' },
      // Coordinates from the Mapbox address search at creation time, used
      // to render a map on the event page. Optional since older events
      // (created before this field existed) won't have them.
      lat: { type: Number },
      lng: { type: Number },
      // Optional free-text help for finding the venue (landmarks, block, gate).
      directions: { type: String, trim: true, maxlength: 300 },
    },

    // for online events
    isOnline: {
      type: Boolean,
      default: false,
    },

    onlineLink: {
      type: String,
      default: null,
      // Never ships in a query result unless a handler explicitly asks for it
      // with .select('+onlineLink'). Attendees reach the meeting only through
      // the gated join endpoint — never through an event payload.
      select: false,
    },

    startDate: {
      type: Date,
      required: [true, 'Start date is required'],
    },

    endDate: {
      type: Date,
      required: [true, 'End date is required'],
    },

    status: {
      type: String,
      enum: ['draft', 'published', 'cancelled', 'completed'],
      default: 'draft',
    },

    eventType: {
      type: String,
      enum: ['paid', 'invitation'],
      default: 'paid',
    },

    // Only populated/relevant when eventType === 'invitation'
    invitation: {
      // Running total of guest capacity the organizer has paid for so far.
      // Starts at 0 until they purchase their first package. Each top-up
      // ADDS to this number (e.g. 200 then +300 later = 500 total).
      totalCapacity: {
        type: Number,
        default: 0,
      },

      // Free buffer slots on top of totalCapacity, per our business rule
      // (currently 10, but kept as a stored field rather than a hardcoded
      // constant so it could be adjusted per event in the future if needed)
      bufferCapacity: {
        type: Number,
        default: 10,
      },

      // How many free tickets/RSVPs have actually been claimed so far.
      // Effective limit at any time = totalCapacity + bufferCapacity.
      claimedCount: {
        type: Number,
             claimedCount: {
        type: Number,
        default: 0,
      },

      // The organizer's own cap. Used exactly as typed, with no buffer added —
      // a number they chose should mean what it says.
      attendeeLimit: {
        type: Number,
        default: null,
      }, default: 0,
      },

      // Lightweight audit trail of every package purchase for this event.
      // Not used for capacity logic itself (totalCapacity is the source of
      // truth) — purely for record-keeping / future dashboard / disputes.
            packageHistory: [
        {
          guests: Number,
          pricePerGuest: Number,
          totalCostKobo: Number,
          paystackReference: String,
          purchasedAt: { type: Date, default:Date.now },
        },
      ],
    },

    checkInMode: {
      type: String,
      enum: ['single', 'multi-day'],
      default: 'single',
    },
    checkInsPerDay: {
      type: Number,
      default: 1,
      min: 1,
    },

    merchEnabled: {
      type: Boolean,
      default: false,
    },
    merchFulfillmentMode: {
      type: String,
      enum: ['pickup', 'ship', 'both'],
      default: 'pickup',
    },
    // Safwah platform fee per merch item in kobo (₦200 = 20000 kobo)
    merchPlatformFeePerItem: {
      type: Number,
      default: 20000, // in kobo
    },


    applicationRequired: {
      type: Boolean,
      default: false,
    },

    bulkTicketing: {
      type: Boolean,
      default: false,
    },

    // Every event that already exists lacks this field entirely — a default
    // applies only to new documents. The public query must therefore test
    // { $ne: true } and never { isUnlisted: false }, which would match none
    // of them and empty the events page.
    isUnlisted: {
      type: Boolean,
      default: false,
    },

    checkoutFields: [
      {
        id: { type: String, required: true },
        label: { type: String, required: true },
        type: {
          type: String,
          enum: ['text', 'textarea', 'select', 'number'],
          required: true,
        },
        required: { type: Boolean, default: false },
        options: [String],
      },
    ],

    postPurchaseUrl: {
      type: String,
      default: null,
    },

    registrationClosed: {
      type: Boolean,
      default: false,
    },

    registrationStartDate: {
      type: Date,
      default: null,
    },

    registrationEndDate: {
      type: Date,
      default: null,
    },

    applicationForm: {
      questions: [
        {
          id: { type: String, required: true },
          label: { type: String, required: true },
          type: {
            type: String,
            enum: ['text', 'textarea', 'select', 'multiselect', 'number'],
            required: true,
          },
          required: { type: Boolean, default: true },
          options: [String],
        },
      ],
    },

    // Paystack subaccount code copied from organizer at time of event creation

    // Paystack subaccount code copied from organizer at time of event creation
    // Stored here so even if organizer updates bank details later,
    // this event still pays to the correct account
    paystackSubaccountCode: {
      type: String,
      required: true,
    },

    // Safwah platform fee per ticket in kobo (150 NGN = 15000 kobo)
    platformFeePerTicket: {
      type: Number,
      default: 15000, // in kobo
    },

    // Aggregated stats — updated on each sale
    stats: {
      totalTicketsSold: { type: Number, default: 0 },
      totalRevenue: { type: Number, default: 0 }, // in kobo
      totalPlatformFees: { type: Number, default: 0 }, // in kobo
    },

    tags: [String],

    isFeatured: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
)

// Virtual: how many free invitation slots remain (only meaningful for
// eventType === 'invitation'; returns 0 for paid events automatically
// since totalCapacity/claimedCount default to 0)
eventSchema.virtual('invitation.availableSlots').get(function (this: EventDocument) {
  const limit = (this.invitation?.totalCapacity || 0) + (this.invitation?.bufferCapacity || 0)
  const claimed = this.invitation?.claimedCount || 0
  return Math.max(limit - claimed, 0)
})

// Index for fast queries
eventSchema.index({ startDate: 1, status: 1 })
eventSchema.index({ organizer: 1 })
eventSchema.index({ category: 1 })

const Event = model<IEvent, EventModel>('Event', eventSchema)

export default Event
