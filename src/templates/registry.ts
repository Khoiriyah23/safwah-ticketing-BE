import { BOARDING_FIELDS, COMMON_FIELDS, GROUPS, JOURNEY_GROUP, VERSES } from './fields'
import { renderAsoOke } from './aso-oke'
import { renderAurora } from './aurora'
import { renderBoardingPass } from './boarding-pass'
import { renderClassicGold } from './classic-gold'
import type { TemplateRenderer } from './content'
import type { TemplateDef } from './types'

/**
 * Every template Safwah offers. Both start from the same field set so a couple
 * can switch between them without losing a word they typed — only the visual
 * treatment differs, and that lives in each template's renderer.
 *
 * A template cannot exist here without one. TemplateId lists what Safwah
 * offers, TEMPLATES is typed against it, and RENDERERS must cover every id —
 * so adding a template and forgetting its renderer is a compile error rather
 * than a couple's failed publish on the morning of their wedding.
 */

export type TemplateId = 'classic-gold' | 'boarding-pass' | 'aurora' | 'aso-oke'

/**
 * A template's own colours become the couple's starting point. They may
 * change either to anything at all; the renderer works out readable text
 * from whatever they choose.
 */
const withColours = (accent: string, background: string) =>
  COMMON_FIELDS.map((f) => {
    if (f.type !== 'color') return f
    if (f.key === 'accent') return { ...f, default: accent }
    if (f.key === 'background') return { ...f, default: background }
    return f
  })

const TEMPLATES: (TemplateDef & { id: TemplateId })[] = [
  {
    id: 'classic-gold',
    name: 'Classic Gold',
    description: 'Formal and editorial. Ivory, deep ink and antique gold, with an arch motif.',
    version: 1,
    thumbnail: '/templates/classic-gold.png',
    groups: GROUPS,
    fields: withColours('#9A7634', '#F7F2E8'),
  },
  {
    id: 'boarding-pass',
    name: 'Boarding Pass',
    description:
      'A journey to forever. Lavender and deep purple, with a tear-off pass, drifting clouds and a countdown to departure.',
    version: 1,
    thumbnail: '/templates/boarding-pass.png',
    groups: [...GROUPS, JOURNEY_GROUP],
    fields: [
      ...withColours('#6B4E9B', '#EFE9F7'),
      ...BOARDING_FIELDS,
    ],
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description:
      'Cinematic and dark. A full-height photograph, oversized countdown and a quiet gold line through everything.',
    version: 1,
    thumbnail: '/templates/aurora.png',
    groups: GROUPS,
    fields: withColours('#C9A86A', '#121019'),
  },
  {
    id: 'aso-oke',
    name: 'Aso-Oke',
    description:
      'Rich and woven. The invitation opens like folded cloth, in a pattern made from the couple\'s own names and colours.',
    version: 1,
    thumbnail: '/templates/aso-oke.png',
    groups: GROUPS,
    fields: withColours('#FFB3BD', '#7A1030'),
  },
]

const RENDERERS: Record<TemplateId, TemplateRenderer> = {
  'classic-gold': renderClassicGold,
  'boarding-pass': renderBoardingPass,
  'aurora': renderAurora,
  'aso-oke': renderAsoOke,
}

// Keyed by plain string, deliberately. A template id arriving in a request or
// read off a stored site is untrusted text, and getTemplate's whole job is to
// say whether it names anything real.
const BY_ID = new Map<string, TemplateDef>(TEMPLATES.map((t) => [t.id, t]))

/** The function that turns a published site's content into its page. */
export const getRenderer = (id: string): TemplateRenderer | undefined =>
  (RENDERERS as Record<string, TemplateRenderer>)[id]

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