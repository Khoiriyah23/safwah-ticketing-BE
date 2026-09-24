import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'

// One row per (ticket, calendar day) — used only for multi-day check-in
// events. A ticket can have many Attendance rows over an event's run,
// unlike single-day events where the Ticket itself just gets marked "used".
export interface IAttendance {
  ticket: Types.ObjectId
  event: Types.ObjectId
  // Calendar day this check-in counts for, as a plain "YYYY-MM-DD" string
  // (not a Date) — avoids timezone ambiguity when comparing "is this the
  // same day as an earlier scan today".
  checkInDay: string
  sessionNumber: number
  checkedInAt: Date
  scannedBy: Types.ObjectId
}

export type AttendanceDocument = HydratedDocument<IAttendance>

type AttendanceModel = Model<IAttendance>

const attendanceSchema = new Schema<IAttendance, AttendanceModel>(
  {
    ticket: {
      type: Schema.Types.ObjectId,
      ref: 'Ticket',
      required: true,
    },
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    checkInDay: {
      type: String,
      required: true,
    },
    sessionNumber: {
      type: Number,
      required: true,
    },

    checkedInAt: {
      type: Date,
      default: Date.now,
    },
    scannedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
)

// One check-in per ticket per day per session — this IS the anti-duplicate-scan guard
// for multi-day events, enforced at the database level.
attendanceSchema.index({ ticket: 1, checkInDay: 1, sessionNumber: 1 }, { unique: true })
attendanceSchema.index({ event: 1, checkInDay: 1 })

const Attendance = model<IAttendance, AttendanceModel>('Attendance', attendanceSchema)

export default Attendance
