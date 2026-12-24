import type { RequestHandler } from 'express'
import { Types } from 'mongoose'
import WeddingSite, { type WeddingSiteDocument } from '../models/WeddingSite'
import type { UserDocument } from '../models/User'
import WeddingRsvp from '../models/WeddingRsvp'
import WeddingWish from '../models/WeddingWish'
import { env } from '../config/env'
import type { WeddingContent } from '../templates/content'
import { getRenderer, getTemplate, listTemplates, listVerses, resolveVerse } from '../templates/registry'
import { missingRequired, schemaToZod } from '../templates/schemaToZod'
import { defaultContent } from '../templates/types'
import { checkSlug, normalizeSlug, suggestSlugs } from '../utils/weddingSlug'
import { z } from 'zod'
import { csvCell } from './application.controller'
import { draftWeddingContent, getProvider } from '../services/aiDraft.service'
import { signUploadParams } from '../services/upload.service'
import { recordRsvp } from '../services/weddingRsvp.service'
import { purgeWeddingPage } from '../services/weddingCache.service'
import { watDateString } from '../utils/date'

const siteUrl = (slug: string): string => `https://${slug}.${env.weddingRootDomain}`

/**
 * Whoever holds this link, now or formerly. A link a published site has used
 * stays reserved: releasing it would send that couple's guests — still holding
 * the original WhatsApp message — to a stranger's wedding.
 */
const siteHolding = (slug: string) =>
  WeddingSite.findOne({ $or: [{ slug }, { pastSlugs: slug }] }).select('_id slug')

const DUPLICATE_KEY = 11000

/**
 * Flattens each verse row into the words that will be rendered.
 *
 * A row naming a library entry is replaced by that entry's text, so the
 * published site carries the words themselves rather than a key. Editing the
 * library afterwards cannot change a page that is already live.
 */
const withResolvedVerses = (content: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...content }

  if (content.faith === 'none' || !content.faith) {
    out.verses = []
    return out
  }

  const rows = Array.isArray(content.verses) ? (content.verses as Record<string, unknown>[]) : []

  out.verses = rows
    .map((row) => {
      const entry = row.pick === 'custom' ? null : resolveVerse(row.pick)
      if (entry) return { text: entry.text, translation: entry.translation, source: entry.source }
      if (!row.text) return null
      return {
        text: String(row.text),
        translation: row.translation ? String(row.translation) : null,
        source: row.source ? String(row.source) : null,
      }
    })
    .filter(Boolean)

  return out
}

/**
 * Finds a site the caller is allowed to touch.
 *
 * Returns null both when the site does not exist and when it belongs to
 * somebody else, deliberately — the API should never confirm that a site
 * exists to a person who does not own it.
 */
const findOwned = async (
  siteId: string,
  user: UserDocument
): Promise<WeddingSiteDocument | null> => {
  if (!Types.ObjectId.isValid(siteId)) return null

  const site = await WeddingSite.findById(siteId)
  if (!site) return null

  const isOwner = site.user.toString() === user._id.toString()
  if (!isOwner && user.role !== 'admin') return null

  return site
}

const notFound = { success: false, message: 'Wedding site not found' }

// @route   GET /api/weddings/templates
// @desc    Every template the builder can offer, with its field definitions
export const getTemplates: RequestHandler = async (_req, res, next) => {
  try {
    res.status(200).json({ success: true, templates: listTemplates(), verses: listVerses() })
  } catch (error) {
    next(error)
  }
}

interface CreateSiteBody {
  templateId?: string
}

// @route   POST /api/weddings/sites
// @desc    Start a new wedding site as a draft, pre-filled with the
//          template's defaults so the preview is never blank
export const createSite: RequestHandler<unknown, unknown, CreateSiteBody> = async (
  req,
  res,
  next
) => {
  try {
    const template = getTemplate(String(req.body.templateId ?? ''))
    if (!template) {
      return res.status(400).json({ success: false, message: 'Choose a template to start from' })
    }

    const site = await WeddingSite.create({
      user: req.user!._id,
      templateId: template.id,
      templateVersion: template.version,
      draftContent: defaultContent(template),
    })

    res.status(201).json({ success: true, site })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/weddings/sites
// @desc    The caller's own sites, most recently worked on first
export const listMySites: RequestHandler = async (req, res, next) => {
  try {
    const sites = await WeddingSite.find({ user: req.user!._id }).sort({ updatedAt: -1 })
    res.status(200).json({ success: true, count: sites.length, sites })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/weddings/sites/:siteId
export const getSite: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    res.status(200).json({ success: true, site })
  } catch (error) {
    next(error)
  }
}

interface UpdateDraftBody {
  draftContent?: unknown
}

// @route   PATCH /api/weddings/sites/:siteId
// @desc    Save the draft. Called constantly by autosave, so it validates
//          loosely — half-finished work has to be storable.
export const updateDraft: RequestHandler<{ siteId: string }, unknown, UpdateDraftBody> = async (
  req,
  res,
  next
) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const template = getTemplate(site.templateId)
    if (!template) {
      return res
        .status(409)
        .json({ success: false, message: 'This site uses a template that is no longer available' })
    }

    const parsed = schemaToZod(template, 'draft').safeParse(req.body.draftContent ?? {})
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'Some details could not be saved',
        issues: parsed.error.issues.map((i) => ({ field: String(i.path[0] ?? ''), message: i.message })),
      })
    }

    // Replaced rather than merged: the builder always sends the whole draft,
    // and a merge would make it impossible to clear a field.
    site.draftContent = parsed.data as Record<string, unknown>
    await site.save()

    res.status(200).json({ success: true, site })
  } catch (error) {
    next(error)
  }
}

interface SwitchTemplateBody {
  templateId?: string
}

// @route   PATCH /api/weddings/sites/:siteId/template
// @desc    Change template, keeping everything the new one also accepts.
//          Both starter templates share a field set, so in practice nothing
//          is lost — but the code does not assume that.
export const switchTemplate: RequestHandler<
  { siteId: string },
  unknown,
  SwitchTemplateBody
> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const template = getTemplate(String(req.body.templateId ?? ''))
    if (!template) {
      return res.status(400).json({ success: false, message: 'That template does not exist' })
    }

    if (template.id === site.templateId) {
      return res.status(200).json({ success: true, site })
    }

    // Validating the old content against the new template strips anything it
    // does not accept; defaults fill in whatever the new template adds.
    const carried = schemaToZod(template, 'draft').safeParse(site.draftContent)
    const kept = { ...((carried.success ? carried.data : {}) as Record<string, unknown>) }

    // A colour still at the old design's default was never chosen by the
    // couple, so the new design should arrive wearing its own.
    for (const field of getTemplate(site.templateId)?.fields ?? []) {
      if (field.type === 'color' && kept[field.key] === field.default) delete kept[field.key]
    }

    site.templateId = template.id
    site.templateVersion = template.version
    site.draftContent = {
      ...defaultContent(template),
      ...kept,
    }

    await site.save()

    res.status(200).json({ success: true, site })
  } catch (error) {
    next(error)
  }
}

interface SlugQuery {
  slug?: string
  siteId?: string
}

// @route   GET /api/weddings/slugs/check?slug=&siteId=
// @desc    Live availability while the couple types. Offers alternatives
//          when the one they wanted is gone.
export const checkSlugAvailability: RequestHandler<
  unknown,
  unknown,
  unknown,
  SlugQuery
> = async (req, res, next) => {
  try {
    const slug = normalizeSlug(String(req.query.slug ?? ''))
    const verdict = checkSlug(slug)

    if (!verdict.ok) {
      return res
        .status(200)
        .json({ success: true, available: false, reason: verdict.reason, message: verdict.message })
    }

    const existing = await siteHolding(slug)
    const isOwnSite =
      existing && req.query.siteId && existing._id.toString() === String(req.query.siteId)

    if (!existing || isOwnSite) {
      return res.status(200).json({ success: true, available: true })
    }

    // Offer something close rather than just saying no.
    const year = new Date().getFullYear()
    const candidates = [`${slug}-${year}`, `${slug}-wedding`, `${slug}1`].filter(
      (s) => checkSlug(s).ok
    )
    const taken = await WeddingSite.find({
      $or: [{ slug: { $in: candidates } }, { pastSlugs: { $in: candidates } }],
    }).select('slug pastSlugs')
    const takenSet = new Set(taken.flatMap((t) => [t.slug, ...t.pastSlugs]))

    res.status(200).json({
      success: true,
      available: false,
      reason: 'taken',
      message: 'That link is already in use',
      suggestions: candidates.filter((s) => !takenSet.has(s)),
    })
  } catch (error) {
    next(error)
  }
}

interface SetSlugBody {
  slug?: string
}

// @route   GET /api/weddings/slugs/suggest?siteId=
// @desc    Links built from the couple's own names, filtered to the ones
//          actually free. suggestSlugs owns the naming rules so the builder
//          never has to repeat them; the database decides what survives.
export const suggestSiteSlugs: RequestHandler<
  unknown,
  unknown,
  unknown,
  { siteId?: string }
> = async (req, res, next) => {
  try {
    const site = await findOwned(String(req.query.siteId ?? ''), req.user!)
    if (!site) return res.status(404).json(notFound)

    const content = site.draftContent as Record<string, unknown>
    const parsedYear =
      typeof content.date === 'string' ? new Date(content.date).getFullYear() : NaN

    const candidates = suggestSlugs(
      String(content.partner1 ?? ''),
      String(content.partner2 ?? ''),
      Number.isFinite(parsedYear) ? parsedYear : undefined
    )

    if (candidates.length === 0) {
      return res.status(200).json({ success: true, suggestions: [] })
    }

    const taken = await WeddingSite.find({
      $or: [{ slug: { $in: candidates } }, { pastSlugs: { $in: candidates } }],
    }).select('slug pastSlugs')
    const takenSet = new Set(taken.flatMap((t) => [t.slug, ...t.pastSlugs]))

    res.status(200).json({
      success: true,
      suggestions: candidates.filter((s) => !takenSet.has(s)),
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/weddings/sites/:siteId/slug
// @desc    Claim or change the link. Changing one on a published site breaks
//          every invitation already shared, so the builder warns first — the
//          API allows it and returns the previous value so it can be shown.
export const setSlug: RequestHandler<{ siteId: string }, unknown, SetSlugBody> = async (
  req,
  res,
  next
) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const slug = normalizeSlug(String(req.body.slug ?? ''))
    const verdict = checkSlug(slug)
    if (!verdict.ok) {
      return res.status(400).json({ success: false, reason: verdict.reason, message: verdict.message })
    }

    // The unique index only guards the current slug, so a link another couple
    // has retired has to be checked explicitly.
    const holder = await siteHolding(slug)
    if (holder && holder._id.toString() !== site._id.toString()) {
      return res
        .status(409)
        .json({ success: false, reason: 'taken', message: 'That link is already in use' })
    }

    const previous = site.slug
    // Remember it only if invitations could already be out there. A draft
    // that has never been published has shared nothing.
    if (previous && previous !== slug && site.publishedAt) {
      site.pastSlugs = Array.from(new Set([...site.pastSlugs, previous]))
    }
    // Reclaiming their own former link: it is current again, so it is no
    // longer past.
    site.pastSlugs = site.pastSlugs.filter((s) => s !== slug)
    site.slug = slug

    try {
      await site.save()
    } catch (err) {
      // The unique index is the real arbiter — two couples can claim the same
      // link in the same instant and only one write can win.
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === DUPLICATE_KEY) {
        return res
          .status(409)
          .json({ success: false, reason: 'taken', message: 'Someone just claimed that link' })
      }
      throw err
    }

    res.status(200).json({ success: true, site, previousSlug: previous, url: siteUrl(slug) })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/weddings/sites/:siteId/preview
// @desc    The couple's draft, rendered by the same function publishing uses.
//          Stores nothing. This is the only honest way to show a preview:
//          anything that renders separately will eventually disagree with what
//          publishes, and the couple finds out from a guest.
export const previewSite: RequestHandler<
  { siteId: string },
  unknown,
  { draftContent?: unknown }
> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const template = getTemplate(site.templateId)
    const render = getRenderer(site.templateId)
    if (!template || !render) {
      return res
        .status(409)
        .json({ success: false, message: 'This design is no longer available' })
    }

    // Draft mode: a half-finished site has to preview. Parsing rather than
    // rendering the body as it arrived also means the preview cannot show a
    // field the server would strip on save.
    const parsed = schemaToZod(template, 'draft').safeParse(
      req.body.draftContent ?? site.draftContent ?? {}
    )
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: 'Some details could not be shown' })
    }

    const content = withResolvedVerses(parsed.data as Record<string, unknown>)

    const html = render({
      content: content as WeddingContent,
      siteId: site.id,
      // No slug yet is normal here — most couples preview before claiming one.
      slug: site.slug ?? 'preview',
      // No apiBase: the RSVP form renders disabled and ships no script, so a
      // draft can never collect a real reply.
      mode: 'preview',
    })

    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.status(200).send(html)
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/weddings/sites/:siteId/publish
export const publishSite: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    if (!site.slug) {
      return res
        .status(409)
        .json({ success: false, message: 'Choose your link before publishing' })
    }

    const template = getTemplate(site.templateId)
    if (!template) {
      return res
        .status(409)
        .json({ success: false, message: 'This site uses a template that is no longer available' })
    }

    const draft = site.draftContent as Record<string, unknown>
    const parsed = schemaToZod(template, 'publish').safeParse(draft)

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'A few details are still needed',
        missing: missingRequired(template, draft),
        issues: parsed.error.issues.map((i) => ({ field: String(i.path[0] ?? ''), message: i.message })),
      })
    }

    const content = withResolvedVerses(parsed.data as Record<string, unknown>)

    const render = getRenderer(site.templateId)
    if (!render) {
      return res
        .status(409)
        .json({ success: false, message: 'This design can no longer be published' })
    }

    // Rendered before a single field is assigned, so a template that throws
    // leaves the site exactly as it was and the outer catch turns it into an
    // error response. A half-published invitation never exists.
    const html = render({
      content: content as WeddingContent,
      siteId: site.id,
      slug: site.slug,
      mode: 'live',
      apiBase: env.weddingApiBase,
    })

    site.publishedContent = content
    site.publishedHtml = html
    site.publicationVersion += 1
    site.status = 'published'
    site.publishedAt = new Date()
    site.templateVersion = template.version
    await site.save()

    // Fire and forget. The couple has published; a slow or failing purge must
    // not hold up their response or make a success look like a failure.
    void purgeWeddingPage(site.slug)

    res.status(200).json({ success: true, site, url: siteUrl(site.slug) })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/weddings/sites/:siteId/unpublish
// @desc    Takes the site offline. publishedContent is kept so republishing
//          is instant and nothing the couple wrote is lost.
export const unpublishSite: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const wasAt = site.slug
    site.status = 'draft'
    site.publishedAt = null
    await site.save()

    // Taking a page offline should take effect now. A couple who does this
    // usually has a reason, and ten minutes of it still being up is the
    // opposite of what they asked for.
    void purgeWeddingPage(wasAt)

    res.status(200).json({ success: true, site })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/weddings/sites/:siteId
export const deleteSite: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    // RSVPs and wishes live in their own collections, so they have to go
    // explicitly — removing the site document alone orphans them.
    await WeddingRsvp.deleteMany({ site: site._id })
    await WeddingWish.deleteMany({ site: site._id })

    // Captured before the document goes; the slug is needed afterwards.
    const wasPublishedAt = site.status === 'published' ? site.slug : null

    await site.deleteOne()

    // A published page is held in the edge cache and served from the
    // couple's own subdomain. Without this purge their invitation stays
    // visible to anyone with the link after they deleted it.
    if (wasPublishedAt) void purgeWeddingPage(wasPublishedAt)

    res.status(200).json({ success: true, message: 'Wedding site deleted' })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/weddings/sites/:siteId/upload-signature
// @desc    Lets the browser upload one image straight to Cloudinary. Scoped
//          to this site's own folder so a signature cannot be reused to
//          write anywhere else in the account.
export const getUploadSignature: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    res.status(200).json({ success: true, upload: signUploadParams(`safwah/weddings/${site.id}`) })
  } catch (error) {
    next(error)
  }
}

const wishSchema = z.object({
  displayName: z.string().trim().min(1, 'Please tell us what to call you').max(60),
  message: z.string().trim().min(1, 'Please write a few words').max(600),
  // Hidden in the form and never filled by a person. Bots fill everything.
  website: z.string().max(200).optional(),
})

const moderateSchema = z.object({ status: z.enum(['pending', 'approved', 'hidden']) })

// @route   POST /api/weddings/sites/:siteId/wishes
// @desc    A guest leaves a prayer or a wish. Stored pending — nothing
//          reaches the public wall until the couple has approved it.
export const submitWish: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    if (!Types.ObjectId.isValid(req.params.siteId)) {
      return res.status(404).json(notFound)
    }

    const site = await WeddingSite.findById(req.params.siteId)
    if (!site || site.status !== 'published' || !site.publishedContent) {
      return res.status(404).json(notFound)
    }

    const content = site.publishedContent as Record<string, unknown>
    if (content.wishesEnabled === false) {
      return res.status(409).json({ success: false, message: 'This couple is not collecting wishes' })
    }

    const parsed = wishSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? 'Please check your message',
      })
    }

    // Accept and discard rather than reject, so a bot learns nothing.
    if (parsed.data.website) {
      return res.status(201).json({ success: true, message: 'Thank you' })
    }

    await WeddingWish.create({
      site: site._id,
      displayName: parsed.data.displayName,
      message: parsed.data.message,
    })

    res.status(201).json({
      success: true,
      message: 'Thank you. Your words will appear once the couple has seen them.',
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/weddings/sites/:siteId/wishes
// @desc    The public wall. Approved only, newest first, and capped — a page
//          shared with hundreds of people should not grow without limit.
export const listWishes: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    if (!Types.ObjectId.isValid(req.params.siteId)) {
      return res.status(404).json(notFound)
    }

    const wishes = await WeddingWish.find({ site: req.params.siteId, status: 'approved' })
      .sort({ createdAt: -1 })
      .limit(100)
      .select('displayName message createdAt')

    res.status(200).json({ success: true, wishes })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/weddings/sites/:siteId/wishes/manage
// @desc    The couple's moderation queue — every wish, whatever its status.
export const listAllWishes: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const wishes = await WeddingWish.find({ site: site._id }).sort({ createdAt: -1 })
    res.status(200).json({ success: true, wishes })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/weddings/sites/:siteId/wishes/:wishId
// @desc    Approve or hide one wish.
export const moderateWish: RequestHandler<{ siteId: string; wishId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    if (!Types.ObjectId.isValid(req.params.wishId)) {
      return res.status(404).json(notFound)
    }

    const parsed = moderateSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: 'Unknown status' })
    }

    // Scoped by site as well as id, so one couple can never moderate another's wall.
    const wish = await WeddingWish.findOneAndUpdate(
      { _id: req.params.wishId, site: site._id },
      { status: parsed.data.status },
      { new: true }
    )
    if (!wish) return res.status(404).json(notFound)

    res.status(200).json({ success: true, wish })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/weddings/sites/:siteId/wishes/:wishId
export const deleteWish: RequestHandler<{ siteId: string; wishId: string }> = async (req, res, next) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    if (!Types.ObjectId.isValid(req.params.wishId)) {
      return res.status(404).json(notFound)
    }

    const wish = await WeddingWish.findOneAndDelete({ _id: req.params.wishId, site: site._id })
    if (!wish) return res.status(404).json(notFound)

    res.status(200).json({ success: true })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/weddings/sites/:siteId/rsvps/:rsvpId
// @desc    Removes one reply. A duplicate from a guest who was not sure it
//          sent, or someone replying as a joke — without this the couple is
//          stuck with a headcount they know is wrong and cannot correct.
//          Scoped to the site so an id alone cannot reach another couple's.
export const deleteRsvp: RequestHandler<{ siteId: string; rsvpId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    if (!Types.ObjectId.isValid(req.params.rsvpId)) {
      return res.status(404).json(notFound)
    }

    const rsvp = await WeddingRsvp.findOneAndDelete({ _id: req.params.rsvpId, site: site._id })
    if (!rsvp) return res.status(404).json(notFound)

    res.status(200).json({ success: true })
  } catch (error) {
    next(error)
  }
}

const rsvpSchema = z.object({
  guestName: z.string().trim().min(1, 'Please tell us your name').max(120),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  email: z.string().trim().email('That email does not look right').max(160).optional().or(z.literal('')),
  attending: z.enum(['yes', 'no', 'maybe']),
  side: z.enum(['partner1', 'partner2']).optional().or(z.literal('')),
  relationship: z.string().trim().max(80).optional().or(z.literal('')),
  guests: z.coerce.number().int().min(1).max(10).default(1),
  message: z.string().trim().max(600).optional().or(z.literal('')),
  // Hidden in the form and never filled by a person. Bots fill everything.
  website: z.string().max(200).optional(),
  // Generated by the page, not typed by the guest. Makes a repeated
  // submission a no-op rather than a second person at the wedding.
  submissionId: z.string().trim().max(64).optional().or(z.literal('')),
})

// @route   POST /api/weddings/sites/:siteId/rsvp
// @desc    PUBLIC. Open only while the site is live, RSVPs are switched on,
//          and the deadline has not passed.
export const submitRsvp: RequestHandler<{ siteId: string }> = async (req, res, next) => {
  try {
    if (!Types.ObjectId.isValid(req.params.siteId)) {
      return res.status(404).json(notFound)
    }

    const site = await WeddingSite.findById(req.params.siteId)
    if (!site || site.status !== 'published' || !site.publishedContent) {
      return res.status(404).json(notFound)
    }

    const content = site.publishedContent as Record<string, unknown>

    if (content.rsvpEnabled === false) {
      return res.status(409).json({ success: false, message: 'This couple is not collecting RSVPs' })
    }

    const deadline = typeof content.rsvpDeadline === 'string' ? content.rsvpDeadline : null
    if (deadline && watDateString() > deadline) {
      return res
        .status(409)
        .json({ success: false, message: 'RSVPs for this wedding have closed' })
    }

    const parsed = rsvpSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? 'Please check your details',
      })
    }

    // Accept and discard rather than reject, so a bot learns nothing.
    if (parsed.data.website) {
      return res.status(201).json({ success: true, message: 'Thank you' })
    }

    try {
      await recordRsvp({
        site: site._id,
        guestName: parsed.data.guestName,
        phone: parsed.data.phone || null,
        email: parsed.data.email || null,
        attending: parsed.data.attending,
        side: parsed.data.side || null,
        relationship: parsed.data.relationship || null,
        guests: parsed.data.attending === 'no' ? 1 : parsed.data.guests,
        message: parsed.data.message || null,
        submissionId: parsed.data.submissionId || null,
      })
    } catch (err) {
      // The same key arriving again means the response is already recorded.
      // Tell the guest what is true rather than showing them an error for
      // having succeeded twice.
      if (
        typeof err === 'object' &&
        err !== null &&
        (err as { code?: number }).code === DUPLICATE_KEY
      ) {
        return res
          .status(200)
          .json({ success: true, message: 'Thank you, your response has been recorded' })
      }
      throw err
    }

    res.status(201).json({ success: true, message: 'Thank you, your response has been recorded' })
  } catch (error) {
    next(error)
  }
}

interface RsvpQuery {
  format?: string
}

// @route   GET /api/weddings/sites/:siteId/rsvps?format=csv
export const listRsvps: RequestHandler<{ siteId: string }, unknown, unknown, RsvpQuery> = async (
  req,
  res,
  next
) => {
  try {
    const site = await findOwned(req.params.siteId, req.user!)
    if (!site) return res.status(404).json(notFound)

    const rsvps = await WeddingRsvp.find({ site: site._id }).sort({ createdAt: -1 })

    // 'partner1' means nothing to a couple reading a spreadsheet, so the
    // export carries the name they actually typed.
    const content = (site.publishedContent ?? site.draftContent ?? {}) as Record<string, unknown>
    const sideName = (side: string | null): string =>
      side === 'partner1'
        ? String(content.partner1 ?? 'Partner 1')
        : side === 'partner2'
          ? String(content.partner2 ?? 'Partner 2')
          : ''

    if (req.query.format === 'csv') {
      const header = ['Name', 'Attending', 'Guests', 'Side', 'Relationship', 'Phone', 'Email', 'Message', 'Responded']
        .map(csvCell)
        .join(',')

      const rows = rsvps.map((r) =>
        [
          r.guestName,
          r.attending,
          String(r.guests),
          sideName(r.side),
          r.relationship ?? '',
          r.phone ?? '',
          r.email ?? '',
          r.message ?? '',
          r.createdAt.toISOString(),
        ]
          .map(csvCell)
          .join(',')
      )

      const filename = `rsvps-${site.slug ?? site.id}.csv`
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      // The BOM is what makes Excel read this as UTF-8 rather than mangling
      // any name with an accent in it.
      return res.send(`\uFEFF${[header, ...rows].join('\n')}`)
    }

    const attending = rsvps.filter((r) => r.attending === 'yes')

    res.status(200).json({
      success: true,
      count: rsvps.length,
      totals: {
        yes: attending.length,
        no: rsvps.filter((r) => r.attending === 'no').length,
        maybe: rsvps.filter((r) => r.attending === 'maybe').length,
        headcount: attending.reduce((sum, r) => sum + r.guests, 0),
      },
      rsvps,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/weddings/page/:slug
// @desc    PUBLIC. The invitation itself, as bytes. The page was rendered once
//          at publish, so this route reads a document and writes a string — no
//          template code runs here, which is what stops a template change from
//          altering a page that is already out there.
export const getPublishedPage: RequestHandler<{ slug: string }> = async (req, res, next) => {
  try {
    const slug = normalizeSlug(String(req.params.slug ?? ''))

    const site = await WeddingSite.findOne({ slug, status: 'published' }).select(
      '+publishedHtml publicationVersion publishedAt'
    )

    if (!site?.publishedHtml) {
      // An invitation shared under an older link. Send the guest on rather
      // than showing them nothing — they are usually looking at a WhatsApp
      // message from months ago.
      const moved = await WeddingSite.findOne({ pastSlugs: slug, status: 'published' }).select(
        'slug'
      )
      if (moved?.slug) return res.redirect(301, siteUrl(moved.slug))

      return res.status(404).type('text/plain').send('No wedding site at that link')
    }

    // Weak tag: the bytes only change when the couple publishes again, so the
    // publication number is the whole identity of this rendering.
    const etag = `W/"${site.publicationVersion}"`
    if (req.headers['if-none-match'] === etag) return res.status(304).end()

    res.setHeader('ETag', etag)
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    // Deliberately modest. Once publishing purges the edge cache these can go
    // up by orders of magnitude; until then a republish has to become visible
    // on its own, and a stale invitation is worse than a warm origin.
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=600')
    if (site.publishedAt) res.setHeader('Last-Modified', site.publishedAt.toUTCString())

    // helmet's default policy allows scripts only from 'self', which would
    // kill every inline script in the invitation — the countdown, the reveal,
    // the copy buttons, the RSVP form and the wishes wall. This page is
    // entirely our own output with every value escaped on the way in, so
    // inline is allowed here and everything else is shut off.
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'none'",
        "img-src 'self' https: data:",
        "style-src 'unsafe-inline' https://fonts.googleapis.com",
        'font-src https://fonts.gstatic.com',
        "script-src 'unsafe-inline'",
        `connect-src ${new URL(env.weddingApiBase).origin}`,
        "form-action 'none'",
        "base-uri 'none'",
        "frame-ancestors 'self'",
      ].join('; ')
    )

    res.status(200).send(site.publishedHtml)
  } catch (error) {
    next(error)
  }
}
const draftSchema = z.object({
  brief: z
    .string()
    .trim()
    .min(20, 'Tell us a little more about your wedding — a sentence or two is enough')
    .max(2000),
})

// @route   POST /api/weddings/draft
// @desc    Turns a couple's description into a filled-in starting point.
//          Nothing is saved here: the draft comes back, the builder shows it,
//          and the couple decides. A generation they dislike costs them a
//          second attempt, not an overwritten site.
export const draftWithAi: RequestHandler = async (req, res, next) => {
  try {
    if (!getProvider()) {
      return res.status(503).json({
        success: false,
        message: 'Draft writing is not available right now. You can fill the form yourself.',
      })
    }

    const parsed = draftSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? 'Tell us about your wedding first',
      })
    }

    const draft = await draftWeddingContent(parsed.data.brief)

    return res.status(200).json({
      success: true,
      templateId: draft.templateId,
      templateReason: draft.templateReason,
      content: draft.content,
    })
  } catch (error) {
    // A provider being slow, overloaded or withdrawn is not a server fault
    // the couple can do anything about, and it must not read like one. The
    // real reason goes to the log; they get the form they already had.
    console.error('[aiDraft]', error instanceof Error ? error.message : error)
    return res.status(503).json({
      success: false,
      message: 'We could not write a draft just now. Please try again, or fill the form yourself.',
    })
  }
}
