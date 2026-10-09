import { Router } from 'express'
import { protect } from '../middleware/auth.middleware'
import {
  checkoutMerch,
  initiateMerchPayment,
  listMyMerchOrders,
  markMerchOrderReceived,
  verifyMerchOrderPayment,
} from '../controllers/merchOrder.controller'

const router = Router()

router.get('/mine', protect, listMyMerchOrders)
router.patch('/:orderId/received', protect, markMerchOrderReceived)
router.post('/checkout', protect, checkoutMerch)
router.post('/:orderId/pay', protect, initiateMerchPayment)
router.post('/verify/:reference', protect, verifyMerchOrderPayment)

export default router