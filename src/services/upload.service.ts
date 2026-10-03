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
  folder: 'event-covers' | 'organizer-logos' | 'merch-images'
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
/**
 * Hosts a ticket's QR code (base64 data URL) on Cloudinary and returns an
 * https URL. Gmail blocks base64 images in emails, so emails must use this.
 * public_id = ticketCode with overwrite, so re-sending never creates duplicates.
 */
export const uploadTicketQr = async (ticketCode: string, dataUrl: string): Promise<string> => {
  if (!dataUrl.startsWith('data:image/')) return dataUrl
  const result = await cloudinary.uploader.upload(dataUrl, {
    folder: 'safwah/ticket-qr',
    public_id: ticketCode,
    overwrite: true,
    resource_type: 'image',
  })
  return result.secure_url
}

/**
 * Uploads an arbitrary binary file (e.g. a zip of bulk-issued ticket QR
 * codes) to Cloudinary as a raw resource and returns its public URL.
 */
export const uploadRawFile = (buffer: Buffer, folder: string, filename: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      { folder: `safwah/${folder}`, resource_type: 'raw', public_id: filename },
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
