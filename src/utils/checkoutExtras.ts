// Validation for the optional checkout extras an organizer can set on an
// event: extra questions buyers answer, and a link they are sent to after
// booking (for example a WhatsApp group). Everything is checked on the
// server, whatever the form sent.

export type CheckoutFieldType = 'text' | 'textarea' | 'select' | 'number'

export interface CheckoutField {
  id: string
  label: string
  type: CheckoutFieldType
  required: boolean
  options: string[]
}

export const MAX_CHECKOUT_FIELDS = 8

const FIELD_TYPES: readonly string[] = ['text', 'textarea', 'select', 'number']
const ID_RE = /^[a-zA-Z0-9_-]{1,40}$/

export const cleanCheckoutFields = (
  raw: unknown
): { fields: CheckoutField[] } | { error: string } => {
  if (raw === undefined || raw === null) return { fields: [] }
  if (!Array.isArray(raw)) return { error: 'Checkout questions must be a list.' }
  if (raw.length > MAX_CHECKOUT_FIELDS) {
    return { error: `You can add up to ${MAX_CHECKOUT_FIELDS} checkout questions.` }
  }

  const seen = new Set<string>()
  const fields: CheckoutField[] = []

  for (const item of raw) {
    if (!item || typeof item !== 'object') return { error: 'Invalid checkout question.' }
    const q = item as Record<string, unknown>

    const id = typeof q.id === 'string' ? q.id.trim() : ''
    if (!ID_RE.test(id) || seen.has(id)) return { error: 'Invalid checkout question.' }
    seen.add(id)

    const label = typeof q.label === 'string' ? q.label.trim() : ''
    if (!label || label.length > 80) {
      return { error: 'Each checkout question needs a title of up to 80 characters.' }
    }

    if (typeof q.type !== 'string' || !FIELD_TYPES.includes(q.type)) {
      return { error: `"${label}" has an unsupported answer type.` }
    }

    let options: string[] = []
    if (q.type === 'select') {
      const list = Array.isArray(q.options) ? q.options : []
      options = list
        .filter((o): o is string => typeof o === 'string')
        .map((o) => o.trim())
        .filter(Boolean)
      if (options.length < 2 || options.length > 20 || options.some((o) => o.length > 60)) {
        return { error: `"${label}" needs 2 to 20 choices of up to 60 characters each.` }
      }
    }

    fields.push({
      id,
      label,
      type: q.type as CheckoutFieldType,
      required: q.required === true,
      options,
    })
  }

  return { fields }
}

export const cleanPostPurchaseUrl = (
  raw: unknown
): { url: string | null } | { error: string } => {
  if (raw === undefined || raw === null) return { url: null }
  if (typeof raw !== 'string') return { error: 'The after-booking link is not valid.' }

  const value = raw.trim()
  if (!value) return { url: null }
  if (value.length > 500) return { error: 'The after-booking link is too long.' }

  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { error: 'The after-booking link must be a full https:// address.' }
  }

  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname.includes('.') ||
    parsed.username ||
    parsed.password
  ) {
    return { error: 'The after-booking link must be a full https:// address.' }
  }

  return { url: parsed.toString() }
}