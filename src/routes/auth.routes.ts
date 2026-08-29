import { Router } from 'express'
import { register, login, getMe, setPassword  } from '../controllers/auth.controller'
import { protect } from '../middleware/auth.middleware'

const router = Router()

router.post('/register', register)
router.post('/login', login)
router.post('/set-password', setPassword)
router.get('/me', protect, getMe)

export default router
