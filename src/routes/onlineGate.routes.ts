import { Router } from 'express'
import {
  getEventRoster,
  getTicketSeats,
  heartbeat,
  joinOnlineEvent,
  leaveMeeting,
  openMeeting,
  rotateMeetingLink,
} from '../controllers/onlineGate.controller'
import { protect } from '../middleware/auth.middleware'
import { ipLimiter } from '../middleware/rateLimit.middleware'

const router = Router()

// Access codes are short on purpose, so the join endpoint is the one place
// worth throttling — this stops anyone grinding through the code space.
const joinLimiter = ipLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  message: 'Too many attempts. Please wait a few minutes and try again.',
})

// Attendee claims a seat. Returns a redirect path, never the meeting URL.
router.post('/:eventId/join', protect, joinLimiter, joinOnlineEvent)

// Top-level navigation — authenticated by the session token, not a header.
router.get('/open/:admissionId', openMeeting)

// Specific paths before the :admissionId routes, or they'd be swallowed by it.
router.get('/seats/:ticketCode', protect, getTicketSeats)
router.get('/roster/:eventId', protect, getEventRoster)
router.patch('/rotate/:eventId', protect, rotateMeetingLink)

router.post('/:admissionId/heartbeat', protect, heartbeat)
router.post('/:admissionId/leave', protect, leaveMeeting)

export default router