const express = require('express')
const router = express.Router()

const {
  getBanks,
  resolveAccount,
  createProfile,
  getMyProfile,
  getMyEvents,
  getEventAnalytics,
  getEventAttendees,
} = require('../controllers/organizer.controller')
const { protect, restrictTo } = require('../middleware/auth.middleware')

// Onboarding
router.get('/banks', protect, getBanks)
router.post('/resolve-account', protect, resolveAccount)
router.post('/profile', protect, createProfile)
router.get('/me', protect, getMyProfile)

// Dashboard
router.get('/events', protect, restrictTo('organizer', 'admin'), getMyEvents)
router.get('/events/:eventId/analytics', protect, restrictTo('organizer', 'admin'), getEventAnalytics)
router.get('/events/:eventId/attendees', protect, restrictTo('organizer', 'admin'), getEventAttendees)

module.exports = router