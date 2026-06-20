const express = require('express')
const router = express.Router()

const { checkIn, getMyTickets, getTicketByCode } = require('../controllers/ticket.controller')
const { protect } = require('../middleware/auth.middleware')

// Buyer routes
router.get('/my-tickets', protect, getMyTickets)
router.get('/:ticketCode', protect, getTicketByCode)

// Organizer/staff check-in route
router.post('/check-in', protect, checkIn)

module.exports = router