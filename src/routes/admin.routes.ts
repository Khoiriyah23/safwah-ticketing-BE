import { Router } from 'express'
import {
  getStats,
  getStatsTimeseries,
  getUsers,
  updateUserRole,
  deleteUser,
  getAllEvents,
  toggleFeatureEvent,
  getOrganizers,
  updateOrganizerApproval,
  getTransactions,
  getOrganizerPayoutSummary,
  getOrganizerPayoutDetail,
  adminSetEventStatus,
  deleteEvent
} from '../controllers/admin.controller'
import { protect, restrictTo } from '../middleware/auth.middleware'

const router = Router()

// All admin routes require auth + admin role
router.use(protect, restrictTo('admin'))

router.get('/stats', getStats)
router.get('/stats/timeseries', getStatsTimeseries)
router.get('/users', getUsers)
router.patch('/users/:id/role', updateUserRole)
router.delete('/users/:id', deleteUser)
router.get('/events', getAllEvents)
router.patch('/events/:id/feature', toggleFeatureEvent)
router.patch('/events/:id/status', adminSetEventStatus)
router.delete('/events/:id', deleteEvent)
router.get('/organizers', getOrganizers)
router.patch('/organizers/:id/approve', updateOrganizerApproval)
router.get('/organizers/payouts', getOrganizerPayoutSummary)
router.get('/organizers/:id/payouts', getOrganizerPayoutDetail)
router.get('/transactions', getTransactions)

export default router
