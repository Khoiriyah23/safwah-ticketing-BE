const express = require('express')
const router = express.Router()
const {
  getStats,
  getUsers,
  updateUserRole,
  deleteUser,
  getAllEvents,
  toggleFeatureEvent,
  getOrganizers,
  updateOrganizerApproval,
} = require('../controllers/admin.controller')
const { protect, restrictTo } = require('../middleware/auth.middleware')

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

module.exports = router