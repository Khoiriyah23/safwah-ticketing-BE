import { Router } from 'express'
import {
  getStats,
  getUsers,
  updateUserRole,
  deleteUser,
  getAllEvents,
  toggleFeatureEvent,
  getOrganizers,
  updateOrganizerApproval,
} from '../controllers/admin.controller'
import { protect, restrictTo } from '../middleware/auth.middleware'

const router = Router()

// All admin routes require auth + admin role
router.use(protect, restrictTo('admin'))

router.get('/stats', getStats)
router.get('/users', getUsers)
router.patch('/users/:id/role', updateUserRole)
router.delete('/users/:id', deleteUser)
router.get('/events', getAllEvents)
router.patch('/events/:id/feature', toggleFeatureEvent)
router.get('/organizers', getOrganizers)
router.patch('/organizers/:id/approve', updateOrganizerApproval)

export default router
