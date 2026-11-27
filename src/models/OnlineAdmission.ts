import { randomInt } from 'node:crypto'
import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'
import { v4 as uuidv4 } from 'uuid'

// One row per SEAT on an online event.
//
// A ticket with tierSnapshot.groupSize of 5 produces five of these. Each row
// admits exactly one person, so a group buyer can hand out four codes without
// four people sharing a single entry — which is the whole point of the gate.
//
// Physical events never create these rows, so nothing about QR scanning,
// attendee lists or exports changes.

export type AdmissionStatus = 'unclaimed' | 'claimed' | 'revoked'

// No 0/O/1/I/L — these codes get read aloud on calls and retyped from
// WhatsApp, and those characters are where that goes wrong.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

// A credential, not a display id: crypto randomness, ~8.5e11 combinations,
// re-rolled by the caller on a duplicate-key error.
export const generateAccessCode = (): string => {
  let raw = ''
  for (let i = 0; i < 8; i += 1) {
    raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

export interface IOnlineAdmission {
  event: Types.ObjectId
  ticket: Types.ObjectId
  // 1-based position within the ticket's group, so seat 3 of 5 is stable
  // and can be revoked or reassigned on its own.
  seatIndex: number
  // Typed by hand on the join page: 'K7P2-M4X9'. Unique per event, not
  // globally, so it can stay short enough to dictate over the phone.
  accessCode: string
  // Backs the one-click personal join link in the email. Never exposed in
  // roster responses — see select: false below.
  accessToken: string
  status: AdmissionStatus
  // Set at issuance for the buyer's own seat, from the ticket's buyerSnapshot.
  // When present, only that mailbox can claim this seat, so a leaked code is
  // useless to anyone else. Null on the other seats of a group buy — those are
  // the buyer's to hand out, and lock to whoever claims them first.
  intendedEmail: string | null
  // Null until first use. The first person to claim owns the seat permanently;
  // after that it is bound to them and nobody else can enter on it.
  holderUser: Types.ObjectId | null
  holderName: string | null
  holderEmail: string | null
  claimedAt: Date | null
  // Live session guard. A seat is "in the meeting" while its heartbeat is
  // fresh; the atomic claim in the service refuses a second device.
  sessionToken: string | null
  deviceHash: string | null
  sessionStartedAt: Date | null
  lastHeartbeatAt: Date | null
  firstJoinedAt: Date | null
  lastJoinedAt: Date | null
  joinCount: number
  // One "YYYY-MM-DD" WAT string per day this seat actually joined — the same
  // format Attendance.checkInDay uses, so online and physical events report
  // dates consistently.
  joinDays: string[]
  createdAt: Date
  updatedAt: Date
}

export type OnlineAdmissionDoc = HydratedDocument<IOnlineAdmission>
type OnlineAdmissionModel = Model<IOnlineAdmission>

const onlineAdmissionSchema = new Schema<IOnlineAdmission, OnlineAdmissionModel>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    ticket: {
      type: Schema.Types.ObjectId,
      ref: 'Ticket',
      required: true,
    },
    seatIndex: {
      type: Number,
      required: true,
      min: 1,
    },
    accessCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: () => generateAccessCode(),
    },
    accessToken: {
      type: String,
      required: true,
      default: () => uuidv4(),
      // Same rule as Event.onlineLink: a join credential must be asked for
      // explicitly, never ride along in a roster or listing response.
      select: false,
    },
    status: {
      type: String,
      enum: ['unclaimed', 'claimed', 'revoked'],
      default: 'unclaimed',
    },
    intendedEmail: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    holderUser: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    holderName: {
      type: String,
      default: null,
      trim: true,
    },
    holderEmail: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    claimedAt: {
      type: Date,
      default: null,
    },
    sessionToken: {
      type: String,
      default: null,
      select: false,
    },
    deviceHash: {
      type: String,
      default: null,
      select: false,
    },
    sessionStartedAt: {
      type: Date,
      default: null,
    },
    lastHeartbeatAt: {
      type: Date,
      default: null,
    },
    firstJoinedAt: {
      type: Date,
      default: null,
    },
    lastJoinedAt: {
      type: Date,
      default: null,
    },
    joinCount: {
      type: Number,
      default: 0,
    },
    joinDays: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
)

// The code only has to be unique within its event, which is what keeps it
// short. This index also serves the join-page lookup.
onlineAdmissionSchema.index({ event: 1, accessCode: 1 }, { unique: true })
// Personal join links resolve straight off this one.
onlineAdmissionSchema.index({ accessToken: 1 }, { unique: true })
// Listing the seats on a ticket (buyer's "your 5 codes" view).
onlineAdmissionSchema.index({ ticket: 1, seatIndex: 1 })
// Organizer live roster: who is in the meeting right now.
onlineAdmissionSchema.index({ event: 1, lastHeartbeatAt: -1 })

const OnlineAdmission = model<IOnlineAdmission, OnlineAdmissionModel>(
  'OnlineAdmission',
  onlineAdmissionSchema
)

export default OnlineAdmission