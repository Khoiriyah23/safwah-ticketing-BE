/**
 * config/env throws at import time on a missing required variable, and the
 * controllers import it. These dummies let those modules load.
 *
 * They are set before dotenv runs, and dotenv does not overwrite existing
 * values — so tests never pick up real Paystack or Resend credentials even
 * on a machine that has them.
 */
process.env.NODE_ENV = 'test'
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/unused'
process.env.JWT_SECRET ??= 'test-secret'
process.env.PAYSTACK_SECRET_KEY ??= 'sk_test_not_a_real_key'
process.env.RESEND_API_KEY ??= 're_test_not_a_real_key'
process.env.EMAIL_FROM ??= 'tests@example.com'
process.env.FRONTEND_URL ??= 'http://localhost:5173'
process.env.CLOUDINARY_URL ??= 'cloudinary://key:secret@cloud'