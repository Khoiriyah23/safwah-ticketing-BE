import 'dotenv/config'

// Single place where process.env is read. Required variables are checked
// once at startup so a missing secret fails the boot immediately, instead
// of surfacing as a confusing runtime error deep inside a request handler.
const required = (name: string): string => {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 5000),
  mongoUri: required('MONGO_URI'),
  jwtSecret: required('JWT_SECRET'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  paystackSecretKey: required('PAYSTACK_SECRET_KEY'),
  resendApiKey: required('RESEND_API_KEY'),
  emailFrom: required('EMAIL_FROM'),
  frontendUrl: required('FRONTEND_URL'),
} as const

export const isDevelopment = env.nodeEnv === 'development'
