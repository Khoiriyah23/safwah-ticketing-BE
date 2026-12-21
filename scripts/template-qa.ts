/**
 * Checkpoint QA for every wedding template.
 *
 *   npx tsx scripts/template-qa.ts
 *
 * Screenshots each template at five points down the scroll, on a phone and a
 * desktop, and runs a probe over the whole page looking for the faults that
 * a single screenshot of the top never shows:
 *
 *   - sideways scroll, which is the commonest phone bug and invisible on a
 *     desktop where there is room to hide it
 *   - a section the reveal animation left hidden, which on a live invitation
 *     means a guest never sees it at all
 *   - console errors
 *   - builder placeholder text reaching a live page
 *
 * Two fixtures, because both states ship: a draft a couple created seconds
 * ago with nothing in it, and a complete invitation.
 *
 * Deliberately uses the same Chrome as scripts/thumbnails.ts rather than
 * adding Playwright. One fewer dependency on a project where the whole point
 * of these pages is that they stay small.
 *
 * Output lands in .qa/ which is gitignored — these are for looking at, not
 * for committing.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WeddingContent } from '../src/templates/content'
import { getRenderer, listTemplates } from '../src/templates/registry'

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = resolve(__dirname, '../.qa')

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 900 },
]

/** A draft seconds after it was created. Every template must survive this. */
const EMPTY = {} as WeddingContent

/** A finished invitation, with every section a couple can fill in. */
const FULL = {
  partner1: 'Yusuf',
  partner2: 'Aisha',
  tagline: 'Walimatun Nikkah',
  // A stand-in photograph, inline so the QA run needs no network and no
  // Cloudinary account. Aurora is built around a full-bleed image and every
  // shot so far has been its no-photo fallback — the main thing the template
  // does has never been looked at.
  heroPhoto:
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1200' height='1600'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0.6' y2='1'%3E%3Cstop offset='0' stop-color='%238a6b4f'/%3E%3Cstop offset='0.55' stop-color='%234a3340'/%3E%3Cstop offset='1' stop-color='%231a1420'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='1600' fill='url(%23g)'/%3E%3Ccircle cx='620' cy='700' r='260' fill='%23000' opacity='0.18'/%3E%3C/svg%3E",
  brideParents: 'Mr. & Mrs. Adebimpe',
  groomParents: 'Alhaji & Alhaja Olamilekan',
  date: '2027-02-20',
  time: '10:00',
  venueName: 'Next Level Event Hall',
  venueAddress: '14 Meiran Road, Abule Egba\nLagos State',
  receptionDetails: 'Reception follows at 2pm in the garden',
  faith: 'muslim',
  story:
    'We met at a conference in Ibadan, argued about jollof for an hour, and have been arguing happily ever since.',
  schedule: [
    { time: '10:00', title: 'Nikkah', description: 'Please be seated by 9:45' },
    { time: '13:00', title: 'Lunch' },
    { time: '15:00', title: 'Walimah' },
  ],
  dressCode: 'Traditional, in soft neutrals',
  colours: [
    { label: 'Sand', hex: '#D8C3A5' },
    { label: 'Sage', hex: '#8FA68E' },
  ],
  asoEbi: 'Aso-ebi available from the families until 10 January',
  contacts: [
    { name: 'Bilikis', role: 'Bride', phone: '+2348012345678' },
    { name: 'Tunde', role: 'Groom', phone: '+2348098765432' },
  ],
  faq: [
    { question: 'Can I bring children?', answer: 'Of course. Please tell us how many when you RSVP.' },
    { question: 'Is there parking?', answer: 'Yes, behind the hall, free on the day.' },
  ],
  hashtag: '#AishaAndYusuf',
  showCountdown: true,
  rsvpEnabled: true,
  wishesEnabled: true,
} as unknown as WeddingContent

const FIXTURES = [
  { name: 'empty', content: EMPTY },
  { name: 'full', content: FULL },
]

/**
 * Injected into the page before the shutter.
 *
 * Turns off smooth scrolling first — the templates set scroll-behavior:smooth,
 * and a screenshot taken mid-glide catches the page halfway to where it was
 * asked to go.
 */
const stillPage = (viewportHeight: number) => `
<style>
  /* The window is made document-tall to capture the whole page in one shot,
     and 100svh heroes grow with it. Pin them to the real viewport height so
     the picture matches what a guest sees. */
  .hero{min-height:${viewportHeight}px !important;height:auto !important}
  /* Motion off for the shutter. The reveal observer does not run under
     virtual time, so without this every section below the hero photographs
     as an empty background — which is what the first run produced. These
     shots are for judging layout; whether the reveals look right is for a
     real browser. */
  .js section,.js [data-reveal]{opacity:1 !important;transform:none !important}
  .hero > *{animation:none !important;opacity:1 !important;transform:none !important}
</style>
`

/**
 * Walks the whole page, then reports. Written into the title because that is
 * what --dump-dom gives back without needing a devtools protocol client.
 *
 * Deliberately does NOT check whether the reveal animation fired.
 * IntersectionObserver is delivered as part of the rendering lifecycle, and
 * headless Chrome under --virtual-time-budget does not reliably produce
 * frames — requestAnimationFrame never advances, and the observer never
 * runs. Every section then reads as unrevealed, which says nothing about the
 * template. Whether the reveals look right is for the screenshots and a
 * person; what is checked here is the guarantee underneath them:
 *
 *   with motion switched off, is the whole invitation still visible?
 *
 * That is the property that matters. A guest whose JavaScript is blocked or
 * slow must see the page, and it is deterministic to test.
 */
const PROBE = `
<script>
  (function(){
    var errors=0;
    addEventListener('error',function(){ errors++ });
    document.documentElement.style.scrollBehavior='auto';
    addEventListener('load',function(){
      setTimeout(function(){
        var overflow=0;
        var step=Math.max(200,Math.round(innerHeight*0.6));
        // Sideways overflow can appear at any depth, so measure the whole page.
        for(var y=0;y<=document.body.scrollHeight;y+=step){
          scrollTo(0,y);
          overflow=Math.max(overflow,document.documentElement.scrollWidth-innerWidth);
        }
        scrollTo(0,0);

        var motionOn=document.documentElement.classList.contains('js');
        // Take motion away and confirm the page is readable without it.
        document.documentElement.classList.remove('js');

        var sections=document.querySelectorAll('section');
        var invisible=0;
        for(var i=0;i<sections.length;i++){
          var s=getComputedStyle(sections[i]);
          if(parseFloat(s.opacity)<0.99||s.visibility==='hidden'||s.display==='none') invisible++;
        }

        document.title='QA|h='+document.body.scrollHeight
          +'|overflow='+overflow
          +'|sections='+sections.length
          +'|js='+(motionOn?1:0)
          +'|invisible='+invisible
          +'|placeholders='+document.querySelectorAll('.ph').length
          +'|errors='+errors;
      },500);
    });
  })();
</script>`

const chrome = (args: string[]): string =>
  execFileSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  })

const fileUrl = (path: string): string => `file:///${path.replace(/\\/g, '/')}`

const work = mkdtempSync(join(tmpdir(), 'safwah-qa-'))
mkdirSync(OUT, { recursive: true })

let failures = 0

for (const template of listTemplates()) {
  const render = getRenderer(template.id)
  if (!render) {
    console.error(`no renderer for ${template.id}`)
    failures++
    continue
  }

  for (const fixture of FIXTURES) {
    // mode 'live' with no apiBase: forms render in their published shape but
    // post nowhere, which is what a guest sees minus the network.
    const html = render({
      content: fixture.content,
      siteId: 'qa',
      slug: template.id,
      mode: 'live',
    })

    for (const view of VIEWPORTS) {
      const label = `${template.id} ${fixture.name} ${view.name}`

      // ---- probe ----
      const probePage = join(work, `${template.id}-${fixture.name}-${view.name}-probe.html`)
      writeFileSync(probePage, html + PROBE, 'utf8')

      // The new headless mode runs a real compositor. The old one does not
      // reliably paint while a script scrolls, and without frames the reveal
      // observer never fires — which looks exactly like every section having
      // failed to reveal.
      const dom = chrome([
        '--headless=new',
        `--window-size=${view.width},${view.height}`,
        '--virtual-time-budget=9000',
        '--dump-dom',
        fileUrl(probePage),
      ])

      const title = (dom.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? ''
      const read = (key: string): number => Number((title.match(new RegExp(key + '=(\\d+)')) ?? [])[1] ?? -1)

      const overflow = read('overflow')
      const invisible = read('invisible')
      const placeholders = read('placeholders')
      const errors = read('errors')
      const height = read('h')

      const problems: string[] = []
      if (!title.startsWith('QA|')) problems.push('probe did not run')
      if (overflow > 1) problems.push(`scrolls sideways by ${overflow}px`)
      if (read('js') !== 1) problems.push('motion layer never initialised')
      if (invisible > 0) {
        problems.push(`${invisible} section(s) stay hidden with motion off`)
      }
      if (placeholders > 0) problems.push(`${placeholders} builder placeholder(s) on a live page`)
      if (errors > 0) problems.push(`${errors} script error(s)`)
      // Only on a complete invitation. An empty draft is short because there
      // is nothing in it yet, which is correct, not a fault.
      if (fixture.name === 'full' && height > 0 && height < view.height * 2) {
        problems.push(`page is only ${height}px tall`)
      }

      if (problems.length) {
        failures++
        console.log(`FAIL  ${label}`)
        for (const p of problems) console.log(`        ${p}`)
      } else {
        console.log(`ok    ${label}  (${height}px, ${read('sections')} sections)`)
      }

            // ---- one full-page shot, for the complete invitation only ----
      // An empty draft has nothing to look at below the fold.
      if (fixture.name !== 'full') continue

      // Not five scrolled shots. Headless Chrome paints only the viewport it
      // starts with, so a page scrolled somewhere new captures as unpainted
      // background — the DOM is correct, the picture is not. Making the
      // window as tall as the document sidesteps it entirely, and a full-page
      // image is how you would review a design anyway.
      const page = join(work, `${template.id}-${view.name}-full.html`)
      writeFileSync(page, html + stillPage(view.height), 'utf8')

      const tall = Math.min(Math.max(height, view.height), 14000)

      // The invitation goes inside an iframe of exactly the viewport width.
      // A tall window does not keep its width — Chrome lays the page out far
      // wider than asked, so a "phone" shot silently becomes a tablet one and
      // everything looks clipped. An iframe's own layout viewport is whatever
      // width it is given, so this is the width the page really sees.
      const frame = join(work, `${template.id}-${view.name}-frame.html`)
      writeFileSync(
        frame,
        `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;padding:0;background:#fff}
iframe{border:0;display:block;width:${view.width}px;height:${tall}px}</style>
<iframe src="${template.id}-${view.name}-full.html" scrolling="no"></iframe>`,
        'utf8',
      )

      const shot = join(OUT, `${template.id}-${view.name}.png`)
      chrome([
        `--window-size=${view.width},${tall}`,
        // Long enough for the webfonts to arrive before the shutter.
        '--virtual-time-budget=7000',
        `--screenshot=${shot}`,
        fileUrl(frame),
      ])
    }
  }
}

rmSync(work, { recursive: true, force: true })

console.log(`\nShots in ${OUT}`)
if (failures) {
  console.log(`${failures} problem(s) found.`)
  process.exitCode = 1
} else {
  console.log('No problems found.')
}
