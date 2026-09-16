import { Schema, model, type HydratedDocument, type Model, Types } from 'mongoose'
import type { ApplicationQuestionType } from './Event'

export type ApplicationStatus = 'pending' | 'approved' | 'rejected'

export interface ApplicationAnswer {
  questionId: string
  // 'multiselect' answers are stored as a joined string here for
  // simplicity — the frontend splits/joins on submit and display.
  value: string
}

export interface IEventApplication {
  event: Types.ObjectId
  applicant: Types.ObjectId
  answers: ApplicationAnswer[]
  status: ApplicationStatus
  reviewedBy?: Types.ObjectId
  reviewedAt?: Date
  createdAt: Date
  updatedAt: Date
}

export type EventApplicationDocument = HydratedDocument<IEventApplication>

type EventApplicationModel = Model<IEventApplication>

const eventApplicationSchema = new Schema<IEventApplication, EventApplicationModel>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
    },
    applicant: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    answers: [
      {
        questionId: { type: String, required: true },
        value: { type: String, default: '' },
      },
    ],
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewedAt: {
      type: Date,
    },
  },
  { timestamps: true }
)

// One application per person per event
eventApplicationSchema.index({ event: 1, applicant: 1 }, { unique: true })
eventApplicationSchema.index({ event: 1, status: 1 })

const EventApplication = model<IEventApplication, EventApplicationModel>(
  'EventApplication',
  eventApplicationSchema
)

export default EventApplication

// Re-exported for convenience in controllers that need the question type
// shape without importing it from Event.ts directly.
export type { ApplicationQuestionType }