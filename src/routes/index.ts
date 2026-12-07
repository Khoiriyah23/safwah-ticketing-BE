import { Router } from 'express'
import authRoutes from './auth.routes'
import eventRoutes from './event.routes'
import organizerRoutes from './organizer.routes'
import ticketRoutes from './ticket.routes'
import orderRoutes from './order.routes'
import invitationRoutes from './invitation.routes'
import adminRoutes from './admin.routes'
import uploadRoutes from './upload.routes'
import merchRoutes from './merch.routes'
import merchOrderRoutes from './merchOrder.routes'
import analyticsRoutes from './analytics.routes'
import eventSlugRoutes from './eventSlug.routes'
import eventExtrasRoutes from './eventExtras.routes'
import onlineGateRoutes from './onlineGate.routes'
import weddingRoutes from './wedding.routes'

// Everything here is mounted under /api in app.ts
const router = Router()

router.get('/health', (_req, res) => {
  res.status(200).json({ success: true, message: 'Safwah Ticketing API is running' })
})

router.use('/auth', authRoutes)
router.use('/events', eventRoutes)
router.use('/organizers', organizerRoutes)
router.use('/tickets', ticketRoutes)
router.use('/orders', orderRoutes)
router.use('/invitations', invitationRoutes)
router.use('/admin', adminRoutes)
router.use('/uploads', uploadRoutes)
router.use('/merch', merchRoutes)
router.use('/merch-orders', merchOrderRoutes)
router.use('/analytics', analyticsRoutes)
router.use('/event-slugs', eventSlugRoutes)
router.use('/event-extras', eventExtrasRoutes)
router.use('/live', onlineGateRoutes)
router.use('/weddings', weddingRoutes)
export default router
