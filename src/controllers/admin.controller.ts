import type { RequestHandler } from 'express'
import type { FilterQuery } from 'mongoose'
import User, { type IUser } from '../models/User'
import Event, { type IEvent } from '../models/Event'
import Order from '../models/Order'
import Ticket from '../models/Ticket'
import OrganizerProfile, { type IOrganizerProfile } from '../models/OrganizerProfile'

// @route   GET /api/admin/stats
// @desc    Platform overview stats
export const getStats: RequestHandler = async (_req, res, next) => {
  try {
    const [totalUsers, totalEvents, totalOrganizers, totalTickets, totalOrders] =
      await Promise.all([
        User.countDocuments(),
        Event.countDocuments(),
        User.countDocuments({ role: 'organizer' }),
        Ticket.countDocuments(),
        Order.countDocuments({ status: 'paid' }),
      ])

    const revenueResult = await Order.aggregate<{ _id: null; total: number }>([
      { $match: { status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$platformFee' } } },
    ])
    const totalPlatformRevenue = revenueResult[0]?.total ?? 0

    res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        totalEvents,
        totalOrganizers,
        totalTickets,
        totalOrders,
        totalPlatformRevenue,
      },
    })
  } catch (error) {
    next(error)
  }
}

interface AdminListQuery {
  page?: string
  limit?: string
  search?: string
  role?: string
  status?: string
  eventType?: string
  isApproved?: string
}

// @route   GET /api/admin/users
// @desc    List all users, optional ?role=buyer|organizer|admin filter
export const getUsers: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { role, page, limit, search } = req.query
    const filter: FilterQuery<IUser> = {}
    if (role) filter.role = role
    if (search) {
      filter.$or = [
        { fullName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ]
    }

    const pageNum = Number(page) || 1
    const limitNum = Number(limit) || 20

    const total = await User.countDocuments(filter)
    const users = await User.find(filter)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      users,
    })
  } catch (error) {
    next(error)
  }
}

interface UpdateRoleBody {
  role?: string
}

// @route   PATCH /api/admin/users/:id/role
// @desc    Change a user's role
export const updateUserRole: RequestHandler<{ id: string }, unknown, UpdateRoleBody> = async (
  req,
  res,
  next
) => {
  try {
    const { role } = req.body
    if (!role || !['buyer', 'organizer', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' })
    }

    if (req.params.id === req.user!._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot change your own role' })
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { new: true }
    ).select('-password')

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }

    res.status(200).json({ success: true, message: `User role updated to ${role}`, user })
  } catch (error) {
    next(error)
  }
}

// @route   DELETE /api/admin/users/:id
// @desc    Delete a user
export const deleteUser: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    if (req.params.id === req.user!._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot delete yourself' })
    }

    // Guard: block deleting a user who has an organizer profile with events
    // attached, so we never silently orphan events, ticket tiers, or paid
    // orders/tickets that real buyers are relying on.
    const organizerProfile = await OrganizerProfile.findOne({ user: req.params.id })
    if (organizerProfile) {
      const eventCount = await Event.countDocuments({ organizer: req.params.id })
      if (eventCount > 0) {
        return res.status(400).json({
          success: false,
          message: `Cannot delete this user — they organize ${eventCount} event(s). Delete or transfer those events first.`,
        })
      }
      // No events, but still an organizer profile — clean it up alongside the user
      await OrganizerProfile.findByIdAndDelete(organizerProfile._id)
    }

    const user = await User.findByIdAndDelete(req.params.id)
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }

    res.status(200).json({ success: true, message: 'User deleted successfully' })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/events
// @desc    List ALL events across all organizers
export const getAllEvents: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { page, limit, status, eventType, search } = req.query
    const filter: FilterQuery<IEvent> = {}
    if (status) filter.status = status
    if (eventType) filter.eventType = eventType
    if (search) filter.title = { $regex: search, $options: 'i' }

    const pageNum = Number(page) || 1
    const limitNum = Number(limit) || 20

    const total = await Event.countDocuments(filter)
    const events = await Event.find(filter)
      .populate('organizer', 'fullName email')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      events,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/admin/events/:id/feature
// @desc    Toggle featured status on an event
export const toggleFeatureEvent: RequestHandler<{ id: string }> = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.id)
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' })
    }

    event.isFeatured = !event.isFeatured
    await event.save()

    res.status(200).json({
      success: true,
      message: `Event ${event.isFeatured ? 'featured' : 'unfeatured'}`,
      isFeatured: event.isFeatured,
    })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/organizers
// @desc    List all organizer profiles
export const getOrganizers: RequestHandler<unknown, unknown, unknown, AdminListQuery> = async (
  req,
  res,
  next
) => {
  try {
    const { page, limit, isApproved } = req.query
    const filter: FilterQuery<IOrganizerProfile> = {}
    if (isApproved !== undefined) filter.isApproved = isApproved === 'true'

    const pageNum = Number(page) || 1
    const limitNum = Number(limit) || 20

    const total = await OrganizerProfile.countDocuments(filter)
    const organizers = await OrganizerProfile.find(filter)
      .populate('user', 'fullName email createdAt')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)

    res.status(200).json({
      success: true,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      organizers,
    })
  } catch (error) {
    next(error)
  }
}

interface ApprovalBody {
  isApproved?: unknown
}

// @route   PATCH /api/admin/organizers/:id/approve
// @desc    Approve or reject an organizer profile
export const updateOrganizerApproval: RequestHandler<{ id: string }, unknown, ApprovalBody> = async (
  req,
  res,
  next
) => {
  try {
    const { isApproved } = req.body
    if (typeof isApproved !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isApproved must be a boolean' })
    }

    const profile = await OrganizerProfile.findByIdAndUpdate(
      req.params.id,
      { isApproved },
      { new: true }
    ).populate('user', 'fullName email')

    if (!profile) {
      return res.status(404).json({ success: false, message: 'Organizer profile not found' })
    }

    res.status(200).json({
      success: true,
      message: `Organizer ${isApproved ? 'approved' : 'rejected'}`,
      profile,
    })
  } catch (error) {
    next(error)
  }
}
