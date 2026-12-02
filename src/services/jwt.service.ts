import jwt, { type SignOptions } from 'jsonwebtoken'
import { env } from '../config/env'
import type { UserDocument, UserRole } from '../models/User'

// What we put inside every JWT — decoded again in auth.middleware
export interface AuthTokenPayload {
  id: string
  role: UserRole
  iat?: number // added by jsonwebtoken when signing, read-only here
}

// Signs a token containing the user's ID and role
export const signToken = (user: UserDocument): string => {
  const payload: AuthTokenPayload = { id: user._id.toString(), role: user.role }
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
  })
}

// A sign-in link for an email. Same payload as a normal session token, so
// auth.middleware accepts it unchanged — but short-lived, because it lives in
// an inbox and a forwarded email would otherwise be a permanent key.
export const signMagicToken = (user: Pick<UserDocument, '_id' | 'role'>): string => {
  const payload: AuthTokenPayload = { id: user._id.toString(), role: user.role }
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '7d' })
}

// Builds the response object sent back after register/login
// Strips password automatically since the User model already has select:false
export const buildAuthResponse = (user: UserDocument, token: string) => {
  return {
    success: true,
    token,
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
  }
}
