import { describe, expect, it } from 'vitest'
import type { WeddingContent } from '../src/templates/content'
import { getRenderer, listTemplates } from '../src/templates/registry'
import { FONT_OPTIONS, fontsFor } from '../src/templates/shared'

const couple = (extra: Partial<WeddingContent>): WeddingContent => ({
  partner1: 'Yusuf',
  partner2: 'Aisha',
  ...extra,
})

const familyOf = (css: string) => css.split(',')[0].replace(/"/g, '')

describe('names with dotted letters', () => {
  it('leaves every other couple exactly as they were', () => {
    expect(fontsFor(couple({ fonts: 'editorial' })).display).toContain('DM Serif Display')
    expect(fontsFor(couple({ fonts: 'dramatic' })).display).toContain('Bodoni Moda')
    // Plain accents are in the original faces, so they are no reason to swap.
    expect(fontsFor(couple({ partner1: 'Adébáyò' })).display).toContain('DM Serif Display')
  })

  it.each(['Ọláṣubòmí', 'Ṣadé', 'Ẹniọlá', 'Ịfẹ́', 'Ụzọ', 'Kọ́ǹpẹ́'])('swaps the headline face for %s', (name) => {
    expect(fontsFor(couple({ partner1: name })).display).toContain('Playfair')
    expect(fontsFor(couple({ partner2: name })).display).toContain('Playfair')
  })

  it('counts the families too, since they share the headline face', () => {
    expect(fontsFor(couple({ groomParents: 'Mr. & Mrs. Ọlátúnjí' })).display).toContain('Playfair')
  })

  it('recognises a letter sent as two characters', () => {
    expect(fontsFor(couple({ partner1: 'Ṣadé'.normalize('NFD') })).display).toContain('Playfair')
  })

  it('falls back safely when the lettering is missing or unknown', () => {
    expect(fontsFor({}).display).toContain('DM Serif Display')
    expect(fontsFor(couple({ fonts: 'nonsense' })).display).toContain('DM Serif Display')
    expect(fontsFor(couple({ fonts: 'constructor' })).display).toContain('DM Serif Display')
  })

  // Asking CSS for a family the page never loads falls back without a word,
  // so the request and the stylesheet have to agree for every style.
  it.each(FONT_OPTIONS.map((o) => o.value))('loads every face it uses in %s', (fonts) => {
    for (const partner1 of ['Yusuf', 'Ṣadé']) {
      const set = fontsFor(couple({ fonts, partner1 }))
      for (const css of [set.display, set.body, set.script]) {
        expect(set.query).toContain(`family=${familyOf(css).replace(/ /g, '+')}`)
      }
    }
  })

  it.each(listTemplates().map((t) => t.id))('reaches the page in %s', (id) => {
    const html = getRenderer(id)!({
      content: couple({ partner1: 'Ọláṣubòmí' }),
      siteId: 'test',
      slug: 'test',
      mode: 'live',
    })
    expect(html).toContain('family=Playfair:wght@700')
    expect(html).not.toContain('DM Serif Display')
  })
})
