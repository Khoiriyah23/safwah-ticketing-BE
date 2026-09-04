import { v2 as cloudinary } from 'cloudinary'
import { env } from '../config/env'

cloudinary.config({
  cloudinary_url: env.cloudinaryUrl,
})

/**
 * Uploads an image buffer to Cloudinary and returns its public URL.
 * Used for event cover images and organizer profile logos.
 */
export const uploadImage = (
  buffer: Buffer,
  folder: 'event-covers' | 'organizer-logos'
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      { folder: `safwah/${folder}` },
      (error, result) => {
        if (error || !result) {
          return reject(error || new Error('Cloudinary upload failed with no result'))
        }
        resolve(result.secure_url)
      }
    )
    uploadStream.end(buffer)
  })
}