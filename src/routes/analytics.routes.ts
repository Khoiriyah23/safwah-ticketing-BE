import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { clientIp } from '../middleware/rateLimit.middleware'
import { trackPageView } from '../controllers/analytics.controller'

const router = Router()

// Public endpoint, so it gets its own limit (and is skipped by the general
// /api limiter in app.ts so page views never eat a visitor's API budget).
const trackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: clientIp,
  standardHeaders: true,
  legacyHeaders: false,
})

router.post('/track', trackLimiter, trackPageView)

export default router
