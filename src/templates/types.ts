/**
 * Field definitions for wedding templates.
 *
 * The backend owns these. The builder fetches them to generate its form, and
 * every write is validated against them, so the two can never disagree about
 * what a template accepts.
 */

export interface FieldBase {
  key: string
  label: string
  /** Form section this field appears under. */
  group: string
  required?: boolean
  placeholder?: string
  help?: string
  maxLength?: number
  /**
   * Show this field only when every condition holds. Used for the custom
   * verse fields, which depend on both the tradition and the verse choice.
   * Drives the builder, and makes `required` conditional at publish — a
   * hidden field is never demanded.
   */
  showWhen?: { key: string; equals: string[] }[]
}

export type TextField = FieldBase & { type: 'text' | 'textarea' | 'date' | 'time' | 'url' }
export type ColorField = FieldBase & { type: 'color'; default: string }
export type BooleanField = FieldBase & { type: 'boolean'; default: boolean }
export type SelectOption = {
  value: string
  label: string
  /** Lets the builder show only the options matching the chosen faith. */
  tradition?: 'muslim' | 'christian'
}

export type SelectField = FieldBase & {
  type: 'select'
  options: SelectOption[]
  default: string
}
export type ImageField = FieldBase & { type: 'image' }
export type GalleryField = FieldBase & { type: 'gallery'; max: number }

export interface ListItemField {
  key: string
  label: string
  type: 'text' | 'time' | 'textarea' | 'color' | 'select'
  placeholder?: string
  maxLength?: number
  /** Enforced per row at publish, and only on rows the couple actually filled. */
  required?: boolean
  /**
   * Required only when another item in the SAME row holds one of these
   * values. A verse taken from the reviewed library needs no words typed —
   * publishSite resolves them — but a custom one does.
   */
  requiredWhen?: { key: string; equals: string[] }
  /**
   * Show this item only when another item in the SAME row holds one of these
   * values. The builder uses it. Validation does not need it, because
   * requiredWhen already governs what is demanded.
   */
  showWhen?: { key: string; equals: string[] }
  /** Required when type is 'select'; ignored otherwise. */
  options?: SelectOption[]
  /** Starting value for a 'color' or 'select' item in a newly added row. */
  default?: string
}

export type ListField = FieldBase & {
  type: 'list'
  itemFields: ListItemField[]
  max: number
  addLabel: string
}

export type FieldDef =
  | TextField
  | ColorField
  | BooleanField
  | SelectField
  | ImageField
  | GalleryField
  | ListField

export interface TemplateGroup {
  id: string
  label: string
  /** Shown under the section heading in the builder. */
  help?: string
}

export interface TemplateDef {
  id: string
  name: string
  description: string
  /** Bump when a change would break content already published. */
  version: number
  thumbnail: string
  groups: TemplateGroup[]
  fields: FieldDef[]
}

/** Defaults for a new site, taken from the fields that declare one. */
export const defaultContent = (def: TemplateDef): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const f of def.fields) {
    if (f.type === 'color' || f.type === 'boolean' || f.type === 'select') out[f.key] = f.default
  }
  return out
}