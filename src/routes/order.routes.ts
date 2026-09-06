import { Router } from 'express'
import { checkout, initiatePayment, verifyOrderPayment } from '../controllers/order.controller'
import { protect } from '../middleware/auth.middleware'

const router = Router()

// NOTE: the Paystack webhook (POST /api/orders/webhook) is NOT mounted
// here — it needs the raw request body for signature verification, so it
// is registered directly in app.ts before the JSON body parser.
router.post('/checkout', protect, checkout)
router.post('/:orderId/pay', protect, initiatePayment)
router.post('/verify/:reference', protect, verifyOrderPayment)

export default router
