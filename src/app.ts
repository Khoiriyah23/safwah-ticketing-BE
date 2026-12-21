import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import compression from 'compression'
import rateLimit from 'express-rate-limit'
import { clientIp, ipLimiter, emailLimiter } from './middleware/rateLimit.middleware'

import { isDevelopment } from './config/env'
import apiRouter from './routes'
import docsRouter from './docs'
import { handleWebhook } from './controllers/order.controller'
import { errorHandler, notFound } from './middleware/error.middleware'

const app = express()

// Trust the first proxy hop (Railway, Render, and most cloud hosts sit your
// app behind a reverse proxy). Without this, express-rate-limit throws a
// validation error on every request once X-Forwarded-For is present,
// because by default it refuses to trust that header as a security
// precaution against IP spoofing. Setting this to 1 means "trust exactly
// one hop of proxying" — appropriate for Railway's standard setup where
// there's a single edge proxy in front of the app.
app.set('trust proxy', 1)

// ---------- Security & utility middleware ----------
app.use(helmet())
const STATIC_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  // vite preview serves the production build on 4173, which is the only way
  // to test what actually ships. Without these, signing in against a preview
  // build fails CORS and reports itself as a connection problem.
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'https://id-preview--0a599a4b-224e-4166-9f14-a5eb7c4d9ffa.lovable.app',
  'https://safwahtickets.com',
  'https://www.safwahtickets.com',
]

// A published wedding invitation is served from {slug}.safwahtickets.com and
// its RSVP form posts here, so the origin cannot be listed in advance — the
// couple chooses the slug. Matched instead, and deliberately tightly:
//   - anchored at both ends, so attacker.net/?x=.safwahtickets.com cannot pass
//   - https only
//   - one label, since '.' is outside the character class, so a nested
//     subdomain on someone else's host cannot match
const WEDDING_SUBDOMAIN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.safwahtickets\.com$/

app.use(
  cors({
    origin(origin, callback) {
      // No Origin header at all: same-origin, curl, or server-to-server.
      if (!origin) return callback(null, true)
      if (STATIC_ORIGINS.includes(origin) || WEDDING_SUBDOMAIN.test(origin)) {
        return callback(null, true)
      }
      callback(new Error('Not allowed by CORS'))
    },
    credentials: true,
  })
)
app.use(compression())

// IMPORTANT: the Paystack webhook route needs the RAW request body for
// signature verification, so it must be mounted with express.raw()
// BEFORE the global express.json() middleware below — otherwise the
// body would already be parsed into an object by the time it gets there.
app.post('/api/orders/webhook', express.raw({ type: 'application/json' }), handleWebhook)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

if (isDevelopment) {
  app.use(morgan('dev'))
}

// ---------- Rate limiting ----------
// General limiter for all routes
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200, // 200 requests per IP per window
  skip: (req) => req.path.startsWith('/analytics/'),
  keyGenerator: clientIp,
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api', generalLimiter)

// Stricter limiter specifically for ticket purchase attempts —
// this is what protects us from traffic spikes hammering the buy endpoint
const purchaseLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  keyGenerator: clientIp,
  max: 10, // max 10 purchase attempts per IP per minute
  message: {
    success: false,
    message: 'Too many purchase attempts. Please slow down and try again shortly.',
  },
})
app.use('/api/orders/checkout', purchaseLimiter)

// Limiters for auth routes. Register and forgot-password each send an email,
// so these protect the daily email quota from bots. Limits are generous on
// purpose: campus Wi-Fi and mobile carriers put many real users on one IP.
const authEmailMessage = (what: string) => ({
  success: false,
  message: `Too many ${what} attempts from this network. Please try again later.`,
})

app.use(
  '/api/auth/register',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 80, keyGenerator: clientIp, message: authEmailMessage('signup'), standardHeaders: true, legacyHeaders: false })
)
app.use(
  '/api/auth/forgot-password',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 10, keyGenerator: clientIp, message: authEmailMessage('password reset'), standardHeaders: true, legacyHeaders: false })
)
app.use(
  '/api/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyGenerator: clientIp, message: authEmailMessage('login'), standardHeaders: true, legacyHeaders: false })
)

// Guest checkout and code sign-in. Two layers: a generous per-IP cap (many real
// people share one mobile address) plus a strict per-email cap so one person's
// inbox can't be hammered from many IPs. Each 6-digit code is also limited to
// 5 guesses inside the controller itself.
app.use(
  '/api/auth/guest',
  ipLimiter({
    windowMs: 60 * 60 * 1000,
    max: 150,
    message: 'Too many attempts from this network. Please try again later.',
  }),
  emailLimiter({
    windowMs: 60 * 60 * 1000,
    max: 8,
    message: 'Too many attempts for this email. Please try again in a while.',
  })
)
app.use(
  '/api/auth/login-code',
  ipLimiter({
    windowMs: 60 * 60 * 1000,
    max: 200,
    message: 'Too many attempts from this network. Please try again later.',
  }),
  emailLimiter({
    windowMs: 60 * 60 * 1000,
    max: 12,
    message: 'Too many attempts for this email. Please try again in a while.',
  })
)
app.use(
  '/api/auth/send-code',
  ipLimiter({
    windowMs: 60 * 60 * 1000,
    max: 120,
    message: 'Too many code requests from this network. Please try again later.',
  })
)
app.use(
  '/api/auth/verify-code',
  ipLimiter({
    windowMs: 60 * 60 * 1000,
    max: 200,
    message: 'Too many attempts from this network. Please try again later.',
  })
)
// Forgot-password had only a per-IP cap and no per-address cooldown
app.use(
  '/api/auth/forgot-password',
  emailLimiter({
    windowMs: 60 * 60 * 1000,
    max: 3,
    message: 'Too many reset requests for this email. Please try again in an hour.',
  })
)

// ---------- Routes ----------
app.use('/api', apiRouter)

// ---------- API reference ----------
// Swagger UI is served on the bare root path (GET /), with the raw document
// at GET /openapi.json. Mounted AFTER the API router on purpose: /api/*
// requests terminate above and never reach the docs' static asset lookup.
app.use('/', docsRouter)

// ---------- Error handling ----------
app.use(notFound)
app.use(errorHandler)

export default app
