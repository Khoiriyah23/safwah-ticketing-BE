/**
 * Renders every registered template and screenshots it, so the chooser shows
 * the real design rather than a picture someone drew once and forgot.
 *
 *   npx tsx scripts/thumbnails.ts
 *
 * Needs Chrome. Override the path with CHROME_PATH if yours is elsewhere.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WeddingContent } from '../src/templates/content'
import { getRenderer, listTemplates } from '../src/templates/registry'

const CHROME =
  process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const OUT = resolve(__dirname, '../../frontend/safwah-ticket-hub/public/templates')

// 3:4, matching the aspect ratio the chooser renders them at.
const WIDTH = 600
const HEIGHT = 800

/**
 * Deliberately no verse. The Qur'anic entries in the library are still marked
 * pending review, and a thumbnail is committed to the repo — the bismillah a
 * Muslim template renders on its own is enough to show the design.
 */
const sample = {
    // Groom first, matching the field labels — partner1 is "Groom's name".
  partner1: 'Yusuf',
  partner2: 'Aisha',
  tagline: 'Walimatun Nikkah',
  brideParents: 'Mr. & Mrs. Adebimpe',
  groomParents: 'Alhaji & Alhaja Olamilekan',
  date: '2027-02-20',
  time: '10:00',
  venueName: 'Next Level Event Hall',
  venueAddress: '14 Meiran Road, Abule Egba\nLagos State',
  faith: 'muslim',
  hashtag: '#AishaAndYusuf',
  showCountdown: true,
  rsvpEnabled: true,
} as unknown as WeddingContent

const work = mkdtempSync(join(tmpdir(), 'safwah-thumbs-'))
mkdirSync(OUT, { recursive: true })

for (const template of listTemplates()) {
  const render = getRenderer(template.id)
  if (!render) {
    console.error(`no renderer for ${template.id}`)
    process.exitCode = 1
    continue
  }

  const page = join(work, `${template.id}.html`)
  writeFileSync(
    page,
    render({
      content: sample,
      siteId: 'thumbnail',
      slug: template.id,
      // Aso-oke's cover is its best picture, and only a live page has one.
      mode: template.id === 'aso-oke' ? 'live' : 'preview',
    }),
    'utf8',
  )

  const out = join(OUT, `${template.id}.png`)

  execFileSync(
    CHROME,
    [
      '--headless',
      '--disable-gpu',
      '--hide-scrollbars',
      // Everything in its finished place, not caught halfway through moving.
      '--force-prefers-reduced-motion',
      `--window-size=${WIDTH},${HEIGHT}`,
      // Lets the webfonts arrive before the shutter. Without it the shot is
      // taken in Times New Roman.
      '--virtual-time-budget=6000',
      `--screenshot=${out}`,
      `file:///${page.replace(/\\/g, '/')}`,
    ],
    { stdio: 'ignore' },
  )

  console.log(`${template.id} -> ${out}`)
}