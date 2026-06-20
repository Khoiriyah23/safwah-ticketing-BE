const QRCode = require('qrcode')

/**
 * Generates a QR code as a base64 data URL for a given ticket code.
 * We encode just the ticketCode itself (a UUID) — the check-in scanner
 * sends this code to our backend, which looks up the real ticket record.
 * We deliberately do NOT encode buyer/event details directly in the QR,
 * since that data could change and the database is always the source of truth.
 */
const generateQrCode = async (ticketCode) => {
  const dataUrl = await QRCode.toDataURL(ticketCode, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 400,
  })
  return dataUrl // e.g. "data:image/png;base64,iVBORw0KG..."
}

module.exports = { generateQrCode }