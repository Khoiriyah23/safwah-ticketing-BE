const jwt = require('jsonwebtoken')

// Signs a token containing the user's ID and role
const signToken = (user) => {
  return jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  )
}

// Builds the response object sent back after register/login
// Strips password automatically since the User model already has select:false
const buildAuthResponse = (user, token) => {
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
      avatar: user.avatar,
    },
  }
}

module.exports = { signToken, buildAuthResponse }