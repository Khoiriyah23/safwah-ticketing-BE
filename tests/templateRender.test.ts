import { describe, expect, it } from 'vitest'
import { getRenderer, getTemplate, listTemplates } from '../src/templates/registry'
import type { WeddingContent } from '../src/templates/content'

const complete = {
  partner1: 'Aisha',
  partner2: 'Yusuf',
  tagline: 'Waleematul Nikkah',
  date: '2027-02-20',
  time: '10:00',
  venueName: 'Next Level Event Hall',
  venueAddress: '14 Meiran Road, Abule Egba\nLagos State',
  faith: 'muslim',
  story: 'We met at a book fair in Yaba, arguing over the last copy of a tafsir.',
  schedule: [
    { time: '09:30', title: 'Guests seated' },
    { time: '10:00', title: 'Nikkah ceremony' },
  ],
  hashtag: '#AishaAndYusuf2027',
  showCountdown: true,
  rsvpEnabled: true,
} as unknown as WeddingContent

const options = {
  siteId: '68f1c0ffee0000000000abcd',
  slug: 'aisha-yusuf',
  mode: 'live' as const,
  apiBase: 'https://api.safwahtickets.com/api/weddings',
}

describe('the registry', () => {
  // The garden-romance case: a template offered to couples with nothing to
  // render it. The TemplateId union makes that a compile error, and this
  // makes it a test failure too — the two guards cost nothing together.
  it('has a renderer for every template it offers', () => {
    for (const template of listTemplates()) {
      expect(getRenderer(template.id), `no renderer for ${template.id}`).toBeTypeOf('function')
    }
  })

  it('offers nothing a couple cannot publish', () => {
    expect(listTemplates().length).toBeGreaterThan(0)
    for (const template of listTemplates()) {
      expect(getTemplate(template.id)).toBeDefined()
    }
  })
})

describe.each(listTemplates().map((t) => t.id))('%s', (templateId) => {
  const render = getRenderer(templateId)!

  it('produces a complete document', () => {
    const html = render({ content: complete, ...options })
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html.trimEnd().endsWith('</html>')).toBe(true)
  })

  it('renders an untouched site rather than throwing', () => {
    // A couple can publish the moment the required fields are in. Everything
    // optional being absent must not break the page.
    const html = render({ content: {} as WeddingContent, ...options })
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
  })

  it('leaves no unfilled holes', () => {
    const html = render({ content: complete, ...options })
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('[object Object]')
    // Not toContain: both countdown scripts legitimately call isNaN().
    expect(html).not.toMatch(/(?<!is)NaN/)
  })

  it('points the RSVP form at the real endpoint', () => {
    const html = render({ content: complete, ...options })
    expect(html).toContain(`${options.apiBase}/sites/${options.siteId}/rsvp`)
  })

  it('escapes anything the couple types', () => {
    const html = render({
      content: {
        ...complete,
        partner1: '<script>alert(1)</script>',
        venueName: '" onload="alert(2)',
        hashtag: "';alert(3);//",
      } as unknown as WeddingContent,
      ...options,
    })
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).not.toContain('" onload="alert(2)')
  })

  it('applies the lettering the couple chose', () => {
    const html = render({
      content: { ...complete, fonts: 'dramatic' } as unknown as WeddingContent,
      ...options,
    })
    // Both halves have to land: the family in the Google Fonts request, and
    // the family in the CSS that uses it.
    expect(html).toContain('Bodoni+Moda')
    expect(html).toContain('Bodoni Moda')
    expect(html).toContain('Italianno')
  })

  it('carries a submission key so a double tap is not a second guest', () => {
    const html = render({ content: complete, ...options })
    expect(html).toContain('name="submissionId"')
    expect(html).toContain('crypto.randomUUID')
  })

  it('disables the form in preview so a draft cannot collect replies', () => {
    const html = render({ content: complete, ...options, mode: 'preview', apiBase: undefined })
    expect(html).toContain('<fieldset disabled>')
  })
})