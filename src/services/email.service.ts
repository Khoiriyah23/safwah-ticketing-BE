import { Resend } from 'resend'
import { env } from '../config/env'
import { uploadTicketQr } from './upload.service'
import { renderTicketImage } from './ticketImage.service'
import type { OrderDocument } from '../models/Order'
import type { TicketDocument } from '../models/Ticket'
import OnlineAdmission from '../models/OnlineAdmission'

const resend = new Resend(env.resendApiKey)
const noncriticalEmailsEnabled = process.env.EMAIL_NONCRITICAL_ENABLED === 'true'

/**
 * Formats kobo into a readable Naira string, e.g. 500000 -> "₦5,000"
 */
const formatNaira = (kobo: number): string => {
  const naira = kobo / 100
  return `₦${naira.toLocaleString('en-NG')}`
}

// EMAIL_FROM is stored as "Name <email>" for Resend, but Plunk's API wants
// the display name and address as two separate fields.
const parseFromAddress = (from: string): { name?: string; email: string } => {
  const match = from.match(/^(.*)<(.+)>$/)
  if (!match) return { email: from.trim() }
  return { name: match[1].trim().replace(/^"|"$/g, ''), email: match[2].trim() }
}

const sendViaPlunk = async (params: { to: string; subject: string; html: string }): Promise<void> => {
  if (!env.plunkApiKey) {
    throw new Error('PLUNK_API_KEY is not set — cannot fall back')
  }
  const { name, email } = parseFromAddress(env.emailFrom)
  const res = await fetch('https://next-api.useplunk.com/v1/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.plunkApiKey}`,
    },
    body: JSON.stringify({
      to: params.to,
      subject: params.subject,
      body: params.html,
      from: email,
      name,
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Plunk send failed (${res.status}): ${text}`)
  }
}

// Shared send path for every email EXCEPT sendTicketEmail (which uses
// Resend-specific inline cid attachments for the QR code image — falling
// that one back to Plunk needs its own attachment-format handling, not
// yet built). Tries Resend first; on ANY failure (quota, outage, etc.)
// falls back to Plunk once before giving up.
const sendTransactionalEmail = async (params: {
  to: string
  subject: string
  html: string
}): Promise<unknown> => {
  try {
    const { data, error } = await resend.emails.send({
      from: env.emailFrom,
      to: params.to,
      subject: params.subject,
      html: params.html,
    })
    if (error) throw new Error(error.message || 'Resend returned an error')
    return data
  } catch (resendError) {
    console.error('Resend send failed, falling back to Plunk:', resendError)
    try {
      await sendViaPlunk(params)
      return null
    } catch (plunkError) {
      console.error('Plunk fallback also failed:', plunkError)
      throw new Error('Failed to send email via both Resend and Plunk')
    }
  }
}

export interface SendTicketEmailParams {
  order: OrderDocument | null // paid tickets only — null for invitation tickets
  tickets: TicketDocument[] // already have qrCodeUrl as a base64 data URL
  postPurchaseUrl?: string | null // organizer's after-booking link, shown as a button
}

/**
 * Sends one email containing all tickets for either a paid Order or a
 * free Invitation Event RSVP. Each ticket's QR code is embedded as an
 * inline image using a content-id (cid) reference, since most email
 * clients block remote images by default but allow inline attachments.
 */
export const sendTicketEmail = async ({ order, tickets, postPurchaseUrl }: SendTicketEmailParams) => {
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

  // Each ticket's QR code is embedded directly as a base64 data URI rather
  // than a provider-specific inline attachment (Resend's cid mechanism) —
  // this renders identically regardless of which provider actually sends
  // the email (Resend or the Plunk fallback), instead of only working on
  // whichever provider's attachment format it was built for.
  // Gmail blocks base64 images, so host each QR on Cloudinary and use the
  // https link. If an upload fails we fall back to the inline image so the
  // email still sends.
  const qrUrls = await Promise.all(
    tickets.map(async (ticket) => {
      if (!ticket.qrCodeUrl) return ticket.qrCodeUrl
      try {
        return await uploadTicketQr(ticket.ticketCode, ticket.qrCodeUrl)
      } catch (err) {
        console.error(`QR upload failed for ticket ${ticket.ticketCode}, using inline image`, err)
        return ticket.qrCodeUrl
      }
    })
  )

  // Branded ticket image per ticket. Any failure returns null so that ticket
  // falls back to the plain QR block below and the email still sends.
  // Online events admit people with per-seat access codes rather than a QR an
  // usher scans. Admission rows exist only for online events, so finding any
  // here is what identifies this as an online ticket — callers don't have to
  // tell us, and the physical path is untouched.
  const admissions = await OnlineAdmission.find({
    ticket: { $in: tickets.map((t) => t._id) },
  })
    .select('+accessToken')
    .sort({ seatIndex: 1 })

  const seatsByTicket = new Map<string, typeof admissions>()
  for (const seat of admissions) {
    const key = seat.ticket.toString()
    const list = seatsByTicket.get(key) ?? []
    list.push(seat)
    seatsByTicket.set(key, list)
  }

  const cardUrls = await Promise.all(
    tickets.map((ticket) => {
      // An online ticket never shows this image, so rendering one is pure
      // waste — and it's waste per ticket, which adds up fast on a big event.
      if (seatsByTicket.has(ticket._id.toString())) return Promise.resolve(null)

      return renderTicketImage(ticket).catch((err) => {
        console.error(`Ticket image failed for ${ticket.ticketCode}, using plain QR block`, err)
        return null
      })
    })
  )

  const ticketBlocksHtml = tickets
    .map((ticket, i) => {
      const seats = seatsByTicket.get(ticket._id.toString()) ?? []

      if (seats.length > 0) {
        const seatRows = seats
          .map((seat) => {
            const joinUrl = `${env.frontendUrl}/live/${ticket.event}?t=${seat.accessToken}`
            return `
              <div style="border:1px solid #e2e2e2; border-radius:10px; padding:16px; margin-bottom:12px; text-align:center; font-family:Arial,sans-serif;">
                <p style="margin:0 0 4px; font-size:13px; color:#666;">Access code${seats.length > 1 ? ` — seat ${seat.seatIndex} of ${seats.length}` : ''}</p>
                <p style="margin:0 0 14px; font-size:26px; font-weight:bold; letter-spacing:3px; color:#1a1a1a;">${seat.accessCode}</p>
                <a href="${joinUrl}" style="display:inline-block; background:#1a1a1a; color:#ffffff; text-decoration:none; padding:12px 22px; border-radius:8px; font-size:14px;">Join the meeting</a>
              </div>
            `
          })
          .join('')

        return `
          <div style="margin-bottom:16px;">
            ${seatRows}
            <p style="margin:0; font-size:12px; color:#999; text-align:center;">
              ${seats.length > 1 ? 'Each code admits one person — share the extras with your group.' : 'This code admits one person and is tied to your email address.'}
            </p>
          </div>
        `
      }

      if (!ticket.qrCodeUrl) {
        throw new Error(`Ticket ${ticket.ticketCode} has no QR code generated yet`)
      }

      if (cardUrls[i]) {
        return `
          <div style="background:#f4f3ee; border-radius:12px; padding:16px; margin-bottom:16px; text-align:center;">
            <img src="${cardUrls[i]}" alt="Ticket for ${event.title}" width="360" style="width:100%; max-width:360px; height:auto; border:0; display:block; margin:0 auto;" />
          </div>
        `
      }

      return `
        <div style="border:1px solid #e2e2e2; border-radius:10px; padding:20px; margin-bottom:16px; text-align:center; font-family:Arial,sans-serif;">
          <p style="margin:0 0 4px; font-size:14px; color:#666;">Ticket Type</p>
          <p style="margin:0 0 16px; font-size:18px; font-weight:bold; color:#1a1a1a;">${ticket.tierSnapshot.name}</p>
          <img src="${qrUrls[i]}" alt="Ticket QR Code" style="width:220px; height:220px;" />
          <p style="margin:16px 0 0; font-size:12px; color:#999; word-break:break-all;">${ticket.ticketCode}</p>
        </div>
      `
    })
    .join('')

  // Optional "Join the group" button (the organizer's WhatsApp group or similar link).
  const joinGroupHtml = postPurchaseUrl
    ? `<div style="text-align:center; margin:8px 0 20px;">
         <a href="${postPurchaseUrl.replace(/"/g, '%22')}" style="display:inline-block; background:#7444D9; color:#ffffff; text-decoration:none; font-weight:bold; padding:12px 24px; border-radius:8px;">Join the group</a>
         <p style="margin:8px 0 0; font-size:12px; color:#999;">Link from the event organizer</p>
       </div>`
    : ''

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

        ${joinGroupHtml}

        <div style="margin-top:20px; padding-top:16px; border-top:1px solid #eee; font-size:14px; color:#666;">
          ${footerText}
        </div>
      </div>

      <p style="text-align:center; font-size:12px; color:#999; margin-top:20px;">
        This is an automated message from Safwah Ticketing.
      </p>
    </div>
  `

  return sendTransactionalEmail({
    to: buyer.email,
    subject: isFree
      ? `Your invitation to ${event.title}`
      : `Your ticket${tickets.length > 1 ? 's' : ''} for ${event.title}`,
    html,
  })
}

// ---------------------------------------------------------------------
// Organizer lifecycle emails: event created, tier sales window events.
// These share one visual shell so all four (and sendTicketEmail's buyer
// email) stay visually consistent without duplicating markup per email.
// ---------------------------------------------------------------------

const renderOrganizerEmailShell = (organizerName: string, bodyHtml: string): string => `
  <div style="max-width:600px; margin:0 auto; font-family:Arial,sans-serif; color:#1a1a1a;">
    <div style="background:#0f1f3d; padding:24px; border-radius:10px 10px 0 0; text-align:center;">
      <h1 style="color:#fff; margin:0; font-size:22px;">Safwah Ticketing</h1>
    </div>
    <div style="border:1px solid #e2e2e2; border-top:none; padding:24px; border-radius:0 0 10px 10px;">
      <p style="font-size:16px;">Hi ${organizerName},</p>
      ${bodyHtml}
    </div>
    <p style="text-align:center; font-size:12px; color:#999; margin-top:20px;">
      This is an automated message from Safwah Ticketing.
    </p>
  </div>
`

const formatEventDate = (date: Date): string =>
  new Date(date).toLocaleString('en-NG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

interface OrganizerRecipient {
  fullName: string
  email: string
}

interface EventSummary {
  title: string
  startDate: Date
  _id: unknown
}

interface TierSummary {
  name: string
  price: number
}

export const sendEventCreatedEmail = async ({
  organizer,
  event,
}: {
  organizer: OrganizerRecipient
  event: EventSummary
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;">Your event has been created as a draft.</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="margin:0 0 20px; color:#444;">${formatEventDate(event.startDate)}</p>
    <p style="font-size:14px; color:#666;">Next step: add your ticket tiers, then publish the event to make it visible to the public.</p>
  `
  return sendTransactionalEmail({
    to: organizer.email,
    subject: `Your event "${event.title}" was created`,
    html: renderOrganizerEmailShell(organizer.fullName, body),
  })
}

export const sendSalesStartedEmail = async ({
  organizer,
  event,
  tier,
}: {
  organizer: OrganizerRecipient
  event: EventSummary
  tier: TierSummary
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;"><strong>${tier.name}</strong> ticket sales just went live for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="margin:0 0 20px; color:#444;">${formatEventDate(event.startDate)}</p>
    <p style="font-size:14px; color:#666;">Buyers can now purchase this tier.</p>
  `
  return sendTransactionalEmail({
    to: organizer.email,
    subject: `${tier.name} tickets are now on sale — ${event.title}`,
    html: renderOrganizerEmailShell(organizer.fullName, body),
  })
}

export const sendEarlyBirdEndedEmail = async ({
  organizer,
  event,
  tier,
}: {
  organizer: OrganizerRecipient
  event: EventSummary
  tier: TierSummary
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;">Your <strong>${tier.name}</strong> early-bird window has closed for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="margin:0 0 20px; color:#444;">${formatEventDate(event.startDate)}</p>
    <p style="font-size:14px; color:#666;">Buyers will now see your standard-priced tiers instead.</p>
  `
  return sendTransactionalEmail({
    to: organizer.email,
    subject: `Early-bird pricing ended — ${event.title}`,
    html: renderOrganizerEmailShell(organizer.fullName, body),
  })
}

export const sendSalesEndedEmail = async ({
  organizer,
  event,
  tier,
}: {
  organizer: OrganizerRecipient
  event: EventSummary
  tier: TierSummary
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;"><strong>${tier.name}</strong> ticket sales have closed for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="margin:0 0 20px; color:#444;">${formatEventDate(event.startDate)}</p>
    <p style="font-size:14px; color:#666;">No further purchases can be made for this tier.</p>
  `
  return sendTransactionalEmail({
    to: organizer.email,
    subject: `${tier.name} ticket sales have ended — ${event.title}`,
    html: renderOrganizerEmailShell(organizer.fullName, body),
  })
}

export const sendWelcomeEmail = async ({
  user,
}: {
  user: { fullName: string; email: string }
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;">Thanks for signing up — we're glad to have you.</p>
    <p style="font-size:14px; color:#666;">Whether you're here to discover events or host your own, Safwah Ticketing makes it simple to buy, sell, and manage tickets across Nigeria.</p>
  `
  return sendTransactionalEmail({
    to: user.email,
    subject: 'Welcome to Safwah Ticketing',
    html: renderOrganizerEmailShell(user.fullName, body),
  })
}

export const sendScannerInviteEmail = async ({
  scanner,
  event,
  eventId,
  setPasswordToken,
}: {
  scanner: { fullName: string; email: string }
  event: { title: string }
  eventId: string
  setPasswordToken: string
}) => {
  const setPasswordUrl = `${env.frontendUrl}/set-password?token=${setPasswordToken}&eventId=${eventId}`
  const body = `
    <p style="font-size:15px; color:#444;">You've been added as a ticket scanner for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="font-size:14px; color:#666; margin-bottom:20px;">Set your password to get started — you'll be able to scan and check in tickets at the door.</p>
    <p style="font-size:13px; color:#666; margin-bottom:20px;">Next time, just log in at ${env.frontendUrl} and open <strong>Scan Tickets</strong> from the menu. You will not need this email again.</p>
    <a href="${setPasswordUrl}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px;">Set Your Password</a>
    <p style="font-size:12px; color:#999; margin-top:20px;">This link expires in 7 days.</p>
  `
  return sendTransactionalEmail({
    to: scanner.email,
    subject: `You've been added as a scanner for ${event.title}`,
    html: renderOrganizerEmailShell(scanner.fullName, body),
  })
}

export const sendScannerAddedEmail = async ({
  scanner,
  event,
  eventId,
}: {
  scanner: { fullName: string; email: string }
  event: { title: string }
  eventId: string
}) => {
  const scanUrl = `${env.frontendUrl}/organizer/scan/${eventId}`
  const body = `
    <p style="font-size:15px; color:#444;">You've been given scanner access for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="font-size:14px; color:#666; margin-bottom:20px;">Log in to your existing Safwah account, then use the button below to go straight to the scan page for this event.</p>
    <a href="${scanUrl}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px;">Go to Scan Page</a>
  `
  return sendTransactionalEmail({
    to: scanner.email,
    subject: `Scanner access granted — ${event.title}`,
    html: renderOrganizerEmailShell(scanner.fullName, body),
  })
}

export const sendApplicationReceivedEmail = async ({
  applicant,
  event,
}: {
  applicant: { fullName: string; email: string }
  event: { title: string }
}) => {
  if (!noncriticalEmailsEnabled) return null
  const body = `
    <p style="font-size:15px; color:#444;">Thanks for applying to:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="font-size:14px; color:#666;">The organizer will review your application and let you know once a decision has been made.</p>
  `
  return sendTransactionalEmail({
    to: applicant.email,
    subject: `Application received — ${event.title}`,
    html: renderOrganizerEmailShell(applicant.fullName, body),
  })
}

/**
 * Tells the team money arrived that could not be turned into a ticket.
 *
 * Deliberately not behind noncriticalEmailsEnabled: this one means a buyer
 * is owed a refund, and silence costs far more than a duplicate alert.
 */
export const sendRefundDueAlert = async ({
  orderId,
  amount,
  reference,
  buyerEmail,
  reason,
}: {
  orderId: string
  amount: number
  reference?: string
  buyerEmail?: string
  reason: string
}) => {
  const body = `
    <p style="font-size:15px; color:#444;">A payment was received that could not be fulfilled.</p>
    <p style="font-size:14px; color:#666; line-height:1.8;">
      <strong>Order:</strong> ${orderId}<br/>
      <strong>Amount:</strong> &#8358;${(amount / 100).toLocaleString('en-NG')}<br/>
      <strong>Paystack reference:</strong> ${reference ?? 'none recorded'}<br/>
      <strong>Buyer:</strong> ${buyerEmail ?? 'unknown'}<br/>
      <strong>Reason:</strong> ${reason}
    </p>
    <p style="font-size:14px; color:#666;">This buyer is owed their money back. Refund it in the Paystack dashboard, then set the order to <code>refunded</code>.</p>
  `
  return sendTransactionalEmail({
    to: env.adminEmail,
    subject: `Refund due — order ${orderId}`,
    html: renderOrganizerEmailShell('Safwah', body),
  })
}

const escapeEmailText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Sent the moment a paid event goes live with a payout account Paystack has
 * not verified.
 *
 * The organizer is never held up — they publish and sell. But Paystack holds
 * an unverified subaccount's share instead of paying it, so this is the
 * window where verifying them costs nothing. Miss it and the first anyone
 * knows is an organizer asking where his money is, which is how December
 * 2026 went for three days.
 */
export const sendPayoutUnverifiedAlert = async ({
  organizerName,
  organizerEmail,
  eventTitle,
  subaccountCode,
}: {
  organizerName: string
  organizerEmail: string
  eventTitle: string
  subaccountCode: string | null
}) => {
  const body = `
    <p style="font-size:15px; color:#444;">A paid event just went live, and Paystack has not verified the organizer's payout account.</p>
    <p style="font-size:14px; color:#666; line-height:1.8;">
      <strong>Organizer:</strong> ${escapeEmailText(organizerName)}<br/>
      <strong>Email:</strong> ${escapeEmailText(organizerEmail)}<br/>
      <strong>Event:</strong> ${escapeEmailText(eventTitle)}<br/>
      <strong>Subaccount:</strong> ${escapeEmailText(subaccountCode ?? 'none on file')}
    </p>
    <p style="font-size:14px; color:#666;">Tickets can sell now, but Paystack will hold this organizer's share rather than pay it. Open Paystack &rarr; Subaccounts, run <strong>Verify Subaccounts</strong>, then press <strong>Re-check payouts</strong> in the Safwah admin.</p>
  `
  return sendTransactionalEmail({
    to: env.adminEmail,
    subject: `Verify payout account — ${organizerName}`,
    html: renderOrganizerEmailShell('Safwah', body),
  })
}

const merchEmailButton = (url: string, label: string): string =>
  `<a href="${url}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px;">${label}</a>`

export const sendMerchOrderConfirmedEmail = async ({
  buyer,
  eventTitle,
  items,
  totalKobo,
  fulfillmentMode,
  pickupCode,
  ordersUrl,
}: {
  buyer: { fullName: string; email: string }
  eventTitle: string
  items: { itemName: string; variantLabel?: string; quantity: number }[]
  totalKobo: number
  fulfillmentMode: 'pickup' | 'ship'
  pickupCode: string
  ordersUrl: string
}) => {
  const lines = items
    .map(
      (i) =>
        `<li style="margin:4px 0;">${i.quantity}× ${escapeEmailText(i.itemName)}${i.variantLabel ? ` (${escapeEmailText(i.variantLabel)})` : ''}</li>`
    )
    .join('')
  const next =
    fulfillmentMode === 'pickup'
      ? `<p style="font-size:14px; color:#666; margin:20px 0 6px;">Show this order code at the event to collect your items:</p>
         <p style="font-size:28px; font-weight:bold; letter-spacing:4px; margin:0 0 20px; color:#0f1f3d;">${pickupCode}</p>`
      : `<p style="font-size:14px; color:#666; margin:20px 0;">The organizer will ship your order. We'll email you the tracking details as soon as it's on its way.</p>`
  const body = `
    <p style="font-size:15px; color:#444;">Thanks — your order for <strong>${escapeEmailText(eventTitle)}</strong> is confirmed.</p>
    <ul style="font-size:14px; color:#444; padding-left:18px;">${lines}</ul>
    <p style="font-size:14px; color:#444; margin:12px 0 0;">Total paid: <strong>${formatNaira(totalKobo)}</strong></p>
    ${next}
    ${merchEmailButton(ordersUrl, 'View My Orders')}
  `
  return sendTransactionalEmail({
    to: buyer.email,
    subject: `Order confirmed — ${eventTitle}`,
    html: renderOrganizerEmailShell(buyer.fullName, body),
  })
}

export const sendMerchOrderShippedEmail = async ({
  buyer,
  eventTitle,
  trackingNumber,
  ordersUrl,
}: {
  buyer: { fullName: string; email: string }
  eventTitle: string
  trackingNumber: string | null
  ordersUrl: string
}) => {
  const tracking = trackingNumber
    ? `<p style="font-size:14px; color:#444; margin:16px 0;">Tracking number: <strong>${escapeEmailText(trackingNumber)}</strong></p>`
    : `<p style="font-size:14px; color:#666; margin:16px 0;">The organizer didn't add a tracking number, but you can check your order status any time.</p>`
  const body = `
    <p style="font-size:15px; color:#444;">Good news — your order for <strong>${escapeEmailText(eventTitle)}</strong> is on its way.</p>
    ${tracking}
    ${merchEmailButton(ordersUrl, 'Track My Order')}
  `
  return sendTransactionalEmail({
    to: buyer.email,
    subject: `Your order has shipped — ${eventTitle}`,
    html: renderOrganizerEmailShell(buyer.fullName, body),
  })
}

export const sendMerchOrderCompletedEmail = async ({
  buyer,
  eventTitle,
  fulfillmentMode,
  ordersUrl,
}: {
  buyer: { fullName: string; email: string }
  eventTitle: string
  fulfillmentMode: 'pickup' | 'ship'
  ordersUrl: string
}) => {
  const delivered = fulfillmentMode === 'ship'
  const body = `
    <p style="font-size:15px; color:#444;">${
      delivered
        ? `Your order for <strong>${escapeEmailText(eventTitle)}</strong> has been delivered.`
        : `Your order for <strong>${escapeEmailText(eventTitle)}</strong> has been picked up.`
    }</p>
    <p style="font-size:14px; color:#666; margin:16px 0 20px;">Thank you for supporting the event. If something isn't right, reply to this email and we'll help.</p>
    ${merchEmailButton(ordersUrl, 'View My Orders')}
  `
  return sendTransactionalEmail({
    to: buyer.email,
    subject: delivered ? `Your order was delivered — ${eventTitle}` : `Order picked up — ${eventTitle}`,
    html: renderOrganizerEmailShell(buyer.fullName, body),
  })
}

export const sendMerchDeliveryReminderEmail = async ({
  organizer,
  eventTitle,
  count,
  ordersUrl,
}: {
  organizer: { fullName: string; email: string }
  eventTitle: string
  count: number
  ordersUrl: string
}) => {
  const orders = count === 1 ? '1 shop order' : `${count} shop orders`
  const body = `
    <p style="font-size:15px; color:#444;">${orders} for <strong>${escapeEmailText(eventTitle)}</strong> ${count === 1 ? 'was' : 'were'} marked as shipped more than 7 days ago and ${count === 1 ? "isn't" : "aren't"} marked as delivered yet.</p>
    <p style="font-size:14px; color:#666; margin:16px 0 20px;">If your buyers have received their items, please mark ${count === 1 ? 'it' : 'them'} as delivered so they see the final status. Buyers can also confirm receipt themselves from their My Orders page.</p>
    ${merchEmailButton(ordersUrl, 'Open Shop Orders')}
  `
  return sendTransactionalEmail({
    to: organizer.email,
    subject: `Shop orders waiting to be marked delivered — ${eventTitle}`,
    html: renderOrganizerEmailShell(organizer.fullName, body),
  })
}

export const sendApplicationApprovedEmail = async ({
  applicant,
  event,
  eventType,
  magicToken,
}: {
  applicant: { fullName: string; email: string }
  event: { title: string; identifier: string }
  eventType: 'paid' | 'invitation'
  // Signs the applicant in when they open the link. Without it, tapping this
  // button from Gmail or WhatsApp opens a browser with no session, and they
  // are shown the application form they already filled in.
  magicToken?: string
}) => {
  const eventUrl = `${env.frontendUrl}/events/${event.identifier}${
    magicToken ? `?auth=${encodeURIComponent(magicToken)}` : ''
  }`
  const ctaLabel = eventType === 'invitation' ? 'Claim Your Ticket' : 'Get Your Ticket'
  const body = `
    <p style="font-size:15px; color:#444;">Good news — you've been approved for:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="font-size:14px; color:#666; margin-bottom:20px;">You can now ${eventType === 'invitation' ? 'claim your free ticket' : 'purchase your ticket'} below.</p>
    <a href="${eventUrl}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px;">${ctaLabel}</a>
  `
  return sendTransactionalEmail({
    to: applicant.email,
    subject: `You're approved — ${event.title}`,
    html: renderOrganizerEmailShell(applicant.fullName, body),
  })
}

export const sendApplicationRejectedEmail = async ({
  applicant,
  event,
}: {
  applicant: { fullName: string; email: string }
  event: { title: string }
}) => {
  const body = `
    <p style="font-size:15px; color:#444;">Thank you for your interest in:</p>
    <h2 style="font-size:20px; margin:20px 0 6px;">${event.title}</h2>
    <p style="font-size:14px; color:#666;">After review, we're unable to offer you a spot for this event at this time.</p>
  `
  return sendTransactionalEmail({
    to: applicant.email,
    subject: `Update on your application — ${event.title}`,
    html: renderOrganizerEmailShell(applicant.fullName, body),
  })
}

export const sendVerificationEmail = async ({
  user,
  token,
}: {
  user: { fullName: string; email: string }
  token: string
}) => {
  const verifyUrl = `${env.frontendUrl}/verify-email?token=${token}`
  const body = `
    <p style="font-size:15px; color:#444;">One last step — confirm your email address to unlock buying tickets and hosting events.</p>
    <a href="${verifyUrl}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px; margin-top:12px;">Verify Email Address</a>
    <p style="font-size:12px; color:#999; margin-top:20px;">This link expires in 24 hours. If you didn't create a Safwah account, you can ignore this email.</p>
  `
  return sendTransactionalEmail({
    to: user.email,
    subject: 'Verify your email — Safwah Ticketing',
    html: renderOrganizerEmailShell(user.fullName, body),
  })
}


export const sendVerificationCodeEmail = async ({
  user,
  code,
}: {
  user: { fullName: string; email: string }
  code: string
}) => {
  const body = `
    <p style="font-size:15px; color:#444;">Your Safwah Ticketing confirmation code is:</p>
    <p style="font-size:32px; font-weight:700; letter-spacing:8px; color:#0f1f3d; margin:16px 0;">${code}</p>
    <p style="font-size:12px; color:#999; margin-top:20px;">This code expires in 10 minutes. If you didn't request it, you can ignore this email.</p>
  `
  return sendTransactionalEmail({
    to: user.email,
    subject: `${code} is your Safwah Ticketing code`,
    html: renderOrganizerEmailShell(user.fullName, body),
  })
}

export const sendPasswordResetEmail = async ({
  user,
  token,
}: {
  user: { fullName: string; email: string }
  token: string
}) => {
  const resetUrl = `${env.frontendUrl}/set-password?token=${token}&mode=reset`
  const body = `
    <p style="font-size:15px; color:#444;">We received a request to reset your Safwah Ticketing password.</p>
    <a href="${resetUrl}" style="display:inline-block; background:#0f1f3d; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-size:14px; margin-top:12px;">Reset Password</a>
    <p style="font-size:12px; color:#999; margin-top:20px;">This link expires in 1 hour. If you didn't request this, you can safely ignore this email — your password will not be changed.</p>
  `
  return sendTransactionalEmail({
    to: user.email,
    subject: 'Reset your password — Safwah Ticketing',
    html: renderOrganizerEmailShell(user.fullName, body),
  })
}
