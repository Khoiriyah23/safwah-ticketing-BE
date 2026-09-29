import type { RequestHandler } from 'express'
import { uploadImage } from '../services/upload.service'

interface UploadQuery {
  folder?: 'event-covers' | 'organizer-logos' | 'merch-images'
}

// @route   POST /api/uploads/image
// @desc    Uploads a single image file (multipart/form-data, field name
//          "image") to Cloudinary and returns its hosted URL.
// Requires: protect middleware (req.user must exist)
export const uploadEventImage: RequestHandler<unknown, unknown, unknown, UploadQuery> = async (
  req,
  res,
  next
) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file was provided' })
    }

    const folder =
      req.query.folder === 'organizer-logos' || req.query.folder === 'merch-images'
        ? req.query.folder
        : 'event-covers'
    const url = await uploadImage(req.file.buffer, folder)

    res.status(200).json({ success: true, url })
  } catch (error) {
    next(error)
  }
}