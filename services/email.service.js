const { Resend } = require('resend')

const resend = new Resend(process.env.RESEND_API_KEY)

/**
 * Formats kobo into a readable Naira string, e.g. 500000 -> "₦5,000"
 */
const formatNaira = (kobo) => {
  const naira = kobo / 100
  return `₦${naira.toLocaleString('en-NG')}`
}

/**
 * Sends one email containing all tickets for either a paid Order or a
 * free Invitation Event RSVP. Each ticket's QR code is embedded as an
 * inline image using a content-id (cid) reference, since most email
 * clients block remote images by default but allow inline attachments.
 *
 * tickets: array of Ticket documents (already has qrCodeUrl as a base64 data URL)
 * order: the Order document (paid tickets only — omit/pass null for invitation tickets)
 */
const sendTicketEmail = async ({ order, tickets }) => {
  if (!tickets || tickets.length === 0) {
    throw new Error('Cannot send ticket email with no tickets')
  }

  const firstTicket = tickets[0]
  const event = firstTicket.eventSnapshot
  const buyer = firstTicket.buyerSnapshot
  const isFree = !order

  const eventDate = new Date(event.startDate).toLocaleString('en-NG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

  // Build one HTML block per ticket, each referencing its own embedded QR image
  const attachments = []
  const ticketBlocksHtml = tickets
    .map((ticket, index) => {
      const cid = `qrcode${index}@safwah`

      // Strip the "data:image/png;base64," prefix, then convert to a Buffer —
      // Resend's `content` field expects raw bytes (Buffer), not a base64
      // string with a separate encoding flag like Nodemailer used.
      const base64Data = ticket.qrCodeUrl.replace(/^data:image\/png;base64,/, '')
      const buffer = Buffer.from(base64Data, 'base64')

      attachments.push({
        filename: `ticket-${ticket.ticketCode}.png`,
        content: buffer,
        contentId: cid, // Resend's field is "contentId", not "cid"
      })

      return `
        <div style="border:1px solid #e2e2e2; border-radius:10px; padding:20px; margin-bottom:16px; text-align:center; font-family:Arial,sans-serif;">
          <p style="margin:0 0 4px; font-size:14px; color:#666;">Ticket Type</p>
          <p style="margin:0 0 16px; font-size:18px; font-weight:bold; color:#1a1a1a;">${ticket.tierSnapshot.name}</p>
          <img src="cid:${cid}" alt="Ticket QR Code" style="width:220px; height:220px;" />
          <p style="margin:16px 0 0; font-size:12px; color:#999; word-break:break-all;">${ticket.ticketCode}</p>
        </div>
      `
    })
    .join('')

  const introText = isFree
    ? `You're invited! Here ${tickets.length > 1 ? 'are your invitation codes' : 'is your invitation code'} for:`
    : `Your payment was successful. Here ${tickets.length > 1 ? 'are your tickets' : 'is your ticket'} for:`

  const footerText = isFree
    ? `<p style="margin:0;">You're attending as a guest of the host.</p>
       <p style="margin:8px 0 0;">Show the QR code at the entrance for check-in. Each code can only be scanned once.</p>`
    : `<p style="margin:0;">Order total: <strong>${formatNaira(order.totalAmount)}</strong></p>
       <p style="margin:8px 0 0;">Show the QR code at the entrance for check-in. Each code can only be scanned once.</p>`

  const html = `
    <div style="max-width:600px; margin:0 auto; font-family:Arial,sans-serif; color:#1a1a1a;">
      <div style="background:#0f1f3d; padding:24px; border-radius:10px 10px 0 0; text-align:center;">
        <h1 style="color:#fff; margin:0; font-size:22px;">Safwah Ticketing</h1>
      </div>

      <div style="border:1px solid #e2e2e2; border-top:none; padding:24px; border-radius:0 0 10px 10px;">
        <p style="font-size:16px;">Hi ${buyer.fullName},</p>
        <p style="font-size:15px; color:#444;">${introText}</p>

        <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
        <p style="margin:0 0 4px; color:#444;">${eventDate}</p>
        <p style="margin:0 0 20px; color:#444;">${event.venueName ? `${event.venueName}, ${event.city}` : 'Online Event'}</p>

        ${ticketBlocksHtml}

        <div style="margin-top:20px; padding-top:16px; border-top:1px solid #eee; font-size:14px; color:#666;">
          ${footerText}
        </div>
      </div>

      <p style="text-align:center; font-size:12px; color:#999; margin-top:20px;">
        This is an automated message from Safwah Ticketing.
      </p>
    </div>
  `

  const { data, error } = await resend.emails.send({
    from: process.env.EMAIL_FROM, // e.g. "Safwah Ticketing <noreply@safwahtickets.com>"
    to: buyer.email,
    subject: isFree
      ? `Your invitation to ${event.title}`
      : `Your ticket${tickets.length > 1 ? 's' : ''} for ${event.title}`,
    html,
    attachments, // Resend accepts { filename, content (base64 string) } directly — cid still works for inline embedding
  })

  if (error) {
    // Resend returns errors in the response rather than throwing, so we
    // convert it into a real thrown error here — this keeps the calling
    // code's try/catch (in the webhook / claimInvitation handlers)
    // working exactly the same way it did with Nodemailer.
    throw new Error(error.message || 'Failed to send email via Resend')
  }

  return data
}

module.exports = { sendTicketEmail }