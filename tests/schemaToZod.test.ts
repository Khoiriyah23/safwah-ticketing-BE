import { describe, expect, it } from 'vitest'
import { getTemplate } from '../src/templates/registry'
import { missingRequired, schemaToZod } from '../src/templates/schemaToZod'

const template = getTemplate('classic-gold')!

const complete = {
  partner1: 'Aisha',
  partner2: 'Yusuf',
  date: '2027-03-13',
  venueName: 'Ilara Hall',
}

describe('draft mode', () => {
  const draft = schemaToZod(template, 'draft')

  it('accepts a completely empty site', () => {
    // A couple who has just picked a template has typed nothing yet.
    expect(draft.safeParse({}).success).toBe(true)
  })

  it('accepts a half-finished site', () => {
    expect(draft.safeParse({ partner1: 'Aisha' }).success).toBe(true)
  })

  it('treats a cleared box as absent rather than invalid', () => {
    expect(draft.safeParse({ date: '', mapUrl: '', accent: '' }).success).toBe(true)
  })

  it('still rejects a value of the wrong shape', () => {
    expect(draft.safeParse({ date: '13/03/2027' }).success).toBe(false)
    expect(draft.safeParse({ accent: 'gold' }).success).toBe(false)
    expect(draft.safeParse({ mapUrl: 'not a url' }).success).toBe(false)
    expect(draft.safeParse({ showCountdown: 'yes' }).success).toBe(false)
  })

  it('drops keys the template does not define', () => {
    const out = draft.parse({ partner1: 'Aisha', injected: '<script>' })
    expect(out).not.toHaveProperty('injected')
  })

  it('enforces the gallery limit', () => {
    const urls = Array.from({ length: 13 }, (_, i) => `https://img.test/${i}.jpg`)
    expect(draft.safeParse({ gallery: urls }).success).toBe(false)
    expect(draft.safeParse({ gallery: urls.slice(0, 12) }).success).toBe(true)
  })
})

describe('publish mode', () => {
  const publish = schemaToZod(template, 'publish')

  it('refuses a site missing required fields', () => {
    expect(publish.safeParse({}).success).toBe(false)
    expect(publish.safeParse({ partner1: 'Aisha' }).success).toBe(false)
  })

  it('accepts a site with every required field', () => {
    expect(publish.safeParse(complete).success).toBe(true)
  })

  it('names the fields that are missing', () => {
    const issues = publish.safeParse({ partner1: 'Aisha' })
    expect(issues.success).toBe(false)
    if (!issues.success) {
      const keys = issues.error.issues.map((i) => i.path[0])
      expect(keys).toContain('partner2')
      expect(keys).toContain('date')
      expect(keys).toContain('venueName')
    }
  })
})

describe('conditional required', () => {
  const publish = schemaToZod(template, 'publish')

  it('does not demand a verse reference from a couple using the library', () => {
    const content = { ...complete, faith: 'muslim', verseKey: 'ar-rum-30-21' }
    expect(publish.safeParse(content).success).toBe(true)
  })

  it('does not demand anything from a couple who chose no tradition', () => {
    expect(publish.safeParse({ ...complete, faith: 'none' }).success).toBe(true)
  })

  it('demands the verse and its reference once they enter their own', () => {
    const content = { ...complete, faith: 'muslim', verseKey: 'custom' }
    const result = publish.safeParse(content)
    expect(result.success).toBe(false)
    if (!result.success) {
      const keys = result.error.issues.map((i) => i.path[0])
      expect(keys).toContain('verseText')
      expect(keys).toContain('verseSource')
    }
  })

  it('accepts a custom verse that carries its reference', () => {
    const content = {
      ...complete,
      faith: 'christian',
      verseKey: 'custom',
      verseText: 'Charity suffereth long, and is kind',
      verseSource: '1 Corinthians 13:4',
    }
    expect(publish.safeParse(content).success).toBe(true)
  })
})

describe('missingRequired', () => {
  it('lists labels a couple can act on, not field keys', () => {
    expect(missingRequired(template, {})).toContain('First name')
  })

  it('returns nothing once the site is complete', () => {
    expect(missingRequired(template, complete)).toEqual([])
  })

  it('respects the same conditional rule as the validator', () => {
    expect(missingRequired(template, { ...complete, verseKey: 'none' })).toEqual([])
    expect(
      missingRequired(template, { ...complete, faith: 'muslim', verseKey: 'custom' })
    ).toContain('Chapter and verse')
  })
})