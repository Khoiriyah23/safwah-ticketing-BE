import { ZipArchive } from 'archiver'
// archiver's types don't line up with a plain default import — this is
import { parse } from 'csv-parse/sync'
import Ticket from '../models/Ticket'
import Event, { type EventDocument } from '../models/Event'
import TicketBatch from '../models/TicketBatch'
import * as qrcodeService from '../services/qrcode.service'
import { uploadRawFile } from './upload.service'
import { createAdmissionsForTicket } from './onlineAdmission.service'
import { csvCell } from '../controllers/application.controller'

interface ParsedRow {
  fullName: string
  email: string
  phone?: string
}

// Accepts common header variants, case-insensitively, so the organizer
// doesn't need to match an exact column name in her spreadsheet tool.
const HEADER_ALIASES: Record<string, keyof ParsedRow> = {
  name: 'fullName',
  fullname: 'fullName',
  'full name': 'fullName',
  email: 'email',
  'e-mail': 'email',
  phone: 'phone',
  'phone number': 'phone',
  phonenumber: 'phone',
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Technical ceiling per upload (protects the server, not a business rule —
// the real limit is the organizer's purchased guest capacity).
const MAX_ROWS_PER_BATCH = 3000
// Persist progress every N tickets instead of after every single one.
const PROGRESS_SAVE_EVERY = 25

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase()
}

/**
 * Parses the organizer's CSV into valid rows + a list of skipped rows with
 * reasons, rather than rejecting the whole file over a few bad lines.
 */
export function parseAttendeeCsv(csvText: string): {
  rows: ParsedRow[]
  skipped: { row: number; reason: string }[]
} {
  const records: Record<string, string>[] = parse(csvText, {
    columns: (headerRow: string[]) =>
      headerRow.map((h) => HEADER_ALIASES[normalizeHeader(h)] ?? normalizeHeader(h)),
    skip_empty_lines: true,
    trim: true,
  })

  const rows: ParsedRow[] = []
  const skipped: { row: number; reason: string }[] = []
  const seenEmails = new Set<string>()

  records.forEach((record, i) => {
    const rowNumber = i + 2 // +1 for 0-index, +1 for the header row itself
    const fullName = (record.fullName ?? '').trim()
    const email = (record.email ?? '').trim().toLowerCase()
    const phone = (record.phone ?? '').trim() || undefined

    if (!fullName) {
      skipped.push({ row: rowNumber, reason: 'Missing name' })
      return
    }
    if (!email || !EMAIL_REGEX.test(email)) {
      skipped.push({ row: rowNumber, reason: 'Missing or invalid email' })
      return
    }
    if (seenEmails.has(email)) {
      skipped.push({ row: rowNumber, reason: `Duplicate email in file (${email})` })
      return
    }
    seenEmails.add(email)

    rows.push({ fullName, email, phone })
  })

  return { rows, skipped }
}

/**
 * Creates one Ticket per valid row — no User, no Order, same pattern as
 * an invitation-claim ticket but with buyer left null (the attendee never
 * touches the platform; the organizer distributes the QR herself).
 */
async function createBulkTicket(event: EventDocument, row: ParsedRow) {
  const ticket = await Ticket.create({
    event: event._id,
    buyer: null,
    ticketType: 'invitation',
    eventSnapshot: {
      title: event.title,
      startDate: event.startDate,
      endDate: event.endDate,
      venueName: event.venue?.name,
      venueAddress: event.venue?.address,
      city: event.venue?.city,
      coverImage: event.coverImage,
    },
    tierSnapshot: {
      name: 'Guest',
      price: 0,
      perks: [],
      groupSize: 1,
    },
    buyerSnapshot: {
      fullName: row.fullName,
      email: row.email,
      phone: row.phone,
    },
  })

  const qrCodeUrl = await qrcodeService.generateQrCode(ticket.ticketCode)
  ticket.qrCodeUrl = qrCodeUrl
  await ticket.save()

  // Online events: one admission row per seat. No-op for physical events.
  await createAdmissionsForTicket({
    eventId: event._id,
    isOnline: event.isOnline,
    ticketId: ticket._id,
    groupSize: ticket.tierSnapshot.groupSize,
    buyerEmail: row.email,
  })

  return ticket
}

// Excel ignores CSV quotes when guessing column types, so long digit strings
// lose leading zeros / show as 8.02E+09. Wrapping as ="..." forces text in
// Excel and Google Sheets. Used for the manifest's phone column only.
function manifestPhoneCell(phone: string): string {
  return /^\+?\d{6,}$/.test(phone) ? `"=""${phone}"""` : csvCell(phone)
}

// Sanitizes a name for safe use as a filename inside the zip.
function safeFilenamePart(s: string): string {
  return s.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'guest'
}

/**
 * The full batch job: parse CSV, create tickets, build a zip of QR images
 * named per attendee, upload it, and update the TicketBatch record as it
 * goes so the organizer can poll for progress.
 */
export async function processBulkTicketBatch(batchId: string, csvText: string): Promise<void> {
  const batch = await TicketBatch.findById(batchId)
  if (!batch) return

  // Tracked so a failed batch can be rolled back completely: tickets
  // deleted and reserved capacity released.
  let reservedSlots = 0
  const createdTicketIds: unknown[] = []

  try {
    const event = await Event.findById(batch.event)
    if (!event) throw new Error('Event not found')

    const { rows, skipped } = parseAttendeeCsv(csvText)
    batch.totalRows = rows.length + skipped.length
    batch.skippedRows = skipped
    await batch.save()

    if (rows.length === 0) {
      throw new Error('No valid attendees found in the CSV — check the Name and Email columns')
    }
    if (rows.length > MAX_ROWS_PER_BATCH) {
      throw new Error(
        `This list has ${rows.length} valid attendees; the maximum per upload is ${MAX_ROWS_PER_BATCH}. Split it into smaller files.`
      )
    }

    // Atomic capacity reservation — same philosophy as the RSVP claim:
    // check and increment in ONE database operation, all-or-nothing.
    const reserved = await Event.findOneAndUpdate(
      {
        _id: event._id,
        $expr: {
          $gte: [
            {
              $subtract: [
                { $add: ['$invitation.totalCapacity', '$invitation.bufferCapacity'] },
                '$invitation.claimedCount',
              ],
            },
            rows.length,
          ],
        },
      },
      { $inc: { 'invitation.claimedCount': rows.length } },
      { new: true }
    )

    if (!reserved) {
      const fresh = await Event.findById(event._id)
      const remaining = fresh
        ? Math.max(
            fresh.invitation.totalCapacity +
              fresh.invitation.bufferCapacity -
              fresh.invitation.claimedCount,
            0
          )
        : 0
      throw new Error(
        `Not enough guest capacity: this list has ${rows.length} valid attendees but only ${remaining} slots remain. Buy a guest package to add more, then upload again.`
      )
    }
    reservedSlots = rows.length

    const archive = new ZipArchive({ zlib: { level: 9 } })
    const chunks: Buffer[] = []
    archive.on('data', (chunk: Buffer) => chunks.push(chunk))

    const manifestLines = ['Name,Email,Phone,Ticket Code']

    for (const row of rows) {
      const ticket = await createBulkTicket(event, row)
      createdTicketIds.push(ticket._id)

      // qrCodeUrl is a data: URL (base64 PNG) — strip the prefix to get
      // raw image bytes for the zip entry.
      const base64 = (ticket.qrCodeUrl ?? '').split(',')[1] ?? ''
      const imageBuffer = Buffer.from(base64, 'base64')
      const filename = `${safeFilenamePart(row.fullName)}-${ticket.ticketCode.slice(0, 8)}.png`
      archive.append(imageBuffer, { name: filename })

      manifestLines.push(
        [
          csvCell(row.fullName),
          csvCell(row.email),
          manifestPhoneCell(row.phone ?? ''),
          csvCell(ticket.ticketCode),
        ].join(',')
      )

      batch.ticketsCreated += 1
      if (batch.ticketsCreated % PROGRESS_SAVE_EVERY === 0) await batch.save()
    }
    await batch.save()

    archive.append(manifestLines.join('\r\n'), { name: 'manifest.csv' })

    const finalizePromise = new Promise<void>((resolve, reject) => {
      archive.on('end', () => resolve())
      archive.on('error', reject)
    })
    await archive.finalize()
    await finalizePromise

    const zipBuffer = Buffer.concat(chunks)
    const zipUrl = await uploadRawFile(
      zipBuffer,
      'bulk-ticket-batches',
      `batch-${batch._id.toString()}.zip`
    )

    batch.zipUrl = zipUrl
    batch.status = 'completed'
    await batch.save()
    } catch (error) {
    // A failed batch must cost the organizer nothing: delete any tickets
    // already created and release the reserved capacity.
    try {
      if (createdTicketIds.length > 0) {
        await Ticket.deleteMany({ _id: { $in: createdTicketIds } })
      }
      if (reservedSlots > 0) {
        await Event.updateOne(
          { _id: batch.event },
          { $inc: { 'invitation.claimedCount': -reservedSlots } }
        )
      }
      batch.ticketsCreated = 0
    } catch (rollbackError) {
      console.error('Bulk ticket rollback failed:', rollbackError)
    }
    batch.status = 'failed'
    batch.errorMessage = error instanceof Error ? error.message : 'Unknown error'
    await batch.save()
    throw error
  }
}
