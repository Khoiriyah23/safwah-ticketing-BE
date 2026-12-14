import { BOARDING_FIELDS, COMMON_FIELDS, GROUPS, JOURNEY_GROUP, VERSES } from './fields'
import type { TemplateDef } from './types'

/**
 * Every template Safwah offers. Both start from the same field set so a couple
 * can switch between them without losing a word they typed — only the visual
 * treatment differs, and that lives in the frontend renderer.
 */

const TEMPLATES: TemplateDef[] = [
  {
    id: 'classic-gold',
    name: 'Classic Gold',
    description: 'Formal and editorial. Ivory, deep ink and antique gold, with an arch motif.',
    version: 1,
    thumbnail: '/templates/classic-gold.jpg',
    groups: GROUPS,
    fields: COMMON_FIELDS.map((f) =>
      f.key === 'accent' && f.type === 'color' ? { ...f, default: '#9A7634' } : f
    ),
  },
  {
    id: 'boarding-pass',
    name: 'Boarding Pass',
    description:
      'A journey to forever. Lavender and deep purple, with a tear-off pass, drifting clouds and a countdown to departure.',
    version: 1,
    thumbnail: '/templates/boarding-pass.jpg',
    groups: [...GROUPS, JOURNEY_GROUP],
    fields: [
      ...COMMON_FIELDS.map((f) =>
        f.key === 'accent' && f.type === 'color' ? { ...f, default: '#6B4E9B' } : f
      ),
      ...BOARDING_FIELDS,
    ],
  },
  {
    id: 'garden-romance',
    name: 'Garden Romance',
    description: 'Soft and warm. Blush, sage and cream, with a lighter, more open layout.',
    version: 1,
    thumbnail: '/templates/garden-romance.jpg',
    groups: GROUPS,
    fields: COMMON_FIELDS.map((f) =>
      f.key === 'accent' && f.type === 'color' ? { ...f, default: '#8C9A8E' } : f
    ),
  },
]

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]))

export const listTemplates = (): TemplateDef[] => TEMPLATES
export const getTemplate = (id: string): TemplateDef | undefined => BY_ID.get(id)
export const isTemplateId = (id: string): boolean => BY_ID.has(id)

/** Resolves a stored verse key into the full verse for the renderer. */
export const resolveVerse = (key: unknown) =>
  typeof key === 'string' ? (VERSES.find((v) => v.value === key) ?? null) : null

/**
 * The reviewed verse library, handed to the builder so it can resolve a
 * chosen row exactly the way publishSite does. Without this the live preview
 * would render something different from what actually publishes.
 */
export const listVerses = () => VERSES