import { z } from 'zod'
import type { FieldDef, ListItemField, TemplateDef } from './types'
/**
 * Builds a validator from a template's fields.
 *
 * Two modes, and the difference matters:
 *   draft   - everything optional. A couple saves half-finished work constantly.
 *   publish - required fields enforced. This is the gate before a site goes live.
 *
 * Unknown keys are stripped rather than rejected, so a template that drops a
 * field doesn't break a site still carrying the old value.
 */

const HEX = /^#[0-9a-fA-F]{6}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Item fields inside a list carry their own types. Validating them all as
 * plain strings would let a colour arrive as anything at all, and a select
 * accept a value the template never offered.
 */
const itemBase = (field: ListItemField): z.ZodTypeAny => {
  switch (field.type) {
    case 'time':
      return z.string().regex(HHMM, 'Use 24-hour time, e.g. 14:30')
    case 'color':
      return z.string().regex(HEX, 'Use a hex colour such as #9A7634')
    case 'select':
      return field.options?.length
        ? z.enum(field.options.map((o) => o.value) as [string, ...string[]])
        : z.string().max(120)
    case 'textarea':
      return z.string().max(field.maxLength ?? 2000)
    case 'text':
      return z.string().max(field.maxLength ?? 200)
  }
}

const base = (field: FieldDef): z.ZodTypeAny => {
  switch (field.type) {
    case 'text':
      return z.string().max(field.maxLength ?? 200)
    case 'textarea':
      return z.string().max(field.maxLength ?? 2000)
    case 'url':
      // A web address only. url() on its own also accepts javascript: links.
      return z.string().url().max(600).regex(/^https?:\/\//i, 'Use a link that starts with https://')
    case 'date':
      return z.string().regex(ISO_DATE, 'Use the date picker')
    case 'time':
      return z.string().regex(HHMM, 'Use 24-hour time, e.g. 14:30')
    case 'color':
      return z.string().regex(HEX, 'Use a hex colour such as #9A7634')
    case 'boolean':
      return z.boolean()
    case 'select':
      return z.enum(field.options.map((o) => o.value) as [string, ...string[]])
    case 'image':
      return z.string().url().max(600)
    case 'gallery':
      return z.array(z.string().url().max(600)).max(field.max)
    case 'list':
      return z
        .array(
          z
            .object(
              Object.fromEntries(
                field.itemFields.map((f) => [f.key, itemBase(f).optional().or(z.literal(''))])
              )
            )
            .strip()
        )
        .max(field.max)
  }
}

export type ValidationMode = 'draft' | 'publish'

/**
 * A field only applies when its showWhen conditions hold. The custom-verse
 * fields are required, but only once the couple has actually chosen to enter
 * their own — demanding a chapter and verse from someone who picked from the
 * library would be nonsense.
 */
const applies = (field: FieldDef, content: Record<string, unknown>): boolean =>
  !field.showWhen || field.showWhen.every((c) => c.equals.includes(String(content[c.key] ?? '')))

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)

export const schemaToZod = (def: TemplateDef, mode: ValidationMode) => {
  const shape: Record<string, z.ZodTypeAny> = {}

  // Everything is optional in the shape. An empty string is how a cleared
  // box arrives, so treat it as absent rather than as a value failing a
  // regex. Required is handled below, where the content is visible.
  for (const field of def.fields) {
    shape[field.key] = base(field).optional().or(z.literal('')).or(z.null())
  }

  const object = z.object(shape).strip()
  if (mode === 'draft') return object

  return object.superRefine((value, ctx) => {
    const content = value as Record<string, unknown>
    for (const field of def.fields) {
      if (!applies(field, content)) continue

      if (field.required && isEmpty(content[field.key])) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field.key],
          message: `${field.label} is needed before you can publish`,
        })
      }

      // A list's rows carry required fields of their own. A verse without its
      // source is the one thing that must never reach a published page, so it
      // is checked row by row — but only on rows the couple actually started,
      // since an empty row is just an unused slot.
      if (field.type === 'list' && Array.isArray(content[field.key])) {
        const rows = content[field.key] as Record<string, unknown>[]
        rows.forEach((row, index) => {
          if (!row || Object.values(row).every(isEmpty)) return
          for (const item of field.itemFields) {
            // requiredWhen reads a sibling in this same row, so one row can
            // demand a field while the row beneath it does not.
            const demanded = item.requiredWhen
              ? item.requiredWhen.equals.includes(String(row[item.requiredWhen.key] ?? ''))
              : Boolean(item.required)
            if (!demanded || !isEmpty(row[item.key])) continue
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [field.key, index, item.key],
              message: `${item.label} is needed on ${field.label}, row ${index + 1}`,
            })
          }
        })
      }
    }
  })
}

/** Required fields a site is still missing, for the publish error message. */
export const missingRequired = (def: TemplateDef, content: Record<string, unknown>): string[] =>
  def.fields
    .filter((f) => f.required && applies(f, content) && isEmpty(content[f.key]))
    .map((f) => f.label)