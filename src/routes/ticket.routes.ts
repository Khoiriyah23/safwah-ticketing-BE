import { Router } from 'express'
import { checkIn, getMyTickets, getTicketByCode } from '../controllers/ticket.controller'
import { protect } from '../middleware/auth.middleware'

const router = Router()

// Buyer routes
router.get('/my-tickets', protect, getMyTickets)
router.get('/:ticketCode', protect, getTicketByCode)

// Organizer/staff check-in route
router.post('/check-in', protect, checkIn)

export default router
