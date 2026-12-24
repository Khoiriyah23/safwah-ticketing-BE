import { describe, expect, it } from 'vitest'
import { getRenderer, listTemplates } from '../src/templates/registry'
import type { WeddingContent } from '../src/templates/content'

const content = {
  partner1: 'Aisha',
  partner2: 'Yusuf',
  letter1: 'To my forever.',
  letter2: 'And to mine.',
  colours: [{ label: 'Blue', hex: '#1F3FA8' }, { label: 'Bad', hex: '</script>' }],
} as unknown as WeddingContent

const page = (id: string, mode: 'live' | 'preview' = 'live') =>
  getRenderer(id)!({ content, siteId: 'site1', slug: 'x', mode, apiBase: 'https://api.example.test' })

describe.each(listTemplates().map((t) => t.id))('%s forms', (id) => {
  it('empties the wish form and the RSVP form once they are sent', () => {
    expect(page(id)).toMatch(/(wishForm|form)\.reset\(\);\s+var first=/)
    expect(page(id)).toContain('function rsvpRemember(){ if(form) form.reset();')
  })

  it('takes down "be the first" once a guest has written', () => {
    expect(page(id)).toContain(`document.querySelector('#wishList .note'); if(first) first.remove()`)
  })

  it('never lets the browser bring back an old reply key', () => {
    // A restored key would make a second person's reply look like a repeat of
    // the first, and they would vanish from the headcount.
    expect(page(id)).toContain('name="submissionId" autocomplete="off"')
  })

  it('has only scripts that parse', () => {
    for (const mode of ['live', 'preview'] as const) {
      for (const [, code] of page(id, mode).matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        expect(() => new Function(code)).not.toThrow()
      }
    }
  })
})

describe('aurora', () => {
  it('shows the notes each partner wrote', () => {
    expect(page('aurora')).toContain('To my forever.')
    expect(page('aurora')).toContain('And to mine.')
  })

  it('lights the page only with checked colours', () => {
    expect(page('aurora')).toContain('C=["#C9A86A","#1F3FA8"]')
  })
})
