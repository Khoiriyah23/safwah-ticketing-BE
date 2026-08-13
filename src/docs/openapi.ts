/**
 * OpenAPI 3.0 description of the Safwah Ticketing API.
 *
 * Kept as a hand-written TypeScript module rather than JSDoc annotations
 * scattered across the controllers, for two reasons:
 *   1. it compiles into dist/ with the rest of the source, so the running
 *      container needs no extra copy step for a .yaml/.json asset, and
 *   2. the whole contract is readable in one place when a frontend dev
 *      asks "what does this endpoint actually return?".
 *
 * When you add or change a route, update this file in the same commit.
 */

// swagger-ui-express types the document as a loose JSON object, so we keep
// the same shape here instead of pulling in openapi-types just for this.
type JsonObject = Record<string, unknown>

// ---------------------------------------------------------------------------
// Reusable pieces
// ---------------------------------------------------------------------------

const bearerAuth = [{ bearerAuth: [] }]

const objectId = {
  type: 'string',
  description: 'MongoDB ObjectId',
  example: '66b0f2c8e3a1b24d8c9f1a2b',
}

// Every failure in this API comes back in the same envelope, so the error
// responses below are all built from this one schema.
const errorResponse = (description: string): JsonObject => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ApiError' },
    },
  },
})

const unauthorized = errorResponse('Missing, invalid, or expired bearer token')
const forbidden = errorResponse('Authenticated, but not allowed to perform this action')
const notFound = errorResponse('Resource not found')
const serverError = errorResponse('Unexpected server error')

const pageParam = {
  name: 'page',
  in: 'query',
  description: '1-based page number',
  schema: { type: 'integer', minimum: 1, default: 1 },
}

const limitParam = (defaultValue: number, max: number): JsonObject => ({
  name: 'limit',
  in: 'query',
  description: `Results per page (capped at ${max})`,
  schema: { type: 'integer', minimum: 1, maximum: max, default: defaultValue },
})

// The shared shape of every paginated list response — spread into the
// endpoint-specific schema alongside its own payload property.
const paginationProps: JsonObject = {
  success: { type: 'boolean', example: true },
  count: { type: 'integer', description: 'Number of items in this page', example: 12 },
  total: { type: 'integer', description: 'Total items matching the filter', example: 137 },
  page: { type: 'integer', example: 1 },
  totalPages: { type: 'integer', example: 12 },
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const schemas: JsonObject = {
  ApiError: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: false },
      message: {
        type: 'string',
        description: 'Human-readable explanation, safe to show to the end user',
        example: 'Not authorized, please log in',
      },
      stack: {
        type: 'string',
        description: 'Node stack trace — only included when NODE_ENV=development',
      },
    },
    required: ['success', 'message'],
  },

  SimpleSuccess: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      message: { type: 'string', example: 'Event deleted successfully' },
    },
    required: ['success', 'message'],
  },

  // --- Users & auth -------------------------------------------------------

  UserRole: {
    type: 'string',
    enum: ['buyer', 'organizer', 'admin'],
    description:
      '`buyer` purchases tickets, `organizer` runs events, `admin` manages the platform. ' +
      'Registration can only ever produce `buyer` or `organizer`.',
  },

  PublicUser: {
    type: 'object',
    description: 'The trimmed user object returned by the auth endpoints (never includes the password hash)',
    properties: {
      id: objectId,
      fullName: { type: 'string', example: 'Aisha Bello' },
      email: { type: 'string', format: 'email', example: 'aisha@example.com' },
      phone: { type: 'string', nullable: true, example: '+2348012345678' },
      role: { $ref: '#/components/schemas/UserRole' },
      isVerified: { type: 'boolean', example: false },
      avatar: { type: 'string', nullable: true, example: null },
    },
  },

  // The full User document, as returned by the admin listing (password stripped).
  AdminUser: {
    allOf: [
      { $ref: '#/components/schemas/PublicUser' },
      {
        type: 'object',
        properties: {
          _id: objectId,
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
    ],
  },

  AuthResponse: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      token: {
        type: 'string',
        description: 'JWT — send as `Authorization: Bearer <token>`. Expires per JWT_EXPIRES_IN (default 7 days).',
        example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      },
      user: { $ref: '#/components/schemas/PublicUser' },
    },
  },

  RegisterRequest: {
    type: 'object',
    required: ['fullName', 'email', 'password'],
    properties: {
      fullName: { type: 'string', example: 'Aisha Bello' },
      email: { type: 'string', format: 'email', example: 'aisha@example.com' },
      password: { type: 'string', format: 'password', minLength: 8, example: 'correct-horse-battery' },
      phone: { type: 'string', example: '+2348012345678' },
      role: {
        type: 'string',
        enum: ['buyer', 'organizer'],
        default: 'buyer',
        description: 'Anything other than `organizer` is coerced to `buyer` — `admin` can never be self-assigned.',
      },
    },
  },

  LoginRequest: {
    type: 'object',
    required: ['email', 'password'],
    properties: {
      email: { type: 'string', format: 'email', example: 'aisha@example.com' },
      password: { type: 'string', format: 'password', example: 'correct-horse-battery' },
    },
  },

  // --- Events -------------------------------------------------------------

  EventCategory: {
    type: 'string',
    enum: ['concert', 'conference', 'workshop', 'wedding', 'religious', 'sports', 'exhibition', 'other'],
    default: 'other',
  },

  EventStatus: {
    type: 'string',
    enum: ['draft', 'published', 'cancelled', 'completed'],
    description: 'Only `published` events are visible to the public and can be bought into.',
  },

  EventType: {
    type: 'string',
    enum: ['paid', 'invitation'],
    description:
      '`paid` — attendees buy tickets from ticket tiers. ' +
      '`invitation` — attendance is free for guests; the organizer pre-pays for guest capacity instead.',
  },

  EventVenue: {
    type: 'object',
    required: ['name', 'address', 'city', 'state'],
    properties: {
      name: { type: 'string', example: 'Eko Hotel Convention Centre' },
      address: { type: 'string', example: '1415 Adetokunbo Ademola St, Victoria Island' },
      city: { type: 'string', example: 'Lagos' },
      state: { type: 'string', example: 'Lagos' },
      country: { type: 'string', default: 'Nigeria', example: 'Nigeria' },
    },
  },

  EventStats: {
    type: 'object',
    description: 'Running totals, updated as paid orders are fulfilled',
    properties: {
      totalTicketsSold: { type: 'integer', example: 240 },
      totalRevenue: { type: 'integer', description: 'Organizer ticket revenue, in kobo', example: 12000000 },
      totalPlatformFees: { type: 'integer', description: 'Safwah fees collected, in kobo', example: 3600000 },
    },
  },

  PackageHistoryEntry: {
    type: 'object',
    properties: {
      guests: { type: 'integer', example: 200 },
      pricePerGuest: { type: 'integer', description: 'In kobo', example: 5000 },
      totalCostKobo: { type: 'integer', example: 1000000 },
      paystackReference: { type: 'string', example: 'safwah_pkg_66b0f2c8e3a1b24d8c9f1a2b_9f3c1a20' },
      purchasedAt: { type: 'string', format: 'date-time' },
    },
  },

  EventInvitation: {
    type: 'object',
    description: 'Only meaningful when `eventType` is `invitation`',
    properties: {
      totalCapacity: {
        type: 'integer',
        description: 'Guest slots the organizer has paid for so far (top-ups add to this)',
        example: 200,
      },
      bufferCapacity: {
        type: 'integer',
        description: 'Free extra slots granted on top of totalCapacity',
        example: 10,
      },
      claimedCount: { type: 'integer', description: 'RSVPs claimed so far', example: 143 },
      availableSlots: {
        type: 'integer',
        readOnly: true,
        description: 'Virtual field: max(totalCapacity + bufferCapacity - claimedCount, 0)',
        example: 67,
      },
      packageHistory: {
        type: 'array',
        description: 'Audit trail of package purchases — not used for capacity logic',
        items: { $ref: '#/components/schemas/PackageHistoryEntry' },
      },
    },
  },

  Event: {
    type: 'object',
    description:
      'An event. `paystackSubaccountCode` is stripped from every response — it is stored internally ' +
      'so payouts keep working even if the organizer later changes their bank details.',
    properties: {
      _id: objectId,
      id: { type: 'string', description: 'String alias of `_id` (Mongoose virtual)' },
      organizer: objectId,
      organizerProfile: objectId,
      title: { type: 'string', example: 'Lagos Tech Summit 2026' },
      description: { type: 'string', example: 'Two days of talks, workshops and networking.' },
      category: { $ref: '#/components/schemas/EventCategory' },
      coverImage: { type: 'string', nullable: true, example: 'https://cdn.example.com/covers/summit.jpg' },
      // Omitted entirely for online events rather than sent as null, so this
      // is an absent property — not a `nullable` one.
      venue: {
        allOf: [{ $ref: '#/components/schemas/EventVenue' }],
        description: 'Absent for online events',
      },
      isOnline: { type: 'boolean', example: false },
      onlineLink: { type: 'string', nullable: true, example: null },
      startDate: { type: 'string', format: 'date-time', example: '2026-11-14T09:00:00.000Z' },
      endDate: { type: 'string', format: 'date-time', example: '2026-11-15T18:00:00.000Z' },
      status: { $ref: '#/components/schemas/EventStatus' },
      eventType: { $ref: '#/components/schemas/EventType' },
      invitation: { $ref: '#/components/schemas/EventInvitation' },
      platformFeePerTicket: {
        type: 'integer',
        description: 'Flat Safwah fee added per ticket, in kobo (default 15000 = ₦150)',
        example: 15000,
      },
      stats: { $ref: '#/components/schemas/EventStats' },
      tags: { type: 'array', items: { type: 'string' }, example: ['tech', 'networking'] },
      isFeatured: { type: 'boolean', example: false },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  CreateEventRequest: {
    type: 'object',
    required: ['title', 'description', 'startDate', 'endDate'],
    properties: {
      title: { type: 'string', example: 'Lagos Tech Summit 2026' },
      description: { type: 'string', example: 'Two days of talks, workshops and networking.' },
      category: { $ref: '#/components/schemas/EventCategory' },
      coverImage: { type: 'string', example: 'https://cdn.example.com/covers/summit.jpg' },
      venue: {
        allOf: [{ $ref: '#/components/schemas/EventVenue' }],
        description: 'Required unless `isOnline` is true',
      },
      isOnline: { type: 'boolean', default: false },
      onlineLink: { type: 'string', description: 'Required when `isOnline` is true' },
      startDate: {
        type: 'string',
        format: 'date-time',
        description: 'Must be in the future',
        example: '2026-11-14T09:00:00.000Z',
      },
      endDate: {
        type: 'string',
        format: 'date-time',
        description: 'Must not be before `startDate`',
        example: '2026-11-15T18:00:00.000Z',
      },
      tags: { type: 'array', items: { type: 'string' }, example: ['tech', 'networking'] },
      eventType: {
        allOf: [{ $ref: '#/components/schemas/EventType' }],
        description: 'Anything other than `invitation` is coerced to `paid`',
      },
    },
  },

  UpdateEventRequest: {
    type: 'object',
    description:
      'All fields optional — omitted fields keep their current value. Rejected once the event has sold any tickets.',
    properties: {
      title: { type: 'string' },
      description: { type: 'string' },
      category: { $ref: '#/components/schemas/EventCategory' },
      coverImage: { type: 'string', nullable: true },
      venue: { $ref: '#/components/schemas/EventVenue' },
      isOnline: { type: 'boolean' },
      onlineLink: { type: 'string' },
      startDate: { type: 'string', format: 'date-time' },
      endDate: { type: 'string', format: 'date-time' },
      tags: { type: 'array', items: { type: 'string' } },
    },
  },

  // --- Ticket tiers -------------------------------------------------------

  TicketTier: {
    type: 'object',
    properties: {
      _id: objectId,
      id: { type: 'string', description: 'String alias of `_id` (Mongoose virtual)' },
      event: objectId,
      name: { type: 'string', example: 'VIP' },
      description: { type: 'string', example: 'Front-row seating and access to the lounge' },
      price: { type: 'integer', description: 'Per-ticket price in kobo. 0 means free.', example: 2500000 },
      isFree: { type: 'boolean', example: false },
      totalQuantity: { type: 'integer', example: 100 },
      soldCount: { type: 'integer', example: 42 },
      heldCount: {
        type: 'integer',
        description: 'Tickets currently reserved by in-flight checkouts (released after 10 minutes)',
        example: 3,
      },
      availableCount: {
        type: 'integer',
        readOnly: true,
        description: 'Virtual field: totalQuantity - soldCount - heldCount',
        example: 55,
      },
      isSoldOut: { type: 'boolean', readOnly: true, description: 'Virtual field: availableCount <= 0' },
      salesStartDate: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'null means sales open as soon as the event is published',
      },
      salesEndDate: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'null means sales stay open until the event starts',
      },
      maxPerOrder: { type: 'integer', default: 10, example: 10 },
      minPerOrder: { type: 'integer', default: 1, example: 1 },
      isVisible: { type: 'boolean', example: true },
      isActive: { type: 'boolean', example: true },
      perks: { type: 'array', items: { type: 'string' }, example: ['Lounge access', 'Gift bag'] },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  CreateTicketTierRequest: {
    type: 'object',
    required: ['name', 'price', 'totalQuantity'],
    properties: {
      name: { type: 'string', example: 'VIP' },
      description: { type: 'string', example: 'Front-row seating and access to the lounge' },
      price: { type: 'integer', minimum: 0, description: 'In kobo. 0 creates a free tier.', example: 2500000 },
      totalQuantity: { type: 'integer', minimum: 1, example: 100 },
      salesStartDate: { type: 'string', format: 'date-time' },
      salesEndDate: { type: 'string', format: 'date-time' },
      maxPerOrder: { type: 'integer', default: 10 },
      minPerOrder: { type: 'integer', default: 1 },
      perks: { type: 'array', items: { type: 'string' }, example: ['Lounge access', 'Gift bag'] },
    },
  },

  // --- Organizer ----------------------------------------------------------

  OrganizerPaystackDetails: {
    type: 'object',
    properties: {
      subaccountCode: { type: 'string', nullable: true, example: 'ACCT_8f4s1eq7ml6rlzj' },
      businessName: { type: 'string', nullable: true, example: 'Safwah Events Ltd' },
      bankName: { type: 'string', nullable: true, example: 'Guaranty Trust Bank' },
      bankCode: { type: 'string', nullable: true, example: '058' },
      accountNumber: { type: 'string', nullable: true, example: '0123456789' },
      accountName: {
        type: 'string',
        nullable: true,
        description: 'Name Paystack resolved for the account — not user-supplied',
        example: 'SAFWAH EVENTS LTD',
      },
      isVerified: {
        type: 'boolean',
        description: 'True once the Paystack subaccount was created. Events cannot be created until this is true.',
        example: true,
      },
    },
  },

  OrganizerProfile: {
    type: 'object',
    properties: {
      _id: objectId,
      user: objectId,
      organizationName: { type: 'string', example: 'Safwah Events Ltd' },
      description: { type: 'string', example: 'We run tech conferences across West Africa.' },
      website: { type: 'string', example: 'https://safwahevents.com' },
      logo: { type: 'string', nullable: true, example: null },
      paystack: { $ref: '#/components/schemas/OrganizerPaystackDetails' },
      totalEventsCreated: { type: 'integer', example: 7 },
      totalTicketsSold: { type: 'integer', example: 1420 },
      isApproved: { type: 'boolean', example: true },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  CreateOrganizerProfileRequest: {
    type: 'object',
    required: ['organizationName', 'bankCode', 'accountNumber'],
    properties: {
      organizationName: { type: 'string', example: 'Safwah Events Ltd' },
      description: { type: 'string', example: 'We run tech conferences across West Africa.' },
      website: { type: 'string', example: 'https://safwahevents.com' },
      bankCode: {
        type: 'string',
        description: 'Paystack bank code — take it from `GET /api/organizers/banks`',
        example: '058',
      },
      bankName: { type: 'string', description: 'Display name, stored as-is', example: 'Guaranty Trust Bank' },
      accountNumber: { type: 'string', example: '0123456789' },
    },
  },

  Bank: {
    type: 'object',
    description: 'Passthrough of a Paystack bank record — extra Paystack fields are included as-is',
    properties: {
      name: { type: 'string', example: 'Guaranty Trust Bank' },
      code: { type: 'string', example: '058' },
    },
    additionalProperties: true,
  },

  // --- Orders & payments --------------------------------------------------

  BuyerSnapshot: {
    type: 'object',
    description: 'Buyer details frozen at purchase time, so tickets stay readable if the account is deleted',
    properties: {
      fullName: { type: 'string', example: 'Aisha Bello' },
      email: { type: 'string', format: 'email', example: 'aisha@example.com' },
      phone: { type: 'string', example: '+2348012345678' },
    },
  },

  OrderItem: {
    type: 'object',
    properties: {
      tier: objectId,
      tierName: { type: 'string', description: 'Snapshot of the tier name at purchase time', example: 'VIP' },
      quantity: { type: 'integer', example: 2 },
      unitPrice: {
        type: 'integer',
        description: 'Per-ticket price in kobo, read from the database — never from the request body',
        example: 2500000,
      },
      subtotal: { type: 'integer', description: 'unitPrice × quantity, in kobo', example: 5000000 },
    },
  },

  OrderStatus: {
    type: 'string',
    enum: ['pending', 'paid', 'cancelled', 'refunded', 'failed'],
  },

  Order: {
    type: 'object',
    properties: {
      _id: objectId,
      buyer: objectId,
      event: objectId,
      items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
      subtotal: {
        type: 'integer',
        description: 'Ticket revenue in kobo — what the organizer receives, untouched by fees',
        example: 5000000,
      },
      platformFee: { type: 'integer', description: 'Safwah fee in kobo', example: 30000 },
      paystackFee: {
        type: 'integer',
        description: "Paystack's processing fee in kobo, grossed up onto the buyer",
        example: 214000,
      },
      totalAmount: {
        type: 'integer',
        description: 'subtotal + platformFee + paystackFee — what the buyer is charged, in kobo',
        example: 5244000,
      },
      status: { $ref: '#/components/schemas/OrderStatus' },
      paystackReference: {
        type: 'string',
        description: 'Set once payment is initialised. Format: `safwah_<orderId>_<hex>`',
        example: 'safwah_66b0f2c8e3a1b24d8c9f1a2b_9f3c1a20',
      },
      paystackTransactionId: { type: 'string', nullable: true },
      paidAt: { type: 'string', format: 'date-time', nullable: true },
      cancelledAt: { type: 'string', format: 'date-time', nullable: true },
      expiresAt: {
        type: 'string',
        format: 'date-time',
        description: 'Held tickets are released at this time (10 minutes after checkout)',
      },
      buyerSnapshot: { $ref: '#/components/schemas/BuyerSnapshot' },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  CheckoutRequest: {
    type: 'object',
    required: ['eventId', 'items'],
    properties: {
      eventId: objectId,
      items: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['tierId', 'quantity'],
          properties: {
            tierId: objectId,
            quantity: { type: 'integer', minimum: 1, example: 2 },
          },
        },
      },
    },
    example: {
      eventId: '66b0f2c8e3a1b24d8c9f1a2b',
      items: [{ tierId: '66b0f3d1e3a1b24d8c9f1a3c', quantity: 2 }],
    },
  },

  PaymentInitResponse: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      message: { type: 'string' },
      authorizationUrl: {
        type: 'string',
        description: 'Redirect the buyer here to complete payment on Paystack',
        example: 'https://checkout.paystack.com/0peioxfhpn',
      },
      reference: { type: 'string', example: 'safwah_66b0f2c8e3a1b24d8c9f1a2b_9f3c1a20' },
      accessCode: { type: 'string', example: '0peioxfhpn' },
    },
  },

  // --- Tickets ------------------------------------------------------------

  TicketStatus: {
    type: 'string',
    enum: ['active', 'used', 'cancelled', 'refunded'],
  },

  TicketEventSnapshot: {
    type: 'object',
    description: 'Event details frozen at issue time, so the ticket stays accurate if the event is edited',
    properties: {
      title: { type: 'string', example: 'Lagos Tech Summit 2026' },
      startDate: { type: 'string', format: 'date-time' },
      endDate: { type: 'string', format: 'date-time' },
      venueName: { type: 'string', example: 'Eko Hotel Convention Centre' },
      venueAddress: { type: 'string' },
      city: { type: 'string', example: 'Lagos' },
      coverImage: { type: 'string', nullable: true },
    },
  },

  TicketTierSnapshot: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '"Guest" for invitation-event tickets', example: 'VIP' },
      price: { type: 'integer', description: 'In kobo', example: 2500000 },
      perks: { type: 'array', items: { type: 'string' } },
    },
  },

  Ticket: {
    type: 'object',
    properties: {
      _id: objectId,
      order: { ...objectId, nullable: true, description: 'null for invitation-event tickets' },
      event: objectId,
      tier: { ...objectId, nullable: true, description: 'null for invitation-event tickets' },
      buyer: objectId,
      ticketType: { type: 'string', enum: ['paid', 'invitation'] },
      ticketCode: {
        type: 'string',
        format: 'uuid',
        description: 'The value encoded in the QR code — this is what gets scanned at the gate',
        example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
      },
      eventSnapshot: { $ref: '#/components/schemas/TicketEventSnapshot' },
      tierSnapshot: { $ref: '#/components/schemas/TicketTierSnapshot' },
      buyerSnapshot: { $ref: '#/components/schemas/BuyerSnapshot' },
      qrCodeUrl: {
        type: 'string',
        nullable: true,
        description: 'Base64 data URL of the QR image. Omitted from list responses because it is large.',
        example: 'data:image/png;base64,iVBORw0KGgoAAAANS...',
      },
      status: { $ref: '#/components/schemas/TicketStatus' },
      isCheckedIn: { type: 'boolean', example: false },
      checkedInAt: { type: 'string', format: 'date-time', nullable: true },
      checkedInBy: { ...objectId, nullable: true, description: 'The organizer/admin who scanned it' },
      emailSentAt: { type: 'string', format: 'date-time', nullable: true },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  Attendee: {
    type: 'object',
    description: 'Reduced ticket projection used by the organizer guest list',
    properties: {
      _id: objectId,
      ticketCode: { type: 'string', format: 'uuid' },
      buyerSnapshot: { $ref: '#/components/schemas/BuyerSnapshot' },
      tierSnapshot: { $ref: '#/components/schemas/TicketTierSnapshot' },
      status: { $ref: '#/components/schemas/TicketStatus' },
      isCheckedIn: { type: 'boolean' },
      checkedInAt: { type: 'string', format: 'date-time', nullable: true },
      createdAt: { type: 'string', format: 'date-time' },
    },
  },

  CheckInRequest: {
    type: 'object',
    required: ['ticketCode', 'eventId'],
    properties: {
      ticketCode: {
        type: 'string',
        format: 'uuid',
        description: 'Value decoded from the scanned QR code',
        example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
      },
      eventId: objectId,
    },
  },

  CheckInSuccess: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      valid: { type: 'boolean', example: true },
      message: { type: 'string', example: 'Valid ticket — Welcome!' },
      ticket: {
        type: 'object',
        properties: {
          ticketCode: { type: 'string', format: 'uuid' },
          buyer: { $ref: '#/components/schemas/BuyerSnapshot' },
          tier: { type: 'string', example: 'VIP' },
          event: { type: 'string', example: 'Lagos Tech Summit 2026' },
          checkedInAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },

  CheckInRejection: {
    type: 'object',
    description: 'Any check-in that should be refused at the gate. Always carries `valid: false`.',
    properties: {
      success: { type: 'boolean', example: false },
      valid: { type: 'boolean', example: false },
      alreadyUsed: { type: 'boolean', description: 'Present only on the 409 duplicate-scan response' },
      message: { type: 'string', example: 'Ticket already used' },
      checkedInAt: { type: 'string', format: 'date-time', description: 'When it was first scanned' },
      buyer: { $ref: '#/components/schemas/BuyerSnapshot' },
      tier: { type: 'string', example: 'VIP' },
    },
  },

  // --- Invitation events --------------------------------------------------

  InvitationPackage: {
    type: 'object',
    properties: {
      guests: { type: 'integer', example: 200 },
      pricePerGuest: { type: 'integer', description: 'In kobo (5000 = ₦50)', example: 5000 },
      totalCostKobo: { type: 'integer', example: 1000000 },
      effectiveCapacity: {
        type: 'integer',
        description: 'guests + the free buffer',
        example: 210,
      },
    },
  },

  // --- Admin --------------------------------------------------------------

  PlatformStats: {
    type: 'object',
    properties: {
      totalUsers: { type: 'integer', example: 5231 },
      totalEvents: { type: 'integer', example: 184 },
      totalOrganizers: { type: 'integer', example: 62 },
      totalTickets: { type: 'integer', example: 20144 },
      totalOrders: { type: 'integer', description: 'Paid orders only', example: 8102 },
      totalPlatformRevenue: { type: 'integer', description: 'Sum of platform fees on paid orders, in kobo', example: 121530000 },
    },
  },
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const paths: JsonObject = {
  // --- Health -------------------------------------------------------------

  '/api/health': {
    get: {
      tags: ['Health'],
      operationId: 'healthCheck',
      summary: 'Liveness check',
      description: 'Used by the container healthcheck. Does not touch the database.',
      security: [],
      responses: {
        200: {
          description: 'API is up',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Safwah Ticketing API is running' },
                },
              },
            },
          },
        },
      },
    },
  },

  // --- Auth ---------------------------------------------------------------

  '/api/auth/register': {
    post: {
      tags: ['Auth'],
      operationId: 'register',
      summary: 'Create an account',
      description:
        'Registers a buyer or organizer and returns a JWT immediately — no email confirmation step is required to start using the API.',
      security: [],
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } } },
      },
      responses: {
        201: {
          description: 'Account created',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } },
        },
        400: errorResponse('Missing required fields, or the email is already registered'),
        500: serverError,
      },
    },
  },

  '/api/auth/login': {
    post: {
      tags: ['Auth'],
      operationId: 'login',
      summary: 'Log in',
      security: [],
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
      },
      responses: {
        200: {
          description: 'Authenticated',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } },
        },
        400: errorResponse('Email or password missing'),
        401: errorResponse('Invalid email or password'),
        500: serverError,
      },
    },
  },

  '/api/auth/me': {
    get: {
      tags: ['Auth'],
      operationId: 'getMe',
      summary: 'Get the current user',
      security: bearerAuth,
      responses: {
        200: {
          description: 'The authenticated user',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  user: { $ref: '#/components/schemas/PublicUser' },
                },
              },
            },
          },
        },
        401: unauthorized,
        500: serverError,
      },
    },
  },

  // --- Events -------------------------------------------------------------

  '/api/events': {
    get: {
      tags: ['Events'],
      operationId: 'listEvents',
      summary: 'Browse published events',
      description:
        'Public listing. Only returns events with `status: published` whose `endDate` is still in the future, sorted by soonest start date.',
      security: [],
      parameters: [
        {
          name: 'category',
          in: 'query',
          schema: { $ref: '#/components/schemas/EventCategory' },
        },
        {
          name: 'search',
          in: 'query',
          description: 'Case-insensitive partial match on the event title',
          schema: { type: 'string' },
          example: 'summit',
        },
        {
          name: 'city',
          in: 'query',
          description: 'Case-insensitive partial match on the venue city',
          schema: { type: 'string' },
          example: 'Lagos',
        },
        {
          name: 'startDate',
          in: 'query',
          description: 'Only events starting on or after this date',
          schema: { type: 'string', format: 'date-time' },
        },
        {
          name: 'endDate',
          in: 'query',
          description: 'Only events starting on or before this date',
          schema: { type: 'string', format: 'date-time' },
        },
        { name: 'eventType', in: 'query', schema: { $ref: '#/components/schemas/EventType' } },
        pageParam,
        limitParam(12, 50),
      ],
      responses: {
        200: {
          description: 'A page of events',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...paginationProps,
                  events: { type: 'array', items: { $ref: '#/components/schemas/Event' } },
                },
              },
            },
          },
        },
        500: serverError,
      },
    },

    post: {
      tags: ['Events'],
      operationId: 'createEvent',
      summary: 'Create an event (draft)',
      description:
        'Requires the `organizer` or `admin` role **and** a verified Paystack subaccount ' +
        '(`POST /api/organizers/profile` first). The event is created as a draft — publish it separately ' +
        'once it has at least one ticket tier (paid events) or a purchased guest package (invitation events).',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateEventRequest' } } },
      },
      responses: {
        201: {
          description: 'Draft event created',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string' },
                  event: { $ref: '#/components/schemas/Event' },
                },
              },
            },
          },
        },
        400: errorResponse('Missing fields, invalid dates, a start date in the past, or a missing venue/online link'),
        401: unauthorized,
        403: errorResponse('Not an organizer, no organizer profile, or the payout account is unverified'),
        500: serverError,
      },
    },
  },

  '/api/events/{eventId}': {
    parameters: [
      { name: 'eventId', in: 'path', required: true, schema: objectId },
    ],

    get: {
      tags: ['Events'],
      operationId: 'getEventById',
      summary: 'Get one event with its ticket tiers',
      description:
        'Public, but auth-aware: send a bearer token and the owning organizer additionally sees draft/cancelled ' +
        'events and hidden or inactive tiers. Anyone else gets a 404 for a non-published event.',
      security: [{}, { bearerAuth: [] }],
      responses: {
        200: {
          description: 'The event and its visible tiers',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  event: { $ref: '#/components/schemas/Event' },
                  tiers: {
                    type: 'array',
                    description: 'Sorted by price, ascending',
                    items: { $ref: '#/components/schemas/TicketTier' },
                  },
                },
              },
            },
          },
        },
        404: notFound,
        500: serverError,
      },
    },

    patch: {
      tags: ['Events'],
      operationId: 'updateEvent',
      summary: 'Edit an event',
      description:
        'Organizer-only, and only while the event has sold **zero** tickets — after that the details are already ' +
        'snapshotted onto real buyers\' tickets and cannot be changed.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateEventRequest' } } },
      },
      responses: {
        200: {
          description: 'Event updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Event updated successfully' },
                  event: { $ref: '#/components/schemas/Event' },
                },
              },
            },
          },
        },
        400: errorResponse('Tickets already sold, invalid dates, or a missing venue/online link'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },

    delete: {
      tags: ['Events'],
      operationId: 'deleteEvent',
      summary: 'Delete an event',
      description:
        'Permanently removes the event and its ticket tiers. Refused once any ticket has been sold — ' +
        'unpublish the event instead.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Event deleted',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SimpleSuccess' } } },
        },
        400: errorResponse('Tickets have already been sold for this event'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/events/{eventId}/tiers': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    post: {
      tags: ['Events'],
      operationId: 'createTicketTier',
      summary: 'Add a ticket tier',
      description: 'Organizer-only. Paid events need at least one tier before they can be published.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateTicketTierRequest' } } },
      },
      responses: {
        201: {
          description: 'Tier created',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Ticket tier added successfully' },
                  tier: { $ref: '#/components/schemas/TicketTier' },
                },
              },
            },
          },
        },
        400: errorResponse('Missing fields, negative price, invalid sales window, or a cancelled/completed event'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/events/{eventId}/publish': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    patch: {
      tags: ['Events'],
      operationId: 'publishEvent',
      summary: 'Publish a draft event',
      description:
        'Makes the event publicly visible and open for sales. Paid events need at least one ticket tier; ' +
        'invitation events need a purchased guest package.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Event published',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string' },
                  event: { $ref: '#/components/schemas/Event' },
                },
              },
            },
          },
        },
        400: errorResponse('Already published, cancelled/completed, no tiers or guest capacity, or the start date has passed'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/events/{eventId}/unpublish': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    patch: {
      tags: ['Events'],
      operationId: 'unpublishEvent',
      summary: 'Unpublish an event',
      description: 'Returns a published event to draft, hiding it from the public listing. Existing tickets stay valid.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Event unpublished',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Event unpublished and hidden from public' },
                  event: { $ref: '#/components/schemas/Event' },
                },
              },
            },
          },
        },
        400: errorResponse('Event is already a draft'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  // --- Organizers ---------------------------------------------------------

  '/api/organizers/banks': {
    get: {
      tags: ['Organizers'],
      operationId: 'getBanks',
      summary: 'List supported Nigerian banks',
      description: 'Proxies Paystack\'s bank list — use it to populate the bank dropdown during onboarding.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Bank list',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  banks: { type: 'array', items: { $ref: '#/components/schemas/Bank' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        500: serverError,
      },
    },
  },

  '/api/organizers/resolve-account': {
    post: {
      tags: ['Organizers'],
      operationId: 'resolveAccount',
      summary: 'Verify a bank account number',
      description:
        'Confirms the account number belongs to the chosen bank and returns the registered account name. ' +
        'Call this before creating the organizer profile so the user can confirm the name is theirs.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['accountNumber', 'bankCode'],
              properties: {
                accountNumber: { type: 'string', example: '0123456789' },
                bankCode: { type: 'string', example: '058' },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Account resolved',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  accountName: { type: 'string', example: 'SAFWAH EVENTS LTD' },
                },
              },
            },
          },
        },
        400: errorResponse('Missing fields, or the account/bank combination could not be verified'),
        401: unauthorized,
        500: serverError,
      },
    },
  },

  '/api/organizers/profile': {
    post: {
      tags: ['Organizers'],
      operationId: 'createProfile',
      summary: 'Create the organizer profile',
      description:
        'Verifies the bank account, creates a Paystack subaccount for payouts, saves the profile, and promotes ' +
        'the user to the `organizer` role. One profile per user — a second call is rejected. ' +
        'This must succeed before any event can be created.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/CreateOrganizerProfileRequest' } },
        },
      },
      responses: {
        201: {
          description: 'Profile created',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Organizer profile created successfully' },
                  profile: { $ref: '#/components/schemas/OrganizerProfile' },
                },
              },
            },
          },
        },
        400: errorResponse('Missing fields, a profile already exists, or the bank account could not be verified'),
        401: unauthorized,
        500: serverError,
      },
    },
  },

  '/api/organizers/me': {
    get: {
      tags: ['Organizers'],
      operationId: 'getMyProfile',
      summary: 'Get my organizer profile',
      security: bearerAuth,
      responses: {
        200: {
          description: 'The profile',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  profile: { $ref: '#/components/schemas/OrganizerProfile' },
                },
              },
            },
          },
        },
        401: unauthorized,
        404: errorResponse('This account has no organizer profile yet'),
        500: serverError,
      },
    },
  },

  '/api/organizers/events': {
    get: {
      tags: ['Organizers'],
      operationId: 'getMyEvents',
      summary: 'List my events',
      description: 'Every event owned by the caller, including drafts. Newest first.',
      security: bearerAuth,
      parameters: [
        { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/EventStatus' } },
        { name: 'eventType', in: 'query', schema: { $ref: '#/components/schemas/EventType' } },
        pageParam,
        limitParam(20, 50),
      ],
      responses: {
        200: {
          description: 'A page of the organizer\'s events',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...paginationProps,
                  events: { type: 'array', items: { $ref: '#/components/schemas/Event' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        500: serverError,
      },
    },
  },

  '/api/organizers/events/{eventId}/analytics': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    get: {
      tags: ['Organizers'],
      operationId: 'getEventAnalytics',
      summary: 'Sales and attendance breakdown for one event',
      description:
        'Counts are derived live from the ticket collection rather than only the cached `Event.stats`, ' +
        'so the numbers stay correct even if a webhook partially failed. Both are returned for cross-checking.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Analytics',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  event: {
                    type: 'object',
                    properties: {
                      id: objectId,
                      title: { type: 'string' },
                      eventType: { $ref: '#/components/schemas/EventType' },
                      status: { $ref: '#/components/schemas/EventStatus' },
                      startDate: { type: 'string', format: 'date-time' },
                    },
                  },
                  summary: {
                    type: 'object',
                    properties: {
                      totalIssued: { type: 'integer', example: 240 },
                      checkedInCount: { type: 'integer', example: 188 },
                      activeCount: { type: 'integer', example: 50 },
                      cancelledCount: { type: 'integer', example: 2 },
                      checkInRate: { type: 'integer', description: 'Percentage, rounded', example: 78 },
                    },
                  },
                  revenueStats: { $ref: '#/components/schemas/EventStats' },
                  invitationStats: {
                    allOf: [{ $ref: '#/components/schemas/EventInvitation' }],
                    description: 'Present only for invitation events',
                  },
                  byTier: {
                    type: 'object',
                    description: 'Keyed by tier name',
                    additionalProperties: {
                      type: 'object',
                      properties: {
                        issued: { type: 'integer', example: 100 },
                        checkedIn: { type: 'integer', example: 82 },
                        revenueKobo: { type: 'integer', example: 250000000 },
                      },
                    },
                    example: { VIP: { issued: 100, checkedIn: 82, revenueKobo: 250000000 } },
                  },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/organizers/events/{eventId}/attendees': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    get: {
      tags: ['Organizers'],
      operationId: 'getEventAttendees',
      summary: 'Guest list for one event',
      description: 'Every ticket issued for the event, with its check-in state. Used for the guest list view and exports.',
      security: bearerAuth,
      parameters: [
        {
          name: 'checkedIn',
          in: 'query',
          description: 'Filter by check-in state. Omit for everyone.',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        pageParam,
        limitParam(50, 100),
      ],
      responses: {
        200: {
          description: 'A page of attendees',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...paginationProps,
                  attendees: { type: 'array', items: { $ref: '#/components/schemas/Attendee' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  // --- Orders & payments --------------------------------------------------

  '/api/orders/checkout': {
    post: {
      tags: ['Orders & Payments'],
      operationId: 'checkout',
      summary: 'Step 1 — hold tickets and create a pending order',
      description:
        'Atomically reserves the requested quantity from each tier and creates a `pending` order. ' +
        'No money moves yet.\n\n' +
        'The hold is released automatically after **10 minutes** (`order.expiresAt`), so call ' +
        '`POST /api/orders/{orderId}/pay` promptly.\n\n' +
        'All pricing is recalculated server-side from the stored tier prices and the event\'s platform fee — ' +
        'nothing about the amount can be influenced by the request body.\n\n' +
        'Rate limited to 10 requests per minute per IP.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckoutRequest' } } },
      },
      responses: {
        201: {
          description: 'Tickets held, order created',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Tickets held successfully. Complete payment within 10 minutes.' },
                  order: { $ref: '#/components/schemas/Order' },
                },
              },
            },
          },
        },
        400: errorResponse('Malformed items, the event has ended, sales are closed, or a per-order limit was breached'),
        401: unauthorized,
        404: errorResponse('Event or ticket tier not found, or the event is not on sale'),
        409: errorResponse('Not enough tickets left in one of the requested tiers'),
        429: errorResponse('Too many purchase attempts — slow down'),
        500: serverError,
      },
    },
  },

  '/api/orders/{orderId}/pay': {
    parameters: [{ name: 'orderId', in: 'path', required: true, schema: objectId }],
    post: {
      tags: ['Orders & Payments'],
      operationId: 'initiatePayment',
      summary: 'Step 2 — initialise the Paystack transaction',
      description:
        'Returns the `authorizationUrl` to redirect the buyer to. Tickets are only issued after Paystack ' +
        'calls the webhook — not when this returns.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Payment initialised',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PaymentInitResponse' } } },
        },
        400: errorResponse('The order is not pending, or Paystack rejected the initialisation'),
        401: unauthorized,
        403: errorResponse('This order belongs to another buyer'),
        404: errorResponse('Order not found, or its event no longer exists'),
        410: errorResponse('The 10-minute hold has expired — start checkout again'),
        500: serverError,
      },
    },
  },

  '/api/orders/webhook': {
    post: {
      tags: ['Orders & Payments'],
      operationId: 'handleWebhook',
      summary: 'Paystack webhook (server-to-server)',
      description:
        '**Not for client use.** Paystack calls this after every transaction event.\n\n' +
        'The request body is read as a raw buffer and its HMAC-SHA512 signature is verified against ' +
        '`x-paystack-signature` before anything is processed.\n\n' +
        'On `charge.success` the handler branches on the reference prefix:\n' +
        '- `safwah_pkg_…` → credits invitation guest capacity to the event\n' +
        '- anything else → marks the order paid, converts held tickets into issued tickets, generates QR codes, and emails them\n\n' +
        'Processing is idempotent, so Paystack\'s retries are safe. Apart from a signature mismatch, the ' +
        'endpoint always answers `200` (even on internal errors) so Paystack stops retrying; the outcome is ' +
        'described in the response body and logged server-side.',
      security: [],
      parameters: [
        {
          name: 'x-paystack-signature',
          in: 'header',
          required: true,
          description: 'HMAC-SHA512 of the raw request body, keyed with the Paystack secret key',
          schema: { type: 'string' },
        },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                event: { type: 'string', example: 'charge.success' },
                data: {
                  type: 'object',
                  properties: {
                    reference: { type: 'string', example: 'safwah_66b0f2c8e3a1b24d8c9f1a2b_9f3c1a20' },
                    status: { type: 'string', example: 'success' },
                    amount: { type: 'integer', description: 'In kobo', example: 5244000 },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Acknowledged. `success` and `message` describe what was actually done.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SimpleSuccess' } } },
        },
        401: errorResponse('Signature mismatch — the request was not signed by Paystack'),
      },
    },
  },

  // --- Tickets ------------------------------------------------------------

  '/api/tickets/my-tickets': {
    get: {
      tags: ['Tickets'],
      operationId: 'getMyTickets',
      summary: 'List my tickets',
      description:
        'Every ticket belonging to the caller, newest first. `qrCodeUrl` is omitted here because the base64 ' +
        'image is large — fetch a single ticket to get it.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'The caller\'s tickets',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  count: { type: 'integer', example: 3 },
                  tickets: { type: 'array', items: { $ref: '#/components/schemas/Ticket' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        500: serverError,
      },
    },
  },

  '/api/tickets/check-in': {
    post: {
      tags: ['Tickets'],
      operationId: 'checkIn',
      summary: 'Check in a ticket at the gate',
      description:
        'Called by the organizer\'s scanner after decoding a QR code. Only the event\'s organizer or an admin ' +
        'may check tickets in.\n\n' +
        'The update is atomic, so two gates scanning the same code at the same instant can never both ' +
        'succeed — the loser gets `409`.\n\n' +
        'Every rejection carries `valid: false`, so the scanner UI can key off that single field.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRequest' } } },
      },
      responses: {
        200: {
          description: 'Valid ticket — admit the holder',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInSuccess' } } },
        },
        400: {
          description: 'Missing fields, ticket belongs to a different event, or it was cancelled/refunded',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRejection' } } },
        },
        401: unauthorized,
        403: {
          description: 'Caller is neither the event organizer nor an admin',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRejection' } } },
        },
        404: {
          description: 'Event not found, or the scanned code matches no ticket',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRejection' } } },
        },
        409: {
          description: 'Ticket has already been used — response includes when and by whom it was first scanned',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInRejection' } } },
        },
        500: serverError,
      },
    },
  },

  '/api/tickets/{ticketCode}': {
    parameters: [
      {
        name: 'ticketCode',
        in: 'path',
        required: true,
        description: 'The UUID encoded in the ticket\'s QR code',
        schema: { type: 'string', format: 'uuid' },
      },
    ],
    get: {
      tags: ['Tickets'],
      operationId: 'getTicketByCode',
      summary: 'Get one ticket (with its QR code)',
      description: 'Readable by the ticket\'s buyer or an admin. Includes `qrCodeUrl` for display.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'The ticket',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  ticket: { $ref: '#/components/schemas/Ticket' },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  // --- Invitation events --------------------------------------------------

  '/api/invitations/packages': {
    get: {
      tags: ['Invitation Events'],
      operationId: 'listPackages',
      summary: 'List guest packages',
      description:
        'The fixed, platform-wide guest packages an organizer can buy for an invitation event. ' +
        'Every package also grants a free buffer of extra slots on top of its size.',
      security: [],
      responses: {
        200: {
          description: 'Available packages',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  bufferCapacity: { type: 'integer', description: 'Free extra slots per purchase', example: 10 },
                  packages: { type: 'array', items: { $ref: '#/components/schemas/InvitationPackage' } },
                },
              },
            },
          },
        },
        500: serverError,
      },
    },
  },

  '/api/invitations/{eventId}/purchase-package': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    post: {
      tags: ['Invitation Events'],
      operationId: 'purchasePackage',
      summary: 'Buy or top up guest capacity',
      description:
        'Organizer-only. Initialises a Paystack payment that goes entirely to Safwah — no subaccount split, ' +
        'because this is the organizer paying the platform rather than a ticket sale.\n\n' +
        'Capacity is credited by the webhook once payment succeeds, not when this returns. Top-ups add to the ' +
        'existing `invitation.totalCapacity`.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['guests'],
              properties: {
                guests: {
                  type: 'integer',
                  description: 'Must exactly match one of the packages from `GET /api/invitations/packages`',
                  enum: [150, 200, 250, 300, 400, 500],
                  example: 200,
                },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Payment initialised',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string' },
                  authorizationUrl: { type: 'string', example: 'https://checkout.paystack.com/0peioxfhpn' },
                  reference: { type: 'string', example: 'safwah_pkg_66b0f2c8e3a1b24d8c9f1a2b_9f3c1a20' },
                  package: {
                    type: 'object',
                    properties: {
                      guests: { type: 'integer', example: 200 },
                      pricePerGuest: { type: 'integer', example: 5000 },
                      totalCostKobo: { type: 'integer', example: 1000000 },
                    },
                  },
                },
              },
            },
          },
        },
        400: errorResponse('Not an invitation event, an unrecognised package size, or Paystack rejected the request'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/invitations/{eventId}/claim': {
    parameters: [{ name: 'eventId', in: 'path', required: true, schema: objectId }],
    post: {
      tags: ['Invitation Events'],
      operationId: 'claimInvitation',
      summary: 'Claim a free invitation (RSVP)',
      description:
        'Issues a free ticket for a published invitation event and emails the QR code. The capacity check and ' +
        'increment happen in one atomic operation, so simultaneous RSVPs can never exceed ' +
        '`totalCapacity + bufferCapacity`. One claim per person per event.',
      security: bearerAuth,
      responses: {
        201: {
          description: 'Invitation claimed',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string' },
                  ticket: { $ref: '#/components/schemas/Ticket' },
                },
              },
            },
          },
        },
        400: {
          description: 'Not an invitation event, the event has ended, or the caller already claimed one',
          content: {
            'application/json': {
              schema: {
                allOf: [
                  { $ref: '#/components/schemas/ApiError' },
                  {
                    type: 'object',
                    properties: {
                      ticketCode: {
                        type: 'string',
                        format: 'uuid',
                        description: 'Returned on the duplicate-claim case, pointing at the existing ticket',
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        401: unauthorized,
        404: errorResponse('Event not found or not open for RSVPs'),
        409: errorResponse('The event has reached full capacity'),
        500: serverError,
      },
    },
  },

  // --- Admin --------------------------------------------------------------

  '/api/admin/stats': {
    get: {
      tags: ['Admin'],
      operationId: 'getStats',
      summary: 'Platform overview',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Aggregate platform stats',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  stats: { $ref: '#/components/schemas/PlatformStats' },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        500: serverError,
      },
    },
  },

  '/api/admin/users': {
    get: {
      tags: ['Admin'],
      operationId: 'getUsers',
      summary: 'List users',
      security: bearerAuth,
      parameters: [
        { name: 'role', in: 'query', schema: { $ref: '#/components/schemas/UserRole' } },
        {
          name: 'search',
          in: 'query',
          description: 'Case-insensitive match on full name or email',
          schema: { type: 'string' },
        },
        pageParam,
        { ...limitParam(20, 20), description: 'Results per page' },
      ],
      responses: {
        200: {
          description: 'A page of users',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  total: { type: 'integer', example: 5231 },
                  page: { type: 'integer', example: 1 },
                  totalPages: { type: 'integer', example: 262 },
                  users: { type: 'array', items: { $ref: '#/components/schemas/AdminUser' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        500: serverError,
      },
    },
  },

  '/api/admin/users/{id}/role': {
    parameters: [{ name: 'id', in: 'path', required: true, schema: objectId }],
    patch: {
      tags: ['Admin'],
      operationId: 'updateUserRole',
      summary: 'Change a user\'s role',
      description: 'Admins cannot change their own role.',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['role'],
              properties: { role: { $ref: '#/components/schemas/UserRole' } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Role updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'User role updated to organizer' },
                  user: { $ref: '#/components/schemas/AdminUser' },
                },
              },
            },
          },
        },
        400: errorResponse('Invalid role, or an attempt to change your own role'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/admin/users/{id}': {
    parameters: [{ name: 'id', in: 'path', required: true, schema: objectId }],
    delete: {
      tags: ['Admin'],
      operationId: 'deleteUser',
      summary: 'Delete a user',
      description:
        'Refused if the user organizes any events, so paid orders and issued tickets are never orphaned. ' +
        'An organizer profile with no events is deleted alongside the user. Admins cannot delete themselves.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'User deleted',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SimpleSuccess' } } },
        },
        400: errorResponse('Attempt to delete yourself, or the user still organizes events'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/admin/events': {
    get: {
      tags: ['Admin'],
      operationId: 'getAllEvents',
      summary: 'List all events',
      description: 'Every event across all organizers, including drafts. The `organizer` field is populated with name and email.',
      security: bearerAuth,
      parameters: [
        { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/EventStatus' } },
        { name: 'eventType', in: 'query', schema: { $ref: '#/components/schemas/EventType' } },
        {
          name: 'search',
          in: 'query',
          description: 'Case-insensitive match on the event title',
          schema: { type: 'string' },
        },
        pageParam,
        { ...limitParam(20, 20), description: 'Results per page' },
      ],
      responses: {
        200: {
          description: 'A page of events',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  total: { type: 'integer' },
                  page: { type: 'integer' },
                  totalPages: { type: 'integer' },
                  events: { type: 'array', items: { $ref: '#/components/schemas/Event' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        500: serverError,
      },
    },
  },

  '/api/admin/events/{id}/feature': {
    parameters: [{ name: 'id', in: 'path', required: true, schema: objectId }],
    patch: {
      tags: ['Admin'],
      operationId: 'toggleFeatureEvent',
      summary: 'Toggle an event\'s featured flag',
      description: 'Flips `isFeatured` — there is no request body.',
      security: bearerAuth,
      responses: {
        200: {
          description: 'Flag toggled',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Event featured' },
                  isFeatured: { type: 'boolean', example: true },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },

  '/api/admin/organizers': {
    get: {
      tags: ['Admin'],
      operationId: 'getOrganizers',
      summary: 'List organizer profiles',
      description: 'The `user` field is populated with name, email and signup date.',
      security: bearerAuth,
      parameters: [
        {
          name: 'isApproved',
          in: 'query',
          description: 'Filter by approval state',
          schema: { type: 'string', enum: ['true', 'false'] },
        },
        pageParam,
        { ...limitParam(20, 20), description: 'Results per page' },
      ],
      responses: {
        200: {
          description: 'A page of organizer profiles',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  total: { type: 'integer' },
                  page: { type: 'integer' },
                  totalPages: { type: 'integer' },
                  organizers: { type: 'array', items: { $ref: '#/components/schemas/OrganizerProfile' } },
                },
              },
            },
          },
        },
        401: unauthorized,
        403: forbidden,
        500: serverError,
      },
    },
  },

  '/api/admin/organizers/{id}/approve': {
    parameters: [
      {
        name: 'id',
        in: 'path',
        required: true,
        description: 'The organizer **profile** id, not the user id',
        schema: objectId,
      },
    ],
    patch: {
      tags: ['Admin'],
      operationId: 'updateOrganizerApproval',
      summary: 'Approve or reject an organizer',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['isApproved'],
              properties: { isApproved: { type: 'boolean', example: true } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Approval updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  message: { type: 'string', example: 'Organizer approved' },
                  profile: { $ref: '#/components/schemas/OrganizerProfile' },
                },
              },
            },
          },
        },
        400: errorResponse('`isApproved` was not a boolean'),
        401: unauthorized,
        403: forbidden,
        404: notFound,
        500: serverError,
      },
    },
  },
}

// The general limiter in app.ts is mounted on `/api`, so 429 is a possible
// outcome of every operation above — attached once here rather than repeated
// in all 36 response maps. Operations that declare their own 429 (checkout has
// a stricter limit worth spelling out) keep theirs.
//
// The Paystack webhook is deliberately excluded: it is registered in app.ts
// *before* the limiter, so Paystack's retries are never throttled.
const RATE_LIMIT_EXEMPT_PATHS = new Set(['/api/orders/webhook'])
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']

const tooManyRequests = errorResponse(
  'Rate limit exceeded — 200 requests per IP per 15 minutes across /api, ' +
    'and 10 per IP per minute on checkout'
)

for (const [path, pathItem] of Object.entries(paths)) {
  if (RATE_LIMIT_EXEMPT_PATHS.has(path)) continue

  for (const method of HTTP_METHODS) {
    const operation = (pathItem as JsonObject)[method] as JsonObject | undefined
    if (!operation) continue

    const responses = operation.responses as JsonObject
    responses[429] = responses[429] ?? tooManyRequests
  }
}

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

export const openapiSpec: JsonObject = {
  openapi: '3.0.3',

  info: {
    title: 'Safwah Ticketing API',
    version: '1.0.0',
  },

  // A single relative server, so "Try it out" always calls whichever host is
  // serving this page — localhost in development, the real domain in
  // production — with no dropdown to pick the wrong one from.
  servers: [{ url: '/', description: 'This server' }],

  tags: [
    { name: 'Health', description: 'Service liveness' },
    { name: 'Auth', description: 'Registration, login, and the current user' },
    { name: 'Events', description: 'Creating, publishing and browsing events and their ticket tiers' },
    { name: 'Organizers', description: 'Organizer onboarding, payout setup, and the organizer dashboard' },
    { name: 'Orders & Payments', description: 'Checkout, Paystack payment initialisation, and the payment webhook' },
    { name: 'Tickets', description: 'Buyer ticket access and gate check-in' },
    { name: 'Invitation Events', description: 'Guest capacity packages and free RSVP claims' },
    { name: 'Admin', description: 'Platform administration — requires the `admin` role' },
  ],

  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Paste the token returned by `/api/auth/login` — Swagger UI adds the `Bearer ` prefix for you.',
      },
    },
    schemas,
  },

  // Applied unless an operation overrides it (public endpoints declare `security: []`)
  security: bearerAuth,

  paths,
}

export default openapiSpec
