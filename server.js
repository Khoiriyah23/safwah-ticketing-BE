require('dotenv').config()

const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const morgan = require('morgan')
const compression = require('compression')
const rateLimit = require('express-rate-limit')

const connectDB = require('./config/db')
const { startAgenda } = require('./services/agenda.service')
const { errorHandler, notFound } = require('./middleware/error.middleware')

// Route imports
const authRoutes = require('./routes/auth.routes')
const eventRoutes = require('./routes/event.routes')
const organizerRoutes = require('./routes/organizer.routes')
const ticketRoutes = require('./routes/ticket.routes')
const orderRoutes = require('./routes/order.routes')
const invitationRoutes = require('./routes/invitation.routes')
const adminRoutes = require('./routes/admin.routes')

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
app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://id-preview--0a599a4b-224e-4166-9f14-a5eb7c4d9ffa.lovable.app',
    'https://safwahtickets.com',
    'https://www.safwahtickets.com'
  ],
  credentials: true
}));
app.use(compression())

// IMPORTANT: the Paystack webhook route needs the RAW request body for
// signature verification, so it must be mounted with express.raw()
// BEFORE the global express.json() middleware below — otherwise the
// body would already be parsed into an object by the time it gets there.
const { handleWebhook } = require('./controllers/order.controller')
app.post('/api/orders/webhook', express.raw({ type: 'application/json' }), handleWebhook)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

if (process.env.NODE_ENV === 'development') {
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

// ---------- Routes ----------
app.get('/api/health', (req, res) => {
  res.status(200).json({ success: true, message: 'Safwah Ticketing API is running' })
})

app.use('/api/auth', authRoutes)
app.use('/api/events', eventRoutes)
app.use('/api/organizers', organizerRoutes)
app.use('/api/tickets', ticketRoutes)
app.use('/api/orders', orderRoutes)
app.use('/api/invitations', invitationRoutes)
app.use('/api/admin', adminRoutes)

// ---------- Error handling ----------
app.use(notFound)
app.use(errorHandler)

// ---------- Start server ----------
const PORT = process.env.PORT || 5000

const startServer = async () => {
  await connectDB()
  await startAgenda()

  app.listen(PORT, () => {
    console.log(`Safwah Ticketing API running on port ${PORT}`)
  })
}

startServer()