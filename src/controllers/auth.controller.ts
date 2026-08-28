import type { RequestHandler } from 'express'
import User from '../models/User'
import { signToken, buildAuthResponse } from '../services/jwt.service'
import * as emailService from '../services/email.service'

interface RegisterBody {
  fullName?: string
  email?: string
  password?: string
  phone?: string
  role?: string
}

interface LoginBody {
  email?: string
  password?: string
}

// @route   POST /api/auth/register
// @desc    Create a new user account (buyer or organizer)
export const register: RequestHandler<unknown, unknown, RegisterBody> = async (req, res, next) => {
  try {
    const { fullName, email, password, phone, role } = req.body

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

    // Fire-and-forget: a failed welcome email should never block registration.
    emailService
      .sendWelcomeEmail({ user })
      .catch((err) => console.error(`Failed to send welcome email for user ${user._id}`, err))

    res.status(201).json(buildAuthResponse(user, token))
  } catch (error) {
    next(error) // goes to error.middleware.ts (handles duplicate key, validation errors etc)
  }
}

// @route   POST /api/auth/login
// @desc    Authenticate user and return JWT
export const login: RequestHandler<unknown, unknown, LoginBody> = async (req, res, next) => {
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
export const getMe: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user!

    res.status(200).json({
      success: true,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isVerified: user.isVerified,
        avatar: user.avatar,
      },
    })
  } catch (error) {
    next(error)
  }
}
