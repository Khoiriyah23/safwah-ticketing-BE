import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// Tracks one CSV-upload batch of bulk-issued tickets (e.g. an organizer
// uploading 2,000 names to generate QR codes they'll send themselves via
// email/WhatsApp, with no attendee platform account or self-claim involved).
// Processing happens in a background job since 2,000 QR generations + a
// zip build is too slow to do inside a single HTTP request.
export type TicketBatchStatus = 'processing' | 'completed' | 'failed'

export interface ISkippedRow {
  row: number
  reason: string
}

export interface ITicketBatch {
  event: Types.ObjectId
  organizer: Types.ObjectId
  status: TicketBatchStatus
  totalRows: number
  ticketsCreated: number
  skippedRows: ISkippedRow[]
  zipUrl: string | null
  errorMessage: string | null
  createdAt: Date
  updatedAt: Date
}

export type TicketBatchDocument = HydratedDocument<ITicketBatch>

type TicketBatchModel = Model<ITicketBatch>

const ticketBatchSchema = new Schema<ITicketBatch, TicketBatchModel>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    organizer: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: ['processing', 'completed', 'failed'],
      default: 'processing',
    },
    totalRows: {
      type: Number,
      default: 0,
    },
    ticketsCreated: {
      type: Number,
      default: 0,
    },
    skippedRows: {
      type: [
        {
          row: Number,
          reason: String,
        },
      ],
      default: [],
    },
    zipUrl: {
      type: String,
      default: null,
    },
    errorMessage: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
)

ticketBatchSchema.index({ event: 1 })
ticketBatchSchema.index({ organizer: 1 })

const TicketBatch = model<ITicketBatch, TicketBatchModel>('TicketBatch', ticketBatchSchema)

export default TicketBatch
