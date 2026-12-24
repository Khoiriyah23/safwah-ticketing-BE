import { describe, expect, it } from 'vitest'
import { getRenderer, listTemplates } from '../src/templates/registry'
import { FIT_NAMES } from '../src/templates/fitNames'
import type { WeddingContent } from '../src/templates/content'

const content = { partner1: 'Oluwadamilola', partner2: 'Sumayyah' } as unknown as WeddingContent

describe.each(listTemplates().map((t) => t.id))('%s names', (id) => {
  it.each(['live', 'preview'] as const)('fits them to the screen once, in %s', (mode) => {
    const html = getRenderer(id)!({ content, siteId: 'site1', slug: 'x', mode })
    expect(html.split(FIT_NAMES).length - 1).toBe(1)
    // The names sit in the one h1 the script looks for.
    expect(html.match(/<h1/g)).toHaveLength(1)
  })
})
