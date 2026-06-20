const express = require('express')
const router = express.Router()

const { listPackages, purchasePackage, claimInvitation } = require('../controllers/invitation.controller')
const { protect, restrictTo } = require('../middleware/auth.middleware')

router.get('/packages', listPackages)
router.post('/:eventId/purchase-package', protect, restrictTo('organizer', 'admin'), purchasePackage)
router.post('/:eventId/claim', protect, claimInvitation)

module.exports = router