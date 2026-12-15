import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

/**
 * One couple's wedding website.
 *
 * A site is a template (code) + content (this document) + a slug. Nothing is
 * generated or deployed per couple — publishing copies draftContent into
 * publishedContent and purges the edge cache.
 */

export type WeddingSiteStatus = 'draft' | 'published'

export interface IWeddingSite {
  user: Types.ObjectId
  templateId: string
  // Bumped when a template change would break existing published content, so
  // a published site keeps rendering with the version it was built against.
  templateVersion: number
  // Null until the couple claims one. Becomes {slug}.safwahtickets.com.
  slug: string | null
  // Every link this site has been published under. Kept so invitations
  // already shared keep working, and reserved so no one else can claim one
  // and inherit another couple's guests.
  pastSlugs: string[]
  status: WeddingSiteStatus
  // Shape is defined by the chosen template's field schema, so it is stored
  // as-is and validated against that schema on write, not here.
  draftContent: Record<string, unknown>
  publishedContent: Record<string, unknown> | null
  // The rendered page, produced once at publish. Serving bytes rather than
  // re-rendering is what fixes an invitation at the moment it went out: a
  // later template change cannot alter a page already sitting in someone's
  // WhatsApp.
  publishedHtml: string | null
  // Increments on every publish. Says which rendering is live, and gives the
  // edge cache something to key on.
  publicationVersion: number
  publishedAt: Date | null
  // Not used yet. Present so the renderer can add a custom-domain lookup
  // later without a migration.
  customDomain: string | null
  // Optional link to a Safwah invitation event, so a couple can connect the
  // site to real RSVP capacity and guest passes later. No logic hangs off it
  // yet.
  event: Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

export type WeddingSiteDocument = HydratedDocument<IWeddingSite>
type WeddingSiteModel = Model<IWeddingSite>

const weddingSiteSchema = new Schema<IWeddingSite, WeddingSiteModel>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    templateId: {
      type: String,
      required: true,
      trim: true,
    },

    templateVersion: {
      type: Number,
      default: 1,
      min: 1,
    },

    pastSlugs: {
      type: [String],
      default: [],
    },

    slug: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },

    status: {
      type: String,
      enum: ['draft', 'published'],
      default: 'draft',
    },

    draftContent: {
      type: Schema.Types.Mixed,
      default: () => ({}),
    },

    publishedContent: {
      type: Schema.Types.Mixed,
      default: null,
    },

    publishedHtml: {
      type: String,
      default: null,
      // Excluded from every query that does not ask for it. A whole HTML page
      // per site would make listMySites enormous for no reason — only the
      // public page route needs it, and it asks with +publishedHtml.
      select: false,
    },

    publicationVersion: {
      type: Number,
      default: 0,
      min: 0,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    customDomain: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },

    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      default: null,
    },
  },
  {
    timestamps: true,
    // Mongoose drops empty objects by default, which would delete an empty
    // draftContent on every save. Keep them.
    minimize: false,
  }
)

// A couple's own list.
weddingSiteSchema.index({ user: 1, updatedAt: -1 })

// Resolving an old link. Sparse because most sites never change theirs.
weddingSiteSchema.index({ pastSlugs: 1 }, { sparse: true })

// Unique only among sites that have actually claimed a slug. A plain unique
// index would reject every draft after the first, because they all have null.
weddingSiteSchema.index(
  { slug: 1 },
  { unique: true, partialFilterExpression: { slug: { $type: 'string' } } }
)

weddingSiteSchema.index(
  { customDomain: 1 },
  { unique: true, partialFilterExpression: { customDomain: { $type: 'string' } } }
)

const WeddingSite = model<IWeddingSite, WeddingSiteModel>('WeddingSite', weddingSiteSchema)

export default WeddingSite