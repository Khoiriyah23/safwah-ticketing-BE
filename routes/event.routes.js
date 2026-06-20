const express = require('express')
const router = express.Router()

const {
  createEvent,
  createTicketTier,
  publishEvent,
  listEvents,
  getEventById,
} = require('../controllers/event.controller')
const { protect, restrictTo, optionalAuth } = require('../middleware/auth.middleware')

// Public routes
router.get('/', listEvents)
router.get('/:eventId', optionalAuth, getEventById)

// Organizer-only routes
router.post('/', protect, restrictTo('organizer', 'admin'), createEvent)
router.post('/:eventId/tiers', protect, restrictTo('organizer', 'admin'), createTicketTier)
router.patch('/:eventId/publish', protect, restrictTo('organizer', 'admin'), publishEvent)

module.exports = router