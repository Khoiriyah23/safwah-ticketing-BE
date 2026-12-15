import { describe, expect, it } from 'vitest'
import { palette } from '../src/templates/shared'
import type { WeddingContent } from '../src/templates/content'

// Deliberately a second implementation rather than importing the one the
// palette uses. If the two ever disagree, that is exactly what this should
// catch — a test that borrows the code under test proves only that it is
// consistent with itself.
const channel = (n: number): number => {
  const s = n / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

const relativeLuminance = (hex: string): number => {
  const r = channel(parseInt(hex.slice(1, 3), 16))
  const g = channel(parseInt(hex.slice(3, 5), 16))
  const b = channel(parseInt(hex.slice(5, 7), 16))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const ratio = (a: string, b: string): number => {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

const at = (accent: string, background: string) =>
  palette({ accent, background } as WeddingContent, '#6B4E9B', '#EFE9F7')

/**
 * The best contrast any colour could reach on this background. A mid grey
 * tops out around 5:1 against both black and white, so demanding 7:1 there
 * would be demanding the impossible.
 */
const ceiling = (background: string): number =>
  Math.max(ratio('#000000', background), ratio('#FFFFFF', background))

const target = (wanted: number, background: string): number =>
  Math.min(wanted, ceiling(background))

const BACKGROUNDS: [string, string][] = [
  ['white', '#FFFFFF'],
  ['near white', '#FAF7F2'],
  ['soft blush', '#F7E4EA'],
  ['mid sage', '#8FA68E'],
  ['deep burgundy', '#5A1B2E'],
  ['near black', '#0B0B0D'],
  ['navy', '#111A3A'],
]

describe.each(BACKGROUNDS)('on a %s background', (_name, background) => {
  const p = at('#9A7634', background)

  it('keeps body text readable', () => {
    // 7:1 is the stricter of the two WCAG levels. Invitations get read on
    // phones, outdoors, by people who are not twenty-five.
    expect(ratio(p.ink, p.bg)).toBeGreaterThanOrEqual(target(7, p.bg))
  })

  it('keeps the accent readable', () => {
    expect(ratio(p.accent, p.bg)).toBeGreaterThanOrEqual(target(4.5, p.bg))
  })

  it('keeps headings readable', () => {
    expect(ratio(p.deep, p.bg)).toBeGreaterThanOrEqual(target(5.5, p.bg))
  })

  it('keeps text on the dark band readable', () => {
    // classic-gold paints text onto a band of --deep. That text cannot use
    // the page background, because the couple may have made the page dark too.
    expect(ratio(p.onDeep, p.deep)).toBeGreaterThanOrEqual(4.5)
  })

  it('returns the background the couple actually chose', () => {
    expect(p.bg).toBe(background)
  })
})

describe('the couple picking badly', () => {
  it('rescues an accent that matches the background', () => {
    const p = at('#FFFFFF', '#FFFFFF')
    expect(p.accent).not.toBe('#FFFFFF')
    expect(ratio(p.accent, p.bg)).toBeGreaterThanOrEqual(4.5)
  })

  it('rescues black on black', () => {
    const p = at('#000000', '#000000')
    expect(ratio(p.accent, p.bg)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(p.ink, p.bg)).toBeGreaterThanOrEqual(7)
  })

  it('leaves a colour that already reads alone', () => {
    // Nothing should be "corrected" when it does not need to be — their
    // choice is their choice.
    expect(at('#7A1030', '#FFFFFF').accent).toBe('#7A1030')
  })
})

describe('falling back', () => {
  it('ignores anything that is not a hex colour', () => {
    const p = palette({ accent: 'gold', background: 'blue' } as unknown as WeddingContent,
      '#6B4E9B', '#EFE9F7')
    expect(p.bg).toBe('#EFE9F7')
    expect(p.accent).toBe('#6B4E9B')
  })
})