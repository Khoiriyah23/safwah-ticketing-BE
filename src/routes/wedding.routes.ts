import { Router } from 'express'
import {
  checkSlugAvailability,
  createSite,
  deleteSite,
  getSite,
  getTemplates,
  listMySites,
  publishSite,
  setSlug,
  switchTemplate,
  unpublishSite,
  updateDraft,
} from '../controllers/wedding.controller'
import {
  getPublishedSite,
  getUploadSignature,
  listRsvps,
  submitRsvp,
} from '../controllers/wedding.controller'
import { protect } from '../middleware/auth.middleware'
import { ipLimiter } from '../middleware/rateLimit.middleware'

const router = Router()

// A wedding link is shared with hundreds of people, so the RSVP form is wide
// open by design. This is what stops one machine filling the couple's list.
const rsvpLimiter = ipLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many responses from this device. Please try again later.',
})

// Public — no auth. Must come before the protected :siteId routes below.
router.get('/public/:slug', getPublishedSite)
router.post('/sites/:siteId/rsvp', rsvpLimiter, submitRsvp)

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

router.patch('/sites/:siteId/slug', protect, setSlug)
router.post('/sites/:siteId/publish', protect, publishSite)
router.post('/sites/:siteId/unpublish', protect, unpublishSite)
router.delete('/sites/:siteId', protect, deleteSite)
router.post('/sites/:siteId/upload-signature', protect, getUploadSignature)
router.get('/sites/:siteId/rsvps', protect, listRsvps)

export default router