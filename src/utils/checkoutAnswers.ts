// Server-side validation of a buyer's answers to the organizer's checkout
// questions. The browser is never trusted: answers are matched to the
// event's own questions, checked against each question's rules, and stored
// with a snapshot of the question wording so they stay readable if the
// organizer changes the questions later.

export interface CheckoutAnswer {
  questionId: string
  label: string
  value: string
}

interface FieldLike {
  id: string
  label: string
  type: string
  required?: boolean
  options?: string[]
}

const MAX_TEXT = 200
const MAX_TEXTAREA = 1000
const MAX_NUMBER = 30

export const cleanCheckoutAnswers = (
  fields: ReadonlyArray<FieldLike> | undefined | null,
  raw: unknown
): { answers: CheckoutAnswer[] } | { error: string } => {
  if (!fields || fields.length === 0) return { answers: [] }

  const given = new Map<string, string>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const a = item as { questionId?: unknown; value?: unknown }
      if (typeof a.questionId === 'string' && (typeof a.value === 'string' || typeof a.value === 'number')) {
        given.set(a.questionId, String(a.value))
      }
    }
  }

  const answers: CheckoutAnswer[] = []
  for (const f of fields) {
    const value = (given.get(f.id) ?? '').trim()

    if (!value) {
      if (f.required) return { error: `Please answer "${f.label}".` }
      continue
    }

    if (f.type === 'select') {
      if (!(f.options ?? []).includes(value)) {
        return { error: `Please choose a valid option for "${f.label}".` }
      }
    } else if (f.type === 'number') {
      if (!/^-?\d+(\.\d+)?$/.test(value) || value.length > MAX_NUMBER) {
        return { error: `"${f.label}" must be a number.` }
      }
    } else {
      const max = f.type === 'textarea' ? MAX_TEXTAREA : MAX_TEXT
      if (value.length > max) {
        return { error: `"${f.label}" is too long (up to ${max} characters).` }
      }
    }

    answers.push({ questionId: f.id, label: f.label, value })
  }

  return { answers }
}
