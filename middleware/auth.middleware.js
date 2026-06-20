const jwt = require('jsonwebtoken')
const User = require('../models/User')

// Verifies JWT and attaches user to req.user
const protect = async (req, res, next) => {
  try {
    let token

    if (req.headers.authorization?.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1]
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, please log in',
      })
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)

    const user = await User.findById(decoded.id)
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User no longer exists',
      })
    }

    req.user = user
    next()
  } catch (error) {
    next(error) // goes to error.middleware.js — handles expired/invalid token
  }
}

// Restricts route to specific roles e.g. restrictTo('organizer', 'admin')
const restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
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
const optionalAuth = async (req, res, next) => {
  try {
    let token

    if (req.headers.authorization?.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1]
    }

    if (!token) {
      return next() // no token — proceed as a public/anonymous request
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    const user = await User.findById(decoded.id)

    if (user) {
      req.user = user
    }

    next()
  } catch (error) {
    // Invalid/expired token on an optional route — just proceed without req.user
    next()
  }
}

module.exports = { protect, restrictTo, optionalAuth }