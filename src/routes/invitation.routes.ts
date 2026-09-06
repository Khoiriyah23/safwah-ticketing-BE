import { Router } from 'express'
import { listPackages, purchasePackage, claimInvitation, verifyPackagePayment } from '../controllers/invitation.controller'
import { protect, restrictTo } from '../middleware/auth.middleware'

const router = Router()

router.get('/packages', listPackages)
router.post('/:eventId/purchase-package', protect, restrictTo('organizer', 'admin'), purchasePackage)
router.post('/:eventId/verify-package/:reference', protect, restrictTo('organizer', 'admin'), verifyPackagePayment)
router.post('/:eventId/claim', protect, claimInvitation)

export default router
