import { Router } from 'express'
import {
  createEvent,
  updateEvent,
  updateEventSponsors,
  createTicketTier,
  updateTicketTierSalesWindow,
  setRegistrationClosed,
  setRegistrationWindow,
  publishEvent,
  listEvents,
  getEventById,
  unpublishEvent,
  deleteEvent,
} from '../controllers/event.controller'
import { submitApplication, getMyApplication } from '../controllers/application.controller'
import { protect, restrictTo, optionalAuth } from '../middleware/auth.middleware'

const router = Router()

// Public routes
router.get('/', listEvents)
router.get('/:eventId', optionalAuth, getEventById)

// Application-gated events — any authenticated user (attendee side)
router.post('/:eventId/apply', protect, submitApplication)
router.get('/:eventId/my-application', protect, getMyApplication)

// Organizer-only routes
router.post('/', protect, restrictTo('organizer', 'admin'), createEvent)
router.post('/:eventId/tiers', protect, restrictTo('organizer', 'admin'), createTicketTier)
router.patch('/:eventId/tiers/:tierId', protect, restrictTo('organizer', 'admin'), updateTicketTierSalesWindow)
router.patch('/:eventId/registration', protect, restrictTo('organizer', 'admin'), setRegistrationClosed)
router.patch('/:eventId/registration-window', protect, restrictTo('organizer', 'admin'), setRegistrationWindow)
router.patch('/:eventId/publish', protect, restrictTo('organizer', 'admin'), publishEvent)
router.patch('/:eventId/unpublish', protect, restrictTo('organizer', 'admin'), unpublishEvent)
router.patch('/:eventId', protect, restrictTo('organizer', 'admin'), updateEvent)
router.patch('/:eventId/sponsors', protect, restrictTo('organizer', 'admin'), updateEventSponsors)
router.delete('/:eventId', protect, restrictTo('organizer', 'admin'), deleteEvent)

export default router
