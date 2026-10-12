import { resolveMx } from 'dns/promises'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

// Starter list of throwaway-mail domains. Extend it whenever abuse shows up.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
  'throwawaymail.com',
  'fakeinbox.com',
  'mintemail.com',
  'emailondeck.com',
  'mohmal.com',
])

export type EmailCheckResult =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'disposable' | 'no_mx' }

const MX_TIMEOUT_MS = 3000

const lookupMx = async (domain: string) => {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('MX lookup timed out'), { code: 'ETIMEOUT' })),
      MX_TIMEOUT_MS
    )
  })
  try {
    return await Promise.race([resolveMx(domain), timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Rejects malformed addresses, known disposable domains, and domains that
// cannot receive mail at all. DNS hiccups and timeouts are NOT treated as
// failures, so a real customer is never blocked by a flaky lookup.
export const checkEmail = async (rawEmail: string): Promise<EmailCheckResult> => {
  const email = rawEmail.trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return { ok: false, reason: 'invalid' }

  const domain = email.split('@')[1]
  if (DISPOSABLE_DOMAINS.has(domain)) return { ok: false, reason: 'disposable' }

  try {
    const records = await lookupMx(domain)
    if (records.length === 0) return { ok: false, reason: 'no_mx' }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') return { ok: false, reason: 'no_mx' }
    // anything else (timeout, SERVFAIL, ...): let the address through
  }

  return { ok: true }
}
