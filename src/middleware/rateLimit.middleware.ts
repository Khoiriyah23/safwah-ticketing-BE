import type { Request } from 'express'
import { isIP } from 'net'
import rateLimit from 'express-rate-limit'

// Traffic reaches the app as visitor -> Cloudflare -> Caddy -> app, so req.ip
// can be a Cloudflare address shared by many real users. Cloudflare always
// sets CF-Connecting-IP to the real visitor, so prefer that and fall back to
// req.ip (local dev, direct calls).
export const clientIp = (req: Request): string => {
  const header = req.headers['cf-connecting-ip']
  const raw = Array.isArray(header) ? header[0] : header
  if (raw && isIP(raw.trim())) return raw.trim()
  return req.ip ?? 'unknown'
}

interface LimiterOptions {
  windowMs: number
  max: number
  message: string
}

// One bucket per client IP. Keep these generous: mobile carriers and campus
// Wi-Fi put many real people behind one address.
export const ipLimiter = ({ windowMs, max, message }: LimiterOptions) =>
  rateLimit({
    windowMs,
    max,
    keyGenerator: clientIp,
    message: { success: false, message },
    standardHeaders: true,
    legacyHeaders: false,
  })

// One bucket per email address in the request body, so one person's inbox
// can't be hammered from many IPs. Requests without an email fall back to
// the IP bucket.
export const emailLimiter = ({ windowMs, max, message }: LimiterOptions) =>
  rateLimit({
    windowMs,
    max,
    keyGenerator: (req) => {
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
      return email ? `email:${email}` : `ip:${clientIp(req)}`
    },
    message: { success: false, message },
    standardHeaders: true,
    legacyHeaders: false,
  })
