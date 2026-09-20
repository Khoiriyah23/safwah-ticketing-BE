import { Resend } from 'resend'
import { env } from '../config/env'
import type { OrderDocument } from '../models/Order'
import type { TicketDocument } from '../models/Ticket'

const resend = new Resend(env.resendApiKey)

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
  const res = await fetch('https://api.useplunk.com/v1/send', {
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

interface EmailAttachment {
  filename: string
  content: Buffer
  contentId: string
}

export interface SendTicketEmailParams {
  order: OrderDocument | null // paid tickets only — null for invitation tickets
  tickets: TicketDocument[] // already have qrCodeUrl as a base64 data URL
}

/**
 * Sends one email containing all tickets for either a paid Order or a
 * free Invitation Event RSVP. Each ticket's QR code is embedded as an
 * inline image using a content-id (cid) reference, since most email
 * clients block remote images by default but allow inline attachments.
 */
export const sendTicketEmail = async ({ order, tickets }: SendTicketEmailParams) => {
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
  const attachments: EmailAttachment[] = []
  const ticketBlocksHtml = tickets
    .map((ticket, index) => {
      const cid = `qrcode${index}@safwah`

      if (!ticket.qrCodeUrl) {
        throw new Error(`Ticket ${ticket.ticketCode} has no QR code generated yet`)
      }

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
    from: env.emailFrom, // e.g. "Safwah Ticketing <noreply@safwahtickets.com>"
    to: buyer.email,
    subject: isFree
      ? `Your invitation to ${event.title}`
      : `Your ticket${tickets.length > 1 ? 's' : ''} for ${event.title}`,
    html,
    attachments, // cid references above resolve to these inline attachments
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

export const sendApplicationApprovedEmail = async ({
  applicant,
  event,
  eventType,
}: {
  applicant: { fullName: string; email: string }
  event: { title: string; identifier: string }
  eventType: 'paid' | 'invitation'
}) => {
  const eventUrl = `${env.frontendUrl}/events/${event.identifier}`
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