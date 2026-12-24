import { env } from '../config/env'
import { getTemplate, listTemplates } from '../templates/registry'
import { schemaToZod } from '../templates/schemaToZod'
import type { FieldDef, TemplateDef } from '../templates/types'

/**
 * Turns a sentence or two from a couple into a filled-in draft.
 *
 * The model never writes HTML. It fills the same content object the builder
 * form fills, which then goes through the same validator and the same
 * renderer as every hand-made site. So a bad generation can produce a plain
 * page, never a broken one, and never an injected one — the renderer's
 * escaping and palette maths are untouched by any of this.
 *
 * Everything it produces is a starting point. The couple opens the builder
 * afterwards and changes whatever they want; the value is in not facing an
 * empty form, which is where people give up.
 */

/**
 * The only keys a model may fill.
 *
 * Deliberately no names, no date, no venue, no address, no phone number, no
 * photographs and no personal letters. Those are facts about a real wedding
 * or words that should be the couple's own. A model that invents a venue
 * writes a confident lie onto an invitation hundreds of people will act on,
 * and that is far worse than an empty field.
 */
const AI_FIELDS = new Set([
  'faith',
  'tagline',
  'dressCode',
  'hashtag',
  'colours',
  'asoEbi',
  'accent',
  'background',
  'fonts',
])

/**
 * Deliberately absent above: schedule, faq and story.
 *
 * Not forbidden in the prompt — absent from the schema, so the model
 * cannot return them at all. Testing showed it either ignored times the
 * couple had given or invented times they had not, and a wrong hour on a
 * wedding invitation is acted on by hundreds of people. The faq answers
 * questions the couple never decided, and the story field was filled by
 * copying their own words back at them.
 *
 * Design is what it is good at. The couple writes the facts.
 */

/** What the model may be asked for, across every template Safwah offers. */
const fillableFields = (): FieldDef[] => {
  const seen = new Map<string, FieldDef>()
  for (const def of listTemplates()) {
    for (const field of def.fields) {
      if (AI_FIELDS.has(field.key) && !seen.has(field.key)) seen.set(field.key, field)
    }
  }
  return [...seen.values()]
}

type JsonSchema = Record<string, unknown>

/**
 * A field definition becomes a schema entry.
 *
 * Derived rather than written out, so a field added to fields.ts is offered
 * to the model automatically and one removed stops being asked for. The two
 * can never drift apart, which is the same reasoning behind schemaToZod.
 *
 * Note what cannot be expressed here: the response schema has no pattern
 * support, so an HH:MM time or a hex colour can only be asked for in the
 * description. The model does get them wrong. That is what the validation
 * pass below is for — the schema shapes the answer, it does not guarantee it.
 */
const fieldToSchema = (field: FieldDef): JsonSchema | null => {
  const described = (description: string): JsonSchema => ({ type: 'string', description })

  switch (field.type) {
    case 'text':
      return described(`${field.label}. At most ${field.maxLength ?? 200} characters.`)
    case 'textarea':
      return described(`${field.label}. At most ${field.maxLength ?? 2000} characters.`)
    case 'time':
      return described(`${field.label}. 24-hour time such as 14:30, never words.`)
    case 'color':
      return described(`${field.label}. A six-digit hex colour such as #9A7634.`)
    case 'boolean':
      return { type: 'boolean', description: field.label }
    case 'select':
      return {
        type: 'string',
        description: field.label,
        enum: field.options.map((o) => o.value),
      }
    case 'list': {
      const properties: JsonSchema = {}
      for (const item of field.itemFields) {
        const entry =
          item.type === 'time'
            ? described(`${item.label}. 24-hour time such as 14:30, never words.`)
            : item.type === 'color'
              ? described(`${item.label}. A six-digit hex colour such as #9A7634.`)
              : item.type === 'select'
                ? {
                    type: 'string',
                    description: item.label,
                    enum: (item.options ?? []).map((o) => o.value),
                  }
                : described(`${item.label}. At most ${item.maxLength ?? 200} characters.`)
        properties[item.key] = entry
      }
      return {
        type: 'array',
        description: `${field.label}. At most ${field.max} rows.`,
        items: { type: 'object', properties },
      }
    }
    default:
      // date, url, image and gallery are facts or uploads. Never generated.
      return null
  }
}

const responseSchema = (): JsonSchema => {
  const content: JsonSchema = {}
  for (const field of fillableFields()) {
    const entry = fieldToSchema(field)
    if (entry) content[field.key] = entry
  }

  return {
    type: 'object',
    properties: {
      template: {
        type: 'string',
        description: 'Which template suits them best.',
        enum: listTemplates().map((t) => t.id),
      },
      templateReason: {
        type: 'string',
        description: 'One sentence, shown to the couple, saying why this template suits them.',
      },
      content: { type: 'object', properties: content },
    },
    required: ['template', 'templateReason', 'content'],
  }
}

/**
 * The instructions.
 *
 * The template list is read from the registry rather than written here, so a
 * fourth template becomes selectable the moment it is registered.
 *
 * The rules exist because of what the models actually did on this task, not
 * as a precaution. Every one of them is a failure observed in testing: a
 * dark navy background chosen behind a template whose identity is ivory, a
 * tagline that was the brief summarised back, "Afternoon" in a field that
 * takes HH:MM, and the couple's own words copied verbatim into the story.
 */
const buildPrompt = (brief: string): string => {
  const templates = listTemplates()
    .map((t) => `- ${t.id}: ${t.description}`)
    .join('\n')

  return `You are filling in a wedding invitation website for a Nigerian couple.

They described their wedding like this:
"""
${brief}
"""

Your job has two halves, and the first matters more.

FIRST: put everything they told you into the right field.
A colour they named goes in the palette. A dress code they described goes
in the dress code. Leaving out something they actually said is the worst
thing you can do here.

SECOND: choose a template and the design, from what they described.

${templates}

Worked example. If a couple wrote:
  "Church wedding at Chapel of Resurrection, 10am, reception 1pm at Oriental.
   We want something simple. Our colours are sage green and cream. Dress
   smart, no jeans."

then a good answer fills:
  tagline: "Holy Matrimony"
  faith: "christian"
  colours: [{ label: "Sage", hex: "#9CAF88" }, { label: "Cream", hex: "#F5EFE0" }]
  dressCode: "Smart. Please no jeans."
  accent and background chosen to suit the template picked

and leaves out the names, the date, the venues, the times and the address.
Those are facts, none of them are yours to write, and the couple fills them
in themselves on a form that already has their design done.

The rest, briefly:
- Never invent a fact. No name, date, venue, address, phone number or amount.
- Colours must suit the template you chose. An ivory template keeps a light
  background; put a colour they asked for into the accent or the palette.
- A tagline is a short phrase — "Waleematun Nikkah", "Holy Matrimony", "Two
  families, one home". Never a sentence summarising what they told you.
- Faith only when plain: nikkah or walimah is muslim, church is christian.
  If they did not say, leave it out rather than guessing.
- Leave a field out rather than filling it with an empty string.
- Plain Nigerian English. No flowery filler, nothing a real couple would be
  embarrassed to show their family.`
}

export interface DraftResult {
  templateId: string
  templateReason: string
  content: Record<string, unknown>
  /** Fields the model filled badly, dropped before the couple ever saw them. */
  dropped: string[]
  provider: string
  ms: number
}

/**
 * A provider is a function from prompt and schema to parsed JSON.
 *
 * Gemini is here because it is what Safwah can reach today. The interface
 * exists so that swapping it is a config change rather than a rewrite — the
 * prompt, the schema, the validation and the endpoint all stay as they are.
 */
export interface DraftProvider {
  name: string
  generate(prompt: string, schema: JsonSchema): Promise<unknown>
}

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

/** Normal answers take about three seconds. Past this, nobody is still waiting. */
const GEMINI_TIMEOUT_MS = 15_000
const GEMINI_RETRY_DELAY_MS = 1_000

/**
 * One retry, and only on a 503.
 *
 * The lite model answers "experiencing high demand" intermittently, and it
 * did so twice in testing. Nothing else is retried: a bad key or a spent
 * quota fails the same way twice, and retrying a timeout doubles the wait.
 */
const fetchGemini = async (url: string, init: RequestInit): Promise<Response> => {
  const attempt = () =>
    fetch(url, { ...init, signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) })

  const first = await attempt()
  if (first.status !== 503) return first

  // Unread bodies hold their connection open.
  await first.body?.cancel().catch(() => undefined)
  await new Promise((resolve) => setTimeout(resolve, GEMINI_RETRY_DELAY_MS))
  return attempt()
}

/**
 * Note the model choice. The heavier Gemini models took two to three minutes
 * on this task and chose worse colours; the lite model answers in about three
 * seconds and reasoned about the template's own palette correctly. Pinned
 * rather than tracking "latest", because a model that silently changes under
 * a live feature is a bug waiting for a couple to find.
 */
const gemini = (apiKey: string, model: string): DraftProvider => ({
  name: `gemini:${model}`,
  async generate(prompt, schema) {
    const response = await fetchGemini(`${GEMINI_URL}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
      }),
    })

    if (!response.ok) {
      // The body carries the real reason — an overloaded model, a key without
      // access, a model withdrawn from new keys. Worth keeping in the log.
      const detail = await response.text().catch(() => '')
      throw new Error(`Gemini ${response.status}: ${detail.slice(0, 300)}`)
    }

    const body = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[]
    }
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text
    if (!text) throw new Error('Gemini returned no content')

    return JSON.parse(text)
  },
})

export const getProvider = (): DraftProvider | null => {
  if (env.geminiApiKey) return gemini(env.geminiApiKey, env.aiDraftModel)
  return null
}

/**
 * Keeps the good fields and drops the bad ones.
 *
 * Validating the whole object at once would mean one prose time in one
 * schedule row throws away a perfectly good tagline, palette and template
 * choice along with it. A model gets some fields wrong and most fields
 * right, so the useful behaviour is to keep what passed.
 */
const validateKeepingWhatPasses = (
  def: TemplateDef,
  raw: Record<string, unknown>
): { content: Record<string, unknown>; dropped: string[] } => {
  const schema = schemaToZod(def, 'draft')
  const candidate = { ...raw }
  const dropped: string[] = []

  // Each pass removes the fields that failed and tries again. Bounded by the
  // field count, so it always terminates.
  for (let attempt = 0; attempt <= Object.keys(raw).length; attempt += 1) {
    const result = schema.safeParse(candidate)
    if (result.success) {
      return { content: result.data as Record<string, unknown>, dropped }
    }

    const offenders = new Set(
      result.error.issues
        .map((issue) => issue.path[0])
        .filter((key): key is string => typeof key === 'string')
    )
    if (offenders.size === 0) break

    for (const key of offenders) {
      delete candidate[key]
      dropped.push(key)
    }
  }

  return { content: {}, dropped }
}

/** An empty string from a model means "I had nothing", not a cleared box. */
const stripEmpty = (value: unknown): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  if (!value || typeof value !== 'object') return out

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === null || entry === undefined || entry === '') continue
    if (Array.isArray(entry)) {
      const rows = entry
        .map((row) => (row && typeof row === 'object' ? stripEmpty(row) : row))
        .filter((row) => row && typeof row === 'object' && Object.keys(row).length > 0)
      if (rows.length) out[key] = rows
      continue
    }
    out[key] = entry
  }
  return out
}

export const draftWeddingContent = async (brief: string): Promise<DraftResult> => {
  const provider = getProvider()
  if (!provider) throw new Error('No AI provider is configured')

  const started = Date.now()
  const parsed = (await provider.generate(buildPrompt(brief), responseSchema())) as {
    template?: unknown
    templateReason?: unknown
    content?: unknown
  }

  // A model choosing a template that does not exist is the one failure that
  // cannot be salvaged by dropping a field, so it falls back rather than
  // erroring — the couple still gets a filled-in draft.
  const requested = typeof parsed.template === 'string' ? parsed.template : ''
  const def = getTemplate(requested) ?? getTemplate('classic-gold')!

  const { content, dropped } = validateKeepingWhatPasses(def, stripEmpty(parsed.content))

  return {
    templateId: def.id,
    templateReason:
      typeof parsed.templateReason === 'string' ? parsed.templateReason.slice(0, 300) : '',
    content,
    dropped,
    provider: provider.name,
    ms: Date.now() - started,
  }
}
