const User = require('../models/User')
const Event = require('../models/Event')
const Order = require('../models/Order')
const Ticket = require('../models/Ticket')
const OrganizerProfile = require('../models/OrganizerProfile')

// @route   GET /api/admin/stats
// @desc    Platform overview stats
const getStats = async (req, res, next) => {
  try {
    const [totalUsers, totalEvents, totalOrganizers, totalTickets, totalOrders] =
      await Promise.all([
        User.countDocuments(),
        Event.countDocuments(),
        User.countDocuments({ role: 'organizer' }),
        Ticket.countDocuments(),
        Order.countDocuments({ status: 'paid' }),
      ])

    const revenueResult = await Order.aggregate([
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

// @route   GET /api/admin/users
// @desc    List all users, optional ?role=buyer|organizer|admin filter
const getUsers = async (req, res, next) => {
  try {
    const { role, page = 1, limit = 20, search } = req.query
    const filter = {}
    if (role) filter.role = role
    if (search) {
      filter.$or = [
        { fullName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ]
    }

    const total = await User.countDocuments(filter)
    const users = await User.find(filter)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit))

    res.status(200).json({
      success: true,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
      users,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/admin/users/:id/role
// @desc    Change a user's role
const updateUserRole = async (req, res, next) => {
  try {
    const { role } = req.body
    if (!['buyer', 'organizer', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' })
    }

    if (req.params.id === req.user._id.toString()) {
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
const deleteUser = async (req, res, next) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot delete yourself' })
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
const getAllEvents = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status, eventType, search } = req.query
    const filter = {}
    if (status) filter.status = status
    if (eventType) filter.eventType = eventType
    if (search) filter.title = { $regex: search, $options: 'i' }

    const total = await Event.countDocuments(filter)
    const events = await Event.find(filter)
      .populate('organizer', 'fullName email')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit))

    res.status(200).json({
      success: true,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
      events,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/admin/events/:id/feature
// @desc    Toggle featured status on an event
const toggleFeatureEvent = async (req, res, next) => {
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
const getOrganizers = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, isApproved } = req.query
    const filter = {}
    if (isApproved !== undefined) filter.isApproved = isApproved === 'true'

    const total = await OrganizerProfile.countDocuments(filter)
    const organizers = await OrganizerProfile.find(filter)
      .populate('user', 'fullName email createdAt')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit))

    res.status(200).json({
      success: true,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit),
      organizers,
    })
  } catch (error) {
    next(error)
  }
}

// @route   PATCH /api/admin/organizers/:id/approve
// @desc    Approve or reject an organizer profile
const updateOrganizerApproval = async (req, res, next) => {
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

module.exports = {
  getStats,
  getUsers,
  updateUserRole,
  deleteUser,
  getAllEvents,
  toggleFeatureEvent,
  getOrganizers,
  updateOrganizerApproval,
}