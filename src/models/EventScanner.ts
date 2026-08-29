import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// Join table: who's authorized to scan tickets for which events. Access is
// granted by HAVING a record here — not by role alone — so an existing
// buyer/organizer account can be authorized as a scanner for one event
// without losing their existing role or access elsewhere.
export interface IEventScanner {
  event: Types.ObjectId
  user: Types.ObjectId
  addedBy: Types.ObjectId // the organizer who granted access
  createdAt: Date
  updatedAt: Date
}

export type EventScannerDocument = HydratedDocument<IEventScanner>
type EventScannerModel = Model<IEventScanner>

const eventScannerSchema = new Schema<IEventScanner, EventScannerModel>(
  {
    event: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
)

// One authorization per (event, user) — inviting the same person twice for
// the same event is a no-op, not a duplicate row
eventScannerSchema.index({ event: 1, user: 1 }, { unique: true })

const EventScanner = model<IEventScanner, EventScannerModel>('EventScanner', eventScannerSchema)

export default EventScanner