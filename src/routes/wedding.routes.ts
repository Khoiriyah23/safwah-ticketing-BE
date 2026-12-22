import { Router } from 'express'
import {
  checkSlugAvailability,
  createSite,
  deleteSite,
  getSite,
  getTemplates,
  listMySites,
  previewSite,
  publishSite,
  setSlug,
  suggestSiteSlugs,
  switchTemplate,
  unpublishSite,
  updateDraft,
} from '../controllers/wedding.controller'
import {
  deleteRsvp,
  deleteWish,
  draftWithAi,
  getPublishedPage,
  getUploadSignature,
  listAllWishes,
  listRsvps,
  listWishes,
  moderateWish,
  submitRsvp,
  submitWish,
} from '../controllers/wedding.controller'
import { protect } from '../middleware/auth.middleware'
import { ipLimiter } from '../middleware/rateLimit.middleware'

const router = Router()

// Every call here costs real money and a few seconds of someone else's
// compute, so this bucket is deliberately tighter than the RSVP one. A couple
// trying five or six wordings is normal; fifty is not a couple.
const aiDraftLimiter = ipLimiter({
  windowMs: 60 * 60 * 1000,
  max: 15,
  message: 'You have asked for a lot of drafts. Please try again in an hour.',
})

// A wedding link is shared with hundreds of people, so the RSVP form is wide
// open by design. This is what stops one machine filling the couple's list.
const rsvpLimiter = ipLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many responses from this device. Please try again later.',
})

// A wish costs a guest more effort than an RSVP, and one person leaves one.
const wishLimiter = ipLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many wishes from this device. Please try again later.',
})

// Public — no auth. Must come before the protected :siteId routes below.
router.get('/page/:slug', getPublishedPage)
router.post('/sites/:siteId/rsvp', rsvpLimiter, submitRsvp)
router.post('/sites/:siteId/wishes', wishLimiter, submitWish)
router.get('/sites/:siteId/wishes', listWishes)

// Everything here is the couple's own builder, so it is all behind auth and
// every handler checks the site belongs to the caller.
router.get('/templates', protect, getTemplates)

router.post('/sites', protect, createSite)
router.get('/sites', protect, listMySites)
router.get('/sites/:siteId', protect, getSite)
router.patch('/sites/:siteId', protect, updateDraft)
router.patch('/sites/:siteId/template', protect, switchTemplate)

// Specific path before the :siteId routes so it cannot be swallowed by one.
router.get('/slugs/check', protect, checkSlugAvailability)
router.get('/slugs/suggest', protect, suggestSiteSlugs)

router.patch('/sites/:siteId/slug', protect, setSlug)
router.post('/sites/:siteId/preview', protect, previewSite)
router.post('/sites/:siteId/publish', protect, publishSite)
router.post('/sites/:siteId/unpublish', protect, unpublishSite)
router.delete('/sites/:siteId', protect, deleteSite)
router.post('/sites/:siteId/upload-signature', protect, getUploadSignature)
router.post('/draft', protect, aiDraftLimiter, draftWithAi)
router.get('/sites/:siteId/rsvps', protect, listRsvps)
router.delete('/sites/:siteId/rsvps/:rsvpId', protect, deleteRsvp)
router.get('/sites/:siteId/wishes/manage', protect, listAllWishes)
router.patch('/sites/:siteId/wishes/:wishId', protect, moderateWish)
router.delete('/sites/:siteId/wishes/:wishId', protect, deleteWish)

export default router