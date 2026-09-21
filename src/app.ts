import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import compression from 'compression'
import rateLimit from 'express-rate-limit'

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
app.use(
  cors({
    origin: [
      'http://localhost:3000',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'https://id-preview--0a599a4b-224e-4166-9f14-a5eb7c4d9ffa.lovable.app',
      'https://safwahtickets.com',
      'https://www.safwahtickets.com',
    ],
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
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api', generalLimiter)

// Stricter limiter specifically for ticket purchase attempts —
// this is what protects us from traffic spikes hammering the buy endpoint
const purchaseLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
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
  rateLimit({ windowMs: 60 * 60 * 1000, max: 30, message: authEmailMessage('signup'), standardHeaders: true, legacyHeaders: false })
)
app.use(
  '/api/auth/forgot-password',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: authEmailMessage('password reset'), standardHeaders: true, legacyHeaders: false })
)
app.use(
  '/api/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 60, message: authEmailMessage('login'), standardHeaders: true, legacyHeaders: false })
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
