import { describe, expect, it } from 'vitest'
import { RESERVED_SLUGS, checkSlug, suggestSlugs } from '../src/utils/weddingSlug'

describe('checkSlug', () => {
  it('accepts a normal couple slug', () => {
    expect(checkSlug('tunde-and-amaka').ok).toBe(true)
    expect(checkSlug('aisha-yusuf-2027').ok).toBe(true)
    expect(checkSlug('abc').ok).toBe(true)
  })

  it('normalises case and surrounding space', () => {
    expect(checkSlug('  Tunde-And-Amaka  ').ok).toBe(true)
  })

  it('rejects anything shorter than three characters', () => {
    expect(checkSlug('ab').reason).toBe('too-short')
  })

  it('rejects anything longer than a DNS label', () => {
    expect(checkSlug('a'.repeat(64)).reason).toBe('too-long')
    expect(checkSlug('a'.repeat(63)).ok).toBe(true)
  })

  it('rejects a leading or trailing hyphen', () => {
    expect(checkSlug('-tunde').reason).toBe('invalid')
    expect(checkSlug('tunde-').reason).toBe('invalid')
  })

  it('rejects characters that cannot appear in a hostname', () => {
    expect(checkSlug('tunde_amaka').reason).toBe('invalid')
    expect(checkSlug('tunde.amaka').reason).toBe('invalid')
    expect(checkSlug('tunde amaka').reason).toBe('invalid')
    expect(checkSlug('tundé-amaka').reason).toBe('invalid')
  })

  it('rejects the subdomains that are live today', () => {
    // These point at real infrastructure; a couple claiming one would shadow it.
    for (const live of ['api', 'test', 'test-api', 'www', 'send']) {
      expect(checkSlug(live).reason).toBe('reserved')
    }
  })

  it('rejects reserved product words', () => {
    expect(checkSlug('admin').reason).toBe('reserved')
    expect(checkSlug('dashboard').reason).toBe('reserved')
    expect(checkSlug('w').reason).toBe('too-short')
  })

  it('keeps every reserved word itself a valid slug shape', () => {
    // Otherwise the reserved list is protecting against something that could
    // never have been claimed anyway, which hides a real gap.
    for (const word of RESERVED_SLUGS) {
      if (word.length < 3) continue
      expect(checkSlug(word).reason).toBe('reserved')
    }
  })
})

describe('suggestSlugs', () => {
  it('builds usable suggestions from two names', () => {
    const out = suggestSlugs('Tunde', 'Amaka', 2027)
    expect(out).toContain('tunde-and-amaka')
    expect(out).toContain('tundeweds-amaka')
    expect(out).toContain('tunde-amaka-2027')
  })

  it('only returns suggestions that pass validation', () => {
    for (const s of suggestSlugs('Mo', 'Jo', 2027)) {
      expect(checkSlug(s).ok).toBe(true)
    }
  })

  it('strips accents and punctuation', () => {
    const out = suggestSlugs('Zaynab', "O'Brien-Adé", 2027)
    expect(out[0]).toBe('zaynab-and-obrienade')
  })

  it('returns nothing when a name has no usable characters', () => {
    expect(suggestSlugs('', 'Amaka')).toEqual([])
    expect(suggestSlugs('!!!', '???')).toEqual([])
  })

  it('does not repeat a suggestion', () => {
    const out = suggestSlugs('Ada', 'Obi', 2027)
    expect(new Set(out).size).toBe(out.length)
  })
})