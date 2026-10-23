import { Router } from 'express'
import { getMyFreeTier } from '../controllers/freeTier.controller'
import {
  getBanks,
  resolveAccount,
  createProfile,
  updateProfile,
  getMyProfile,
  getMyEvents,
  getEventAnalytics,
  getEventAttendees,
  getEventAttendance,
  exportEventAttendance,
  uploadBulkTickets,
  getBulkTicketBatch,
  listBulkTicketBatches,
} from '../controllers/organizer.controller'
import {
  listEventMerchOrders,
  updateMerchOrderFulfillment,
  getMerchOrderSummary,
} from '../controllers/merchOrder.controller'
import { listOrganizerShopOrders } from '../controllers/shopOrders.controller'
import { listOrganizerTransactions } from '../controllers/transactions.controller'
import {
  inviteScanner,
  listScanners,
  revokeScanner,
  getScanSummary,
} from '../controllers/scanner.controller'
import multer from 'multer'
import { protect, restrictTo } from '../middleware/auth.middleware'
import { listApplications, reviewApplication, resendApplicationNotification, exportApprovedApplications } from '../controllers/application.controller'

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
router.get('/events/:eventId/attendance', protect, restrictTo('organizer', 'admin'), getEventAttendance)
router.get('/events/:eventId/attendance/export', protect, restrictTo('organizer', 'admin'), exportEventAttendance)
const bulkTicketUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } })
router.post('/events/:eventId/bulk-tickets', protect, restrictTo('organizer', 'admin'), bulkTicketUpload.single('csv'), uploadBulkTickets)
router.get('/events/:eventId/bulk-tickets', protect, restrictTo('organizer', 'admin'), listBulkTicketBatches)
router.get('/free-tier', protect, restrictTo('organizer', 'admin'), getMyFreeTier)
router.get('/events/:eventId/bulk-tickets/:batchId', protect, restrictTo('organizer', 'admin'), getBulkTicketBatch)
router.get('/events/:eventId/merch-orders', protect, restrictTo('organizer', 'admin'), listEventMerchOrders)
router.patch('/merch-orders/:orderId/fulfill', protect, restrictTo('organizer', 'admin'), updateMerchOrderFulfillment)
router.get('/merch-orders/summary', protect, restrictTo('organizer', 'admin'), getMerchOrderSummary)
router.get('/merch-orders', protect, restrictTo('organizer', 'admin'), listOrganizerShopOrders)
router.get('/transactions', protect, restrictTo('organizer', 'admin'), listOrganizerTransactions)

// Scanner management — organizer/admin only
router.post('/events/:eventId/scanners', protect, restrictTo('organizer', 'admin'), inviteScanner)
router.get('/events/:eventId/scanners', protect, restrictTo('organizer', 'admin'), listScanners)
router.delete('/events/:eventId/scanners/:scannerId', protect, restrictTo('organizer', 'admin'), revokeScanner)

// Application review — organizer/admin only
router.get('/events/:eventId/applications', protect, restrictTo('organizer', 'admin'), listApplications)
router.get('/events/:eventId/applications/export', protect, restrictTo('organizer', 'admin'), exportApprovedApplications)
router.patch('/events/:eventId/applications/:applicationId', protect, restrictTo('organizer', 'admin'), reviewApplication)
router.post('/events/:eventId/applications/:applicationId/resend-notification', protect, restrictTo('organizer', 'admin'), resendApplicationNotification)

// Scan-summary — NOT restrictTo'd to organizer/admin, since authorized
// scanners (role: 'scanner') need this too. Access is checked inside the
// controller itself via canAccessEventScanning.
router.get('/events/:eventId/scan-summary', protect, getScanSummary)

export default router
