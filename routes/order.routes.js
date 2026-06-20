const express = require('express')
const router = express.Router()

const { checkout, initiatePayment } = require('../controllers/order.controller')
const { protect } = require('../middleware/auth.middleware')

router.post('/checkout', protect, checkout)
router.post('/:orderId/pay', protect, initiatePayment)

module.exports = router