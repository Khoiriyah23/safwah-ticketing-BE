import { Router } from 'express'
import { protect } from '../middleware/auth.middleware'
import { checkEventSlug } from '../utils/eventSlug'

const router = Router()

// @route   GET /api/event-slugs/check?slug=my-event
// @desc    Tells the create form whether a custom event link is free
router.get('/check', protect, async (req, res, next) => {
  try {
    const raw = typeof req.query.slug === 'string' ? req.query.slug : ''
    const result = await checkEventSlug(raw)
    res.status(200).json({ success: true, ...result })
  } catch (error) {
    next(error)
  }
})

export default router
