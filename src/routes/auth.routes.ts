import { Router } from 'express'
import { register, login, getMe, setPassword, verifyEmail, resendVerification, forgotPassword, guestAccount, sendVerificationCode, verifyCode, createPassword, loginWithCode } from '../controllers/auth.controller'
import { protect } from '../middleware/auth.middleware'
const router = Router()
router.post('/register', register)
router.post('/login', login)
router.post('/guest', guestAccount)
router.post('/send-code', protect, sendVerificationCode)
router.post('/verify-code', protect, verifyCode)
router.post('/create-password', protect, createPassword)
router.post('/login-code', loginWithCode)
router.post('/set-password', setPassword)
router.post('/forgot-password', forgotPassword)
router.post('/verify-email', verifyEmail)
router.post('/resend-verification', protect, resendVerification)
router.get('/me', protect, getMe)
export default router