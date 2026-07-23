import type { UserDocument } from '../models/User'

// Adds `req.user` to Express's Request type. It is set by the `protect`
// and `optionalAuth` middleware — handlers behind `protect` can safely
// assert it with `req.user!`.
declare global {
  namespace Express {
    interface Request {
      user?: UserDocument
    }
  }
}

export {}
