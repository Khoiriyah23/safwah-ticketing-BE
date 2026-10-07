import { Router } from 'express'
import { protect } from '../middleware/auth.middleware'
import {
  checkoutMerch,
  initiateMerchPayment,
  listMyMerchOrders,
  verifyMerchOrderPayment,
} from '../controllers/merchOrder.controller'

const router = Router()

router.get('/mine', protect, listMyMerchOrders)
router.post('/checkout', protect, checkoutMerch)
router.post('/:orderId/pay', protect, initiateMerchPayment)
router.post('/verify/:reference', protect, verifyMerchOrderPayment)

export default router