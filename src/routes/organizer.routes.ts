import { Router } from 'express'
import {
  getBanks,
  resolveAccount,
  createProfile,
  updateProfile,
  getMyProfile,
  getMyEvents,
  getEventAnalytics,
  getEventAttendees,
} from '../controllers/organizer.controller'
import { protect, restrictTo } from '../middleware/auth.middleware'

const router = Router()

// Onboarding
router.get('/banks', protect, getBanks)
router.post('/resolve-account', protect, resolveAccount)
router.post('/profile', protect, createProfile)
router.patch('/profile', protect, updateProfile)
router.get('/me', protect, getMyProfile)

// Dashboard
router.get('/events', protect, restrictTo('organizer', 'admin'), getMyEvents)
router.get('/events/:eventId/analytics', protect, restrictTo('organizer', 'admin'), getEventAnalytics)
router.get('/events/:eventId/attendees', protect, restrictTo('organizer', 'admin'), getEventAttendees)

export default router
