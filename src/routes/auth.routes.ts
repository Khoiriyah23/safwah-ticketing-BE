import { Router } from 'express'
import { register, login, getMe, setPassword, verifyEmail, resendVerification } from '../controllers/auth.controller'
import { protect } from '../middleware/auth.middleware'

const router = Router()

router.post('/register', register)
router.post('/login', login)
router.post('/set-password', setPassword)
router.post('/verify-email', verifyEmail)
router.post('/resend-verification', protect, resendVerification)
router.get('/me', protect, getMe)

export default router
