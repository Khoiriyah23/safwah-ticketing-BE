import { Router } from 'express'
import { getFreeTierSettings, updateFreeTierSettings } from '../controllers/freeTier.controller'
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
  updateOrganizerFreeTier,
  getTransactions,
  getOrganizerPayoutSummary,
  refreshOrganizerPayouts,
  getOrganizerPayoutDetail,
  adminSetEventStatus,
  deleteEvent,
  getGuestPackages,
  createGuestPackage,
  updateGuestPackage,
  deleteGuestPackage
} from '../controllers/admin.controller'
import { protect, restrictTo } from '../middleware/auth.middleware'
import { getSalesStats, getVisitorStats } from '../controllers/analytics.controller'

const router = Router()

// All admin routes require auth + admin role
router.use(protect, restrictTo('admin'))

router.get('/stats', getStats)
router.get('/stats/timeseries', getStatsTimeseries)
router.get('/stats/sales', getSalesStats)
router.get('/stats/visitors', getVisitorStats)
router.get('/users', getUsers)
router.patch('/users/:id/role', updateUserRole)
router.delete('/users/:id', deleteUser)
router.get('/events', getAllEvents)
router.patch('/events/:id/feature', toggleFeatureEvent)
router.patch('/events/:id/status', adminSetEventStatus)
router.delete('/events/:id', deleteEvent)
router.get('/organizers', getOrganizers)
router.patch('/organizers/:id/approve', updateOrganizerApproval)
router.patch('/organizers/:id/free-tier', updateOrganizerFreeTier)
router.post('/organizers/refresh-payouts', refreshOrganizerPayouts)
router.get('/organizers/payouts', getOrganizerPayoutSummary)
router.get('/organizers/:id/payouts', getOrganizerPayoutDetail)
router.get('/transactions', getTransactions)
router.get('/free-tier-settings', getFreeTierSettings)
router.patch('/free-tier-settings', updateFreeTierSettings)
router.get('/guest-packages', getGuestPackages)
router.post('/guest-packages', createGuestPackage)
router.patch('/guest-packages/:id', updateGuestPackage)
router.delete('/guest-packages/:id', deleteGuestPackage)

export default router
