import { Router } from 'express'
import { protect, restrictTo } from '../middleware/auth.middleware'
import {
  createMerchItem,
  listMerchItems,
  updateMerchItem,
  deleteMerchItem,
  listMerchForEvent,
} from '../controllers/merch.controller'

const router = Router()

router.post('/', protect, restrictTo('organizer', 'admin'), createMerchItem)
router.get('/', protect, restrictTo('organizer', 'admin'), listMerchItems)
router.get('/event/:eventId', protect, listMerchForEvent)
router.patch('/:itemId', protect, restrictTo('organizer', 'admin'), updateMerchItem)
router.delete('/:itemId', protect, restrictTo('organizer', 'admin'), deleteMerchItem)

export default router