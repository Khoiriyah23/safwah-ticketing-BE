import crypto from 'crypto'
import type { RequestHandler } from 'express'

export interface DocsCredentials {
  user: string
  password: string
}

// Constant-time string comparison.
//
// crypto.timingSafeEqual throws when the two buffers differ in length, and
// guarding that with an early length check would itself leak the length of the
// secret through timing. Hashing both sides first gives two fixed-width
// 32-byte digests, so the comparison is always the same shape regardless of
// what the client sent.
const safeEqual = (a: string, b: string): boolean => {
  const aDigest = crypto.createHash('sha256').update(a).digest()
  const bDigest = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(aDigest, bDigest)
}

/**
 * HTTP Basic Auth gate for the API reference.
 *
 * Basic (rather than the platform's own JWT) because the reference is a page
 * the browser navigates to directly, and a top-level navigation cannot carry
 * an Authorization header. The browser prompts once, then replays the
 * credentials automatically for the page, its assets, and /openapi.json.
 */
export const docsAuth = ({ user, password }: DocsCredentials): RequestHandler => {
  return (req, res, next) => {
    const header = req.headers.authorization

    if (header?.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8')

      // Split on the FIRST colon only — the username cannot contain one, but
      // the password certainly can, and splitting on all of them would quietly
      // truncate any password with a colon in it.
      const separator = decoded.indexOf(':')

      if (separator !== -1) {
        // Both halves are always compared, even once one has failed, so that a
        // wrong username costs exactly as much time as a wrong password.
        const userMatches = safeEqual(decoded.slice(0, separator), user)
        const passwordMatches = safeEqual(decoded.slice(separator + 1), password)

        if (userMatches && passwordMatches) {
          return next()
        }
      }
    }

    // WWW-Authenticate is what makes the browser show its native login prompt.
    res
      .status(401)
      .set('WWW-Authenticate', 'Basic realm="Safwah Ticketing API reference", charset="UTF-8"')
      .json({
        success: false,
        message: 'Authentication is required to view the API reference',
      })
  }
}
