import type { RequestHandler } from 'express'
import User from '../models/User'
import crypto from 'crypto'
import { signToken, buildAuthResponse } from '../services/jwt.service'
import * as emailService from '../services/email.service'
import { checkEmail } from '../utils/emailCheck'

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

interface GuestBody {
  fullName?: string
  email?: string
  phone?: string
  sendLink?: boolean
}

// @route   POST /api/auth/guest
// @desc    Frictionless first-time buyer/claimant — email only. New email:
//          creates a guest account (random password, isGuest) and returns a
//          session so checkout/claim continue with no signup page. Existing
//          email: never returns a session, emails a one-time link instead.
export const guestAccount: RequestHandler<unknown, unknown, GuestBody> = async (req, res, next) => {
  try {
    const { fullName, email, phone, sendLink } = req.body
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' })
    }

    const check = await checkEmail(email)
    if (!check.ok) {
      return res.status(400).json({
        success: false,
        message:
          check.reason === 'disposable'
            ? 'Please use a permanent email address, your ticket will be sent there'
            : "That email address doesn't look right. Please check it and try again",
      })
    }

    const normalized = email.trim().toLowerCase()
    const DAY_MS = 24 * 60 * 60 * 1000
    const rawToken = crypto.randomBytes(32).toString('hex')
    const existing = await User.findOne({ email: normalized })

    if (existing) {
      // Organizer/admin/scanner accounts sign in with their password, never a code
      if (existing.role !== 'buyer') {
        return res.status(200).json({
          success: true,
          requiresLogin: true,
          message: 'Please log in to continue.',
        })
      }

      // Same cooldown as send-code so this can't spam an inbox
      const lastSentAt = existing.emailCodeExpires
        ? existing.emailCodeExpires.getTime() - CODE_TTL_MS
        : 0
      if (Date.now() - lastSentAt >= CODE_RESEND_MS) {
        const code = crypto.randomInt(0, 1000000).toString().padStart(6, '0')
        existing.emailCodeHash = hashCode(existing._id.toString(), code)
        existing.emailCodeExpires = new Date(Date.now() + CODE_TTL_MS)
        existing.emailCodeAttempts = 0
        await existing.save()
        emailService
          .sendVerificationCodeEmail({ user: existing, code })
          .catch((err) => console.error(`Failed to send login code for ${existing._id}`, err))
      }
      return res.status(200).json({
        success: true,
        requiresCode: true,
        message: 'We emailed you a 6-digit code.',
      })
    }

    const user = await User.create({
      fullName: fullName?.trim() || normalized.split('@')[0],
      email: normalized,
      password: crypto.randomBytes(32).toString('hex'),
      phone,
      role: 'buyer',
      isGuest: true,
      emailVerificationToken: hashToken(rawToken),
      emailVerificationExpires: new Date(Date.now() + DAY_MS),
    })

    // The paid-ticket flow confirms the email with a 6-digit code instead
    // (sendLink: false), so it doesn't also get a link email.
    if (sendLink !== false) {
      emailService
        .sendVerificationEmail({ user, token: rawToken })
        .catch((err) => console.error(`Failed to send verification email for guest ${user._id}`, err))
    }

    res.status(201).json(buildAuthResponse(user, signToken(user)))
  } catch (error) {
    next(error)
  }
}

const CODE_TTL_MS = 10 * 60 * 1000
const CODE_RESEND_MS = 60 * 1000
const CODE_MAX_ATTEMPTS = 5

// Bound to the user id so a leaked hash can't be replayed across accounts
const hashCode = (userId: string, code: string): string => hashToken(`${userId}:${code}`)

// @route   POST /api/auth/send-code
// @desc    Emails a 6-digit confirmation code to the logged-in, unverified user
// Requires: protect middleware
export const sendVerificationCode: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user!

    if (user.isVerified) {
      return res.status(400).json({ success: false, message: 'Your email is already verified' })
    }

    // Cooldown: expiry is always send-time + TTL, so last send = expiry - TTL
    if (user.emailCodeExpires) {
      const lastSentAt = user.emailCodeExpires.getTime() - CODE_TTL_MS
      const waitMs = CODE_RESEND_MS - (Date.now() - lastSentAt)
      if (waitMs > 0) {
        return res.status(429).json({
          success: false,
          message: `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another code`,
        })
      }
    }

    const code = crypto.randomInt(0, 1000000).toString().padStart(6, '0')
    user.emailCodeHash = hashCode(user._id.toString(), code)
    user.emailCodeExpires = new Date(Date.now() + CODE_TTL_MS)
    user.emailCodeAttempts = 0
    await user.save()

    emailService
      .sendVerificationCodeEmail({ user, code })
      .catch((err) => console.error(`Failed to send verification code for user ${user._id}`, err))

    res.status(200).json({ success: true, message: 'Code sent' })
  } catch (error) {
    next(error)
  }
}

interface VerifyCodeBody {
  code?: string
}

// @route   POST /api/auth/verify-code
// @desc    Confirms the 6-digit code, marks the email verified, returns a fresh session
// Requires: protect middleware
export const verifyCode: RequestHandler<unknown, unknown, VerifyCodeBody> = async (
  req,
  res,
  next
) => {
  try {
    const user = req.user!
    const code = String(req.body.code ?? '').trim()

    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, message: 'Enter the 6-digit code' })
    }

    if (user.isVerified) {
      return res.status(200).json(buildAuthResponse(user, signToken(user)))
    }

    if (!user.emailCodeHash || !user.emailCodeExpires || user.emailCodeExpires.getTime() < Date.now()) {
      return res.status(400).json({
        success: false,
        message: 'This code has expired. Please request a new one',
      })
    }

    // Spend an attempt atomically BEFORE comparing, so parallel guesses
    // can't get past the limit: at most 5 tries per code, however fast.
    const gated = await User.findOneAndUpdate(
      { _id: user._id, emailCodeAttempts: { $lt: CODE_MAX_ATTEMPTS } },
      { $inc: { emailCodeAttempts: 1 } }
    )
    if (!gated) {
      return res.status(429).json({
        success: false,
        message: 'Too many wrong attempts. Please request a new code',
      })
    }

    const expected = Buffer.from(user.emailCodeHash)
    const given = Buffer.from(hashCode(user._id.toString(), code))
    const matches = expected.length === given.length && crypto.timingSafeEqual(expected, given)

    if (!matches) {
      return res.status(400).json({ success: false, message: "That code isn't right" })
    }

    user.isVerified = true
    user.emailCodeHash = undefined
    user.emailCodeExpires = undefined
    user.emailCodeAttempts = 0
    user.emailVerificationToken = undefined
    user.emailVerificationExpires = undefined
    await user.save()

    res.status(200).json(buildAuthResponse(user, signToken(user)))
  } catch (error) {
    next(error)
  }
}

interface LoginCodeBody {
  email?: string
  code?: string
}

// @route   POST /api/auth/login-code
// @desc    Signs a buyer in with the 6-digit code emailed by POST /api/auth/guest.
//          Proving the mailbox also verifies the email. Buyer accounts only.
export const loginWithCode: RequestHandler<unknown, unknown, LoginCodeBody> = async (
  req,
  res,
  next
) => {
  try {
    const email = String(req.body.email ?? '').trim().toLowerCase()
    const code = String(req.body.code ?? '').trim()

    if (!email || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, message: 'Enter the 6-digit code' })
    }

    const rejected = () =>
      res.status(400).json({ success: false, message: "That code isn't right or has expired" })

    const user = await User.findOne({ email })
    if (
      !user ||
      user.role !== 'buyer' ||
      !user.emailCodeHash ||
      !user.emailCodeExpires ||
      user.emailCodeExpires.getTime() < Date.now()
    ) {
      return rejected()
    }

    // Spend an attempt atomically BEFORE comparing: at most 5 tries per code,
    // however fast the guesses come in.
    const gated = await User.findOneAndUpdate(
      { _id: user._id, emailCodeAttempts: { $lt: CODE_MAX_ATTEMPTS } },
      { $inc: { emailCodeAttempts: 1 } }
    )
    if (!gated) {
      return res.status(429).json({
        success: false,
        message: 'Too many wrong attempts. Please request a new code',
      })
    }

    const expected = Buffer.from(user.emailCodeHash)
    const given = Buffer.from(hashCode(user._id.toString(), code))
    const matches = expected.length === given.length && crypto.timingSafeEqual(expected, given)
    if (!matches) return rejected()

    // Mailbox proven. If this was a still-unverified guest account, retire any
    // session opened earlier by someone who only typed the address.
    if (user.isGuest && !user.isVerified) {
      user.sessionsValidAfter = new Date()
    }
    user.isVerified = true
    user.emailCodeHash = undefined
    user.emailCodeExpires = undefined
    user.emailCodeAttempts = 0
    user.emailVerificationToken = undefined
    user.emailVerificationExpires = undefined
    await user.save()

    res.status(200).json(buildAuthResponse(user, signToken(user)))
  } catch (error) {
    next(error)
  }
}

interface CreatePasswordBody {
  password?: string
}

// @route   POST /api/auth/create-password
// @desc    Lets a VERIFIED guest account add a password so they can log in later.
//          Verified-only on purpose: anyone can open a guest session with any
//          email, so an unverified session must never set that email's password.
// Requires: protect middleware
export const createPassword: RequestHandler<unknown, unknown, CreatePasswordBody> = async (
  req,
  res,
  next
) => {
  try {
    const user = req.user!
    const { password } = req.body

    if (!user.isVerified) {
      return res.status(403).json({ success: false, message: 'Verify your email first' })
    }
    if (!user.isGuest) {
      return res.status(400).json({ success: false, message: 'This account already has a password' })
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' })
    }

    user.password = password
    user.isGuest = false
    await user.save()

    res.status(200).json(buildAuthResponse(user, signToken(user)))
  } catch (error) {
    next(error)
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
    user.isGuest = false
    user.sessionsValidAfter = new Date()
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

    // First time a guest account's mailbox is proven: kill any session that
    // was opened with this email before the real owner confirmed it.
    if (user.isGuest && !user.isVerified) {
      user.sessionsValidAfter = new Date()
    }
    user.isVerified = true
    user.emailVerificationToken = undefined
    user.emailVerificationExpires = undefined
    await user.save()

    // The link proves mailbox ownership, so it doubles as a login. This is
    // how guest accounts get a fresh session on any device.
    res.status(200).json({
      ...buildAuthResponse(user, signToken(user)),
      message: 'Email verified successfully',
    })  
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
        isGuest: user.isGuest,
        avatar: user.avatar,
      },
    })
  } catch (error) {
    next(error)
  }
}
