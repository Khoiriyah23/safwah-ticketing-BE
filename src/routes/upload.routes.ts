import { Router } from 'express'
import multer from 'multer'
import { protect } from '../middleware/auth.middleware'
import { uploadEventImage } from '../controllers/upload.controller'

const router = Router()

// Memory storage — the file never touches disk, it's streamed straight
// to Cloudinary from the buffer. 5MB cap keeps this reasonable for a
// cover image or logo without needing a separate compression step.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
})

router.post('/image', protect, upload.single('image'), uploadEventImage)

export default router