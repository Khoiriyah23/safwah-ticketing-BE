const User = require('../models/User')
const { signToken, buildAuthResponse } = require('../services/jwt.service')

// @route   POST /api/auth/register
// @desc    Create a new user account (buyer or organizer)
const register = async (req, res, next) => {
  try {
    const { fullName, email, password, phone, role } = req.body

    // Basic presence check (express-validator will handle stricter rules at route level)
    if (!fullName || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Full name, email, and password are required',
      })
    }

    // Check if email already in use
    const existingUser = await User.findOne({ email: email.toLowerCase() })
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email already exists',
      })
    }

    // Only allow 'buyer' or 'organizer' at signup — never let client set 'admin'
    const safeRole = role === 'organizer' ? 'organizer' : 'buyer'

    const user = await User.create({
      fullName,
      email,
      password,
      phone,
      role: safeRole,
    })

    const token = signToken(user)

    res.status(201).json(buildAuthResponse(user, token))
  } catch (error) {
    next(error) // goes to error.middleware.js (handles duplicate key, validation errors etc)
  }
}

// @route   POST /api/auth/login
// @desc    Authenticate user and return JWT
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required',
      })
    }

    // password has select:false on the schema, so we explicitly request it here
    const user = await User.findOne({ email: email.toLowerCase() }).select('+password')

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      })
    }

    const isMatch = await user.comparePassword(password)
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      })
    }

    const token = signToken(user)

    res.status(200).json(buildAuthResponse(user, token))
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/auth/me
// @desc    Get the currently logged in user's profile
// Requires the `protect` middleware to run first (attaches req.user)
const getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: {
        id: req.user._id,
        fullName: req.user.fullName,
        email: req.user.email,
        phone: req.user.phone,
        role: req.user.role,
        isVerified: req.user.isVerified,
        avatar: req.user.avatar,
      },
    })
  } catch (error) {
    next(error)
  }
}

module.exports = { register, login, getMe }