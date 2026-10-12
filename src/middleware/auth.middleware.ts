import jwt from 'jsonwebtoken'
import type { RequestHandler } from 'express'
import User, { type UserRole } from '../models/User'
import { env } from '../config/env'
import type { AuthTokenPayload } from '../services/jwt.service'

// Verifies JWT and attaches user to req.user
export const protect: RequestHandler = async (req, res, next) => {
  try {
    let token: string | undefined

    if (req.headers.authorization?.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1]
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, please log in',
      })
    }

    const decoded = jwt.verify(token, env.jwtSecret) as AuthTokenPayload

    const user = await User.findById(decoded.id)
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User no longer exists',
      })
    }

    // Sessions opened before the mailbox owner claimed the account are dead
    if (
      user.sessionsValidAfter &&
      (decoded.iat ?? 0) < Math.floor(user.sessionsValidAfter.getTime() / 1000)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Session expired, please log in again',
      })
    }

    req.user = user
    next()
  } catch (error) {
    next(error) // goes to error.middleware.ts — handles expired/invalid token
  }
}

// Restricts route to specific roles e.g. restrictTo('organizer', 'admin')
export const restrictTo = (...roles: UserRole[]): RequestHandler => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action',
      })
    }
    next()
  }
}

// Like protect, but never blocks the request — just attaches req.user if a
// valid token is present. Used on public routes that behave slightly
// differently for the resource owner (e.g. event preview before publishing).
export const optionalAuth: RequestHandler = async (req, _res, next) => {
  try {
    let token: string | undefined

    if (req.headers.authorization?.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1]
    }

    if (!token) {
      return next() // no token — proceed as a public/anonymous request
    }

    const decoded = jwt.verify(token, env.jwtSecret) as AuthTokenPayload
    const user = await User.findById(decoded.id)

    const validAfter = user?.sessionsValidAfter
    const stale =
      !!validAfter && (decoded.iat ?? 0) < Math.floor(validAfter.getTime() / 1000)

    if (user && !stale) {
      req.user = user
    }

    next()
  } catch {
    // Invalid/expired token on an optional route — just proceed without req.user
    next()
  }
}
