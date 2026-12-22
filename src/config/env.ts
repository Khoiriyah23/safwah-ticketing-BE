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
  // Where refund-due alerts go. Deliberately not required() — the VPS does
  // not have this set, and a missing alert address must never stop the API
  // from booting.
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@safwahtickets.com',
  // Optional — falls back gracefully if unset, since Resend remains the
  // primary provider; Plunk is only used when Resend fails (e.g. daily
  // quota exceeded).
  plunkApiKey: process.env.PLUNK_API_KEY,
  // Optional, both. Without a key the AI draft endpoint answers 503 and the
  // builder simply offers the empty form, which is how it worked before —
  // a missing key must never stop the API booting. The model is pinned
  // rather than tracking 'latest', so it cannot change under a live feature.
  geminiApiKey: process.env.GEMINI_API_KEY,
  aiDraftModel: process.env.AI_DRAFT_MODEL ?? 'gemini-3.5-flash-lite',
  frontendUrl: required('FRONTEND_URL'),
  // Wedding sites live at {slug}.{this}. Deliberately not required() — a
  // missing value would only break wedding links, and should not stop the
  // API booting for ticketing.
  weddingRootDomain: process.env.WEDDING_ROOT_DOMAIN ?? 'safwahtickets.com',
  // Where a published invitation's RSVP form posts. The page is served from
  // {slug}.{weddingRootDomain}, so the form inside it needs an absolute URL
  // back to this API. Same reasoning as weddingRootDomain for not being
  // required(): a missing value breaks wedding RSVPs, not ticket sales.
  weddingApiBase:
    process.env.WEDDING_API_BASE ?? 'https://api.safwahtickets.com/api/weddings',
  // Optional, both of them. Without these a republish becomes visible when
  // the edge cache expires instead of at once — slower, never broken — so a
  // missing token must not stop the API booting.
  cloudflareZoneId: process.env.CLOUDFLARE_ZONE_ID,
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN,
  cloudinaryUrl: required('CLOUDINARY_URL'),

  // Deliberately NOT required() — the API reference is a peripheral feature,
  // so a missing password should not take ticket sales offline. Outside
  // development, leaving either unset means the reference is not mounted at
  // all (see src/docs), so forgetting them fails closed rather than
  // publishing the docs publicly. In development neither is read: the
  // reference is served ungated.
  docsUser: process.env.DOCS_USER,
  docsPassword: process.env.DOCS_PASSWORD,
} as const

export const isDevelopment = env.nodeEnv === 'development'
