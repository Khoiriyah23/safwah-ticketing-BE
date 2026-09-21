import type { RequestHandler } from 'express'
import User from '../models/User'
import crypto from 'crypto'
import { signToken, buildAuthResponse } from '../services/jwt.service'
import * as emailService from '../services/email.service'

const hashToken = (raw: string): string => crypto.createHash('sha256').update(raw).digest('hex')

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

    // Email verification — generated up front so it's set in the same
    // write as account creation, not a separate save() afterwards
    const rawVerificationToken = crypto.randomBytes(32).toString('hex')

    const user = await User.create({
      fullName,
      email,
      password,
      phone,
      role: safeRole,
      emailVerificationToken: hashToken(rawVerificationToken),
      emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })

    const token = signToken(user)

    // Fire-and-forget: a failed email should never block registration.
    emailService
      .sendWelcomeEmail({ user })
      .catch((err) => console.error(`Failed to send welcome email for user ${user._id}`, err))
    emailService
      .sendVerificationEmail({ user, token: rawVerificationToken })
      .catch((err) => console.error(`Failed to send verification email for user ${user._id}`, err))

    res.status(201).json(buildAuthResponse(user, token))
  } catch (error) {
    next(error) // goes to error.middleware.ts (handles duplicate key, validation errors etc)
  }
}

interface SetPasswordBody {
  token?: string
  password?: string
}

// @route   POST /api/auth/set-password
// @desc    Used by newly-invited scanner accounts to set their first
//          password via the emailed link. Built to double as a future
//          forgot-password flow — same passwordResetToken mechanism.
export const setPassword: RequestHandler<unknown, unknown, SetPasswordBody> = async (
  req,
  res,
  next
) => {
  try {
    const { token, password } = req.body

    if (!token || !password) {
      return res.status(400).json({
        success: false,
        message: 'Token and new password are required',
      })
    }
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      })
    }

    const hashedToken = crypto.createHash('sha256').update(token).digest('hex')
    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    })

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'This link is invalid or has expired',
      })
    }

    user.password = password
    user.passwordResetToken = undefined
    user.passwordResetExpires = undefined
    user.isVerified = true
    await user.save()

    const jwtToken = signToken(user)
    res.status(200).json(buildAuthResponse(user, jwtToken))
  } catch (error) {
    next(error)
  }
}

interface ForgotPasswordBody {
  email?: string
}

// @route   POST /api/auth/forgot-password
// @desc    Sends a password reset link to the given email if an account
//          exists. Always returns a generic success message regardless
//          of whether the email matched, so the endpoint can't be used
//          to enumerate which emails have accounts.
export const forgotPassword: RequestHandler<unknown, unknown, ForgotPasswordBody> = async (
  req,
  res,
  next
) => {
  try {
    const { email } = req.body
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' })
    }

    const user = await User.findOne({ email: email.toLowerCase() })
    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex')
      user.passwordResetToken = hashToken(rawToken)
      user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000)
      await user.save()

      emailService
        .sendPasswordResetEmail({ user, token: rawToken })
        .catch((err) => console.error(`Failed to send password reset email for ${user._id}`, err))
    }

    // Same response whether or not the email matched an account
    res.status(200).json({
      success: true,
      message: 'If an account exists for that email, a reset link has been sent.',
    })
  } catch (error) {
    next(error)
  }
}

interface VerifyEmailBody {
  token?: string
}

// @route   POST /api/auth/verify-email
// @desc    Confirms a user's email address via the token from their
//          verification email. Public — no login required, since a user
//          clicking the link may be on a different device/session.
export const verifyEmail: RequestHandler<unknown, unknown, VerifyEmailBody> = async (
  req,
  res,
  next
) => {
  try {
    const { token } = req.body
    if (!token) {
      return res.status(400).json({ success: false, message: 'Token is required' })
    }

    const user = await User.findOne({
      emailVerificationToken: hashToken(token),
      emailVerificationExpires: { $gt: new Date() },
    })

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'This verification link is invalid or has expired',
      })
    }

    user.isVerified = true
    user.emailVerificationToken = undefined
    user.emailVerificationExpires = undefined
    await user.save()

    res.status(200).json({ success: true, message: 'Email verified successfully' })
  } catch (error) {
    next(error)
  }
}

// @route   POST /api/auth/resend-verification
// @desc    Re-sends the verification email for the logged-in user.
// Requires: protect middleware (req.user must exist)
export const resendVerification: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user!

    if (user.isVerified) {
      return res.status(400).json({ success: false, message: 'Your email is already verified' })
    }

    // Cooldown: expiry is always send-time + 24h, so last send = expiry - 24h.
    // Blocks double-clicks and spam, which saves email quota.
    if (user.emailVerificationExpires) {
      const lastSentAt = user.emailVerificationExpires.getTime() - 24 * 60 * 60 * 1000
      const waitMs = 60 * 1000 - (Date.now() - lastSentAt)
      if (waitMs > 0) {
        return res.status(429).json({
          success: false,
          message: `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another verification email`,
        })
      }
    }

    const rawVerificationToken = crypto.randomBytes(32).toString('hex')
    user.emailVerificationToken = hashToken(rawVerificationToken)
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000)
    await user.save()

    // Same fire-and-forget pattern as initial registration — a Resend
    // failure (quota, outage, etc.) should never surface as a raw error
    // to the user; they just don't silently know the email didn't land,
    // which matches what already happens on the register endpoint.
    emailService
      .sendVerificationEmail({ user, token: rawVerificationToken })
      .catch((err) => console.error(`Failed to resend verification email for user ${user._id}`, err))

    res.status(200).json({ success: true, message: 'Verification email sent' })
  } catch (error) {
    next(error)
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
