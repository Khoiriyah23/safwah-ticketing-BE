import { registrationWindowState } from '../utils/registrationWindow'
import type { RequestHandler } from 'express'
import Event from '../models/Event'
import EventApplication from '../models/EventApplication'
import * as emailService from '../services/email.service'
import { signMagicToken } from '../services/jwt.service'
import type { UserDocument } from '../models/User'

interface SubmitApplicationBody {
  answers?: { questionId: string; value: string }[]
}

// @route   POST /api/events/:eventId/apply
// @desc    Submit an application for an event that requires one.
// Requires: protect middleware (any authenticated user)
export const submitApplication: RequestHandler<{ eventId: string }, unknown, SubmitApplicationBody> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const { answers } = req.body
    const user = req.user!

    const event = await Event.findById(eventId)
    if (!event || event.status !== 'published') {
      return res.status(404).json({ success: false, message: 'Event not found or not currently open' })
    }
    if (!event.applicationRequired) {
      return res.status(400).json({ success: false, message: 'This event does not require an application' })
    }

    const existing = await EventApplication.findOne({ event: eventId, applicant: user._id })
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'You have already applied for this event',
        status: existing.status,
      })
    }

    if (new Date(event.endDate) < new Date()) {
      return res.status(400).json({ success: false, message: 'This event has already ended' })
    }

    const windowState = registrationWindowState(event, 'Applications')
    if (windowState.state !== 'open') {
      return res.status(403).json({ success: false, message: windowState.message })
    }

    if (event.registrationClosed) {
      return res.status(403).json({
        success: false,
        message: 'Applications for this event are closed',
      })
    }

    const questions = event.applicationForm?.questions ?? []
    const answerMap = new Map((answers ?? []).map((a) => [a.questionId, a.value]))
    for (const q of questions) {
      if (q.required && !answerMap.get(q.id)?.trim()) {
        return res.status(400).json({ success: false, message: `"${q.label}" is required` })
      }
    }

    const application = await EventApplication.create({
      event: eventId,
      applicant: user._id,
      answers: questions.map((q) => ({ questionId: q.id, value: answerMap.get(q.id) ?? '' })),
      status: 'pending',
    })

    emailService
      .sendApplicationReceivedEmail({ applicant: user, event: { title: event.title } })
      .catch((err) => console.error(`Failed to send application-received email for ${user._id}`, err))

    res.status(201).json({ success: true, message: 'Application submitted', application })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/events/:eventId/my-application
// @desc    Check the current user's application status for an event
// Requires: protect middleware
export const getMyApplication: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const user = req.user!
    const application = await EventApplication.findOne({ event: eventId, applicant: user._id })
    res.status(200).json({ success: true, application: application ?? null })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/organizers/events/:eventId/applications
// @desc    List all applications for an event
// Requires: protect + organizer must own the event (or admin)
export const listApplications: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to view applications for this event',
      })
    }

    const applications = await EventApplication.find({ event: eventId })
      .populate('applicant', 'fullName email')
      .sort({ createdAt: -1 })

    res.status(200).json({
      success: true,
      applications,
      questions: event.applicationForm?.questions ?? [],
    })
  } catch (error) {
    next(error)
  }
}

export function csvCell(value: string): string {
  const s = value ?? ''
  return /[",\n]/.test(s) || /^\d+\/\d+$/.test(s) || /^0\d+$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// @route   GET /api/organizers/events/:eventId/applications/export
// @desc    CSV of APPROVED applicants only — name, email, and one column per
//          appli// @route   GET /api/organizers/events/:eventId/applications/export
// @desc    CSV of ALL applicants (any status) — name, email, status, and one
//          column per application question. Organizer-owned events (or admin) only.cation question. Organizer-owned events (or admin) only.
export const exportApprovedApplications: RequestHandler<{ eventId: string }> = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to export applications for this event',
      })
    }

    const questions = event.applicationForm?.questions ?? []
    const applications = await EventApplication.find({ event: eventId })
      .populate('applicant', 'fullName email')
      .sort({ createdAt: -1 })

    const header = ['Name', 'Email', 'Status', ...questions.map((q) => q.label)].map(csvCell).join(',')
    const rows = applications.map((app) => {
      const applicant = app.applicant as unknown as { fullName?: string; email?: string } | null
      const answerByQuestion = new Map(app.answers.map((a) => [a.questionId, a.value]))
      const cells = [
        applicant?.fullName ?? '',
        applicant?.email ?? '',
        app.status,
        ...questions.map((q) => answerByQuestion.get(q.id) ?? ''),
      ]
      return cells.map(csvCell).join(',')
    })

    const csv = [header, ...rows].join('\r\n')
    const filename = `${event.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-applicants.csv`

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.status(200).send(csv)
  } catch (error) {
    next(error)
  }
}

interface ReviewApplicationBody {
  status?: 'approved' | 'rejected'
}

// @route   PATCH /api/organizers/events/:eventId/applications/:applicationId
// @desc    Approve or reject a pending application
// Requires: protect + organizer must own the event (or admin)
export const reviewApplication: RequestHandler<
  { eventId: string; applicationId: string },
  unknown,
  ReviewApplicationBody
> = async (req, res, next) => {
  try {
    const { eventId, applicationId } = req.params
    const { status } = req.body
    const organizer = req.user!

    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({
        success: false,
        message: 'status must be "approved" or "rejected"',
      })
    }

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to manage applications for this event',
      })
    }

    const application = await EventApplication.findOne({ _id: applicationId, event: eventId }).populate(
      'applicant',
      'fullName email'
    )
    if (!application) {
      return res.status(404).json({ success: false, message: 'Application not found' })
    }
    if (application.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `This application has already been ${application.status}`,
      })
    }

    application.status = status
    application.reviewedBy = organizer._id
    application.reviewedAt = new Date()
    await application.save()

    const applicant = application.applicant as unknown as { fullName: string; email: string }

    if (status === 'approved') {
      emailService
        .sendApplicationApprovedEmail({
          applicant,
          event: { title: event.title, identifier: event.slug || eventId },
          eventType: event.eventType,
          magicToken: signMagicToken(
            application.applicant as unknown as Pick<UserDocument, '_id' | 'role'>
          ),
        })
        .catch((err) => console.error(`Failed to send application-approved email for ${applicationId}`, err))
    } else {
      emailService
        .sendApplicationRejectedEmail({ applicant, event: { title: event.title } })
        .catch((err) => console.error(`Failed to send application-rejected email for ${applicationId}`, err))
    }

    res.status(200).json({ success: true, message: `Application ${status}`, application })
  } catch (error) {
    next(error)
  }
}

// In-memory cooldown so repeated clicks don't burn email quota.
const lastNotificationResend = new Map<string, number>()

// @route   POST /api/organizers/events/:eventId/applications/:applicationId/resend-notification
// @desc    Manually re-send the approved/rejected email for an already-
//          reviewed application — safety net for cases where the original
//          send failed silently (e.g. hit Resend's daily quota) and the
//          applicant never got notified.
// Requires: protect + organizer must own the event (or admin)
export const resendApplicationNotification: RequestHandler<{
  eventId: string
  applicationId: string
}> = async (req, res, next) => {
  try {
    const { eventId, applicationId } = req.params
    const organizer = req.user!

    const event = await Event.findById(eventId)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }
    if (event.organizer.toString() !== organizer._id.toString() && organizer.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to manage applications for this event',
      })
    }

    const application = await EventApplication.findOne({ _id: applicationId, event: eventId }).populate(
      'applicant',
      'fullName email'
    )
    if (!application) {
      return res.status(404).json({ success: false, message: 'Application not found' })
    }
    if (application.status === 'pending') {
      return res.status(400).json({
        success: false,
        message: 'This application has not been reviewed yet — nothing to resend',
      })
    }

    const lastResend = lastNotificationResend.get(applicationId)
    if (lastResend && Date.now() - lastResend < 60 * 1000) {
      return res.status(429).json({
        success: false,
        message: 'Notification was just resent. Please wait a minute before trying again.',
      })
    }

    const applicant = application.applicant as unknown as { fullName: string; email: string }

    if (application.status === 'approved') {
      await emailService.sendApplicationApprovedEmail({
        applicant,
        event: { title: event.title, identifier: event.slug || eventId },
        eventType: event.eventType,
        magicToken: signMagicToken(
          application.applicant as unknown as Pick<UserDocument, '_id' | 'role'>
        ),
      })
    } else {
      await emailService.sendApplicationRejectedEmail({ applicant, event: { title: event.title } })
    }

    lastNotificationResend.set(applicationId, Date.now())
    res.status(200).json({ success: true, message: 'Notification resent' })
  } catch (error) {
    next(error)
  }
}
