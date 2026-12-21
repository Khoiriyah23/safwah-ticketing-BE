import { describe, expect, it } from 'vitest'
import { getTemplate } from '../src/templates/registry'
import { missingRequired, schemaToZod } from '../src/templates/schemaToZod'

const template = getTemplate('classic-gold')!

const complete = {
  // Groom first, matching the field labels — partner1 is "Groom's name".
  partner1: 'Yusuf',
  partner2: 'Aisha',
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

describe('verse rows', () => {
  const publish = schemaToZod(template, 'publish')

  it('lets a couple publish without choosing any verse', () => {
    expect(publish.safeParse({ ...complete, faith: 'muslim' }).success).toBe(true)
  })

  it('does not demand words for a verse taken from the library', () => {
    // The regression that hid behind a stale test. Picking from the reviewed
    // library means typing nothing — publishSite resolves the words — so
    // demanding them here locked every such couple out of publishing.
    const content = { ...complete, faith: 'muslim', verses: [{ pick: 'ar-rum-30-21' }] }
    expect(publish.safeParse(content).success).toBe(true)
  })

  it('demands the words and the reference once they enter their own', () => {
    const content = { ...complete, faith: 'muslim', verses: [{ pick: 'custom' }] }
    const result = publish.safeParse(content)
    expect(result.success).toBe(false)
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('verses.0.text')
      expect(paths).toContain('verses.0.source')
    }
  })

  it('accepts a custom verse that carries its reference', () => {
    const content = {
      ...complete,
      faith: 'christian',
      verses: [
        {
          pick: 'custom',
          text: 'Charity suffereth long, and is kind',
          source: '1 Corinthians 13:4',
        },
      ],
    }
    expect(publish.safeParse(content).success).toBe(true)
  })

  it('judges each row on its own', () => {
    const content = {
      ...complete,
      faith: 'muslim',
      verses: [{ pick: 'ar-rum-30-21' }, { pick: 'custom', text: 'Words with no reference' }],
    }
    const result = publish.safeParse(content)
    expect(result.success).toBe(false)
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('verses.1.source')
      expect(paths).not.toContain('verses.0.text')
    }
  })

  it('ignores a row the couple added and left blank', () => {
    expect(publish.safeParse({ ...complete, faith: 'muslim', verses: [{}] }).success).toBe(true)
  })
})

describe('missingRequired', () => {
  it('lists labels a couple can act on, not field keys', () => {
    // Deliberately the real label, not a key. A couple reads "Groom's name"
    // and knows which box to fill; "partner1" tells them nothing.
    expect(missingRequired(template, {})).toContain("Groom's name")
    expect(missingRequired(template, {})).toContain("Bride's name")
  })

  it('returns nothing once the site is complete', () => {
    expect(missingRequired(template, complete)).toEqual([])
  })

  it('reports only top-level gaps, leaving row detail to the validator', () => {
    // This is the short "a few details are still needed" summary. An
    // incomplete verse row reaches the couple through issues, which carries
    // the exact row and field, not through here.
    expect(missingRequired(template, { ...complete, faith: 'muslim' })).toEqual([])
    expect(missingRequired(template, {}).length).toBeGreaterThan(0)
  })
})
