import type { RenderOptions, TemplateRenderer, WeddingContent } from './content'
import {
  coupleNames,
  esc,
  fontsFor,
  formatDate,
  galleryImages,
  googleCalendarUrl,
  img,
  isRtl,
  mapsUrl,
  palette,
  rsvpOpen,
  safeColor,
  scheduleItems,
  startIso,
  SUBMISSION_ID_FIELD,
  RSVP_ONCE,
  SUBMISSION_ID_INIT,  
  MOTION_CSS,
  MOTION_INIT,
} from './shared'

/**
 * boarding-pass — the journey template.
 *
 * Every label on the pass is a theme label with a default, never a fact the
 * couple is forced to invent. An untouched pass still reads correctly, which
 * is what keeps the flight metaphor from becoming a form to fill in.
 *
 * Nothing here depends on JavaScript to be readable. The clouds drift, the
 * countdown ticks and the sections fade in, but with scripting off the whole
 * invitation still renders and the FAQ still opens.
 */

// The template's own background, and now only a starting point: the couple
// can change it to anything, and palette() works the rest out from there.
const SKY = '#EFE9F7'

const initialsOf = (c: WeddingContent): string[] =>
  [c.partner1, c.partner2].map((n) => (n ?? '').trim().charAt(0).toUpperCase()).filter(Boolean)

/** Escapes the characters that would break an ICS line. */
const ics = (value: string): string => value.replace(/([,;\\])/g, '\\$1').replace(/\r?\n/g, '\\n')

export const renderBoardingPass: TemplateRenderer = ({ content, siteId, mode, apiBase }: RenderOptions) => {
  const c = content ?? {}
  const preview = mode === 'preview'
  const p = palette(c, '#6B4E9B', SKY)
  const f = fontsFor(c)

  const has = (v: string | undefined): boolean => Boolean(v && v.trim())
  const ph = (v: string | undefined, placeholder: string): string =>
    v ? esc(v) : preview ? `<span class="ph">${esc(placeholder)}</span>` : ''

  const names = coupleNames(c)
  const letters = initialsOf(c)
  const iso = startIso(c)
  const when = iso ? new Date(iso) : null
  const maps = mapsUrl(c)
  const gcal = googleCalendarUrl(c)

  const verses = (c.verses ?? []).filter((v) => v && v.text)
  const anyRtl = verses.some((v) => isRtl(v.text))
  const muslim = c.faith === 'muslim'

  const items = scheduleItems(c)
  const photos = galleryImages(c)
  const colours = (c.colours ?? []).filter((x) => x && (x.label || x.hex))
  const contacts = (c.contacts ?? []).filter((x) => x && (x.name || x.phone))
  const faq = (c.faq ?? []).filter((x) => x && x.question && x.answer)

  const showCountdown = c.showCountdown !== false && Boolean(iso)
  const showRsvp = rsvpOpen(c) && (preview || Boolean(apiBase))
  const showWishes = c.wishesEnabled !== false && (preview || Boolean(apiBase))

  // Defaults that make an untouched pass look deliberate rather than blank.
  const airline = c.airline?.trim() || (letters.length === 2 ? `${letters[0]} & ${letters[1]} Airways` : 'Forever Airways')
  const flightCode =
    c.flightCode?.trim() ||
    (letters.length === 2 && c.date ? `${letters[0]}${letters[1]} ${c.date.slice(8, 10)}${c.date.slice(5, 7)}` : '')
  const originCode = c.originCode?.trim() || 'NOW'
  const originLabel = c.originLabel?.trim() || 'Today'
  const destCode = c.destCode?.trim() || 'FVR'
  const destLabel = c.destLabel?.trim() || 'Forever'
  const gate = c.gate?.trim() || c.venueName || ''
  const ticketClass = c.ticketClass?.trim() || c.tagline || ''
  const seatNote = c.seatNote?.trim() || 'Reserved for you'
  const boardingNote = c.boardingNote?.trim() || 'Strictly by invitation'

  const dateLong = formatDate(c, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const datePass = formatDate(c, { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()
  const timeText = formatDate(c, { hour: 'numeric', minute: '2-digit', hour12: true })

  // Calendar file, built inline so there is nothing to fetch.
  let icsHref = ''
  if (when) {
    const end = new Date(when.getTime() + 4 * 60 * 60 * 1000)
    const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const body = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Safwah//Wedding//EN',
      'BEGIN:VEVENT',
      `UID:${siteId}@safwahtickets.com`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(when)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${ics(names ? `Wedding of ${names}` : 'Wedding')}`,
      `LOCATION:${ics([c.venueName, c.venueAddress].filter(Boolean).join(', '))}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    icsHref = `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`
  }

  const fonts = [
    f.query,
    // Space Mono stays whatever the couple chooses: the ticket lettering is
    // the template, not a preference.
    'family=Space+Mono:wght@400;700',
    ...(anyRtl ? ['family=Amiri:wght@400;700'] : []),
  ].join('&')

  const description = [names, dateLong, c.venueName].filter(Boolean).join(' \u00B7 ')
  const clouds = '<i></i><i></i><i></i><i></i><i></i>'

  const pass = `
  <section class="wrap reveal">
    <div class="pass">
      <div class="pass-head">
        <span>\u2726 ${esc(airline)}</span>
        <span>Boarding Pass</span>
      </div>
      <div class="pass-body">
        <div class="route">
          <div class="end">
            <b>${esc(originCode)}</b>
            <i>${esc(originLabel)}</i>
          </div>
          <div class="arc"><span>\u2708</span></div>
          <div class="end right">
            <b>${esc(destCode)}</b>
            <i>${esc(destLabel)}</i>
          </div>
        </div>
        <dl class="grid">
          <div class="wide"><dt>Passengers</dt><dd>${ph(names, 'Your names')}</dd></div>
          ${flightCode ? `<div><dt>Flight</dt><dd>${esc(flightCode)}</dd></div>` : ''}
          ${datePass ? `<div><dt>Date</dt><dd>${esc(datePass)}</dd></div>` : ''}
          ${timeText ? `<div><dt>Boarding</dt><dd>${esc(timeText)}</dd></div>` : ''}
          ${gate ? `<div><dt>Gate</dt><dd>${esc(gate)}</dd></div>` : ''}
          ${ticketClass ? `<div class="wide"><dt>Class</dt><dd>${esc(ticketClass)}</dd></div>` : ''}
        </dl>
        <div class="barcode" aria-hidden="true"></div>
        <p class="seat">Seat: ${esc(seatNote)}</p>
        <p class="pass-note">${esc(boardingNote)}</p>
      </div>
    </div>
  </section>`

  const versesBlock = verses.length
    ? `
  <section class="sky">
    <div class="clouds" aria-hidden="true">${clouds}</div>
    <div class="wrap center reveal">
      <p class="eyebrow">${muslim ? 'From the Qur\u2019an and Sunnah' : 'Words we hold to'}</p>
      <h2>The Words</h2>
      ${verses
        .map((v) => {
          const rtl = isRtl(v.text)
          return `
      <figure class="verse-item">
        <p class="verse ${rtl ? 'rtl' : ''}" ${rtl ? 'dir="rtl" lang="ar"' : ''}>${esc(v.text)}</p>
        ${v.translation ? `<p class="verse-tr">\u201C${esc(v.translation)}\u201D</p>` : ''}
        ${v.source ? `<figcaption>${esc(v.source)}</figcaption>` : ''}
      </figure>`
        })
        .join('')}
    </div>
  </section>`
    : ''

  const dayBlock =
    dateLong || has(c.venueName) || preview
      ? `
  <section class="wrap sec reveal">
    <p class="eyebrow">The celebration</p>
    <h2>The Day</h2>
    <div class="panel">
      <p class="label">Date and time</p>
      <p class="big">${ph(dateLong, 'Your wedding date')}</p>
      ${timeText ? `<p class="at">${esc(timeText)}</p>` : ''}
      ${
        gcal || icsHref
          ? `<div class="actions">
        ${gcal ? `<a class="btn" href="${esc(gcal)}" target="_blank" rel="noopener">Google Calendar</a>` : ''}
        ${icsHref ? `<a class="btn ghost" href="${icsHref}" download="wedding.ics">Apple / Outlook</a>` : ''}
      </div>`
          : ''
      }
    </div>
    <div class="panel">
      <p class="label">Venue</p>
      <p class="big sm">${ph(c.venueName, 'Venue name')}</p>
      ${has(c.venueAddress) ? `<p class="addr">${esc(c.venueAddress)}</p>` : ''}
      ${has(c.receptionDetails) ? `<p class="addr muted">${esc(c.receptionDetails)}</p>` : ''}
      ${maps ? `<div class="actions"><a class="btn" href="${esc(maps)}" target="_blank" rel="noopener">Open in Maps</a></div>` : ''}
    </div>
  </section>`
      : ''

  const contactsBlock = contacts.length
    ? `
  <section class="wrap sec reveal">
    <p class="eyebrow">Someone to ask</p>
    <h2>Enquiries</h2>
    <ul class="contacts">
      ${contacts
        .map(
          (p) => `
      <li>
        <div>
          <strong>${esc(p.name ?? '')}</strong>
          ${p.role ? `<em>${esc(p.role)}</em>` : ''}
          ${p.phone ? `<a href="tel:${esc(String(p.phone).replace(/[^+\d]/g, ''))}">${esc(p.phone)}</a>` : ''}
        </div>
        ${p.phone ? `<button type="button" class="copy" data-copy="${esc(p.phone)}">Copy</button>` : ''}
      </li>`
        )
        .join('')}
    </ul>
  </section>`
    : ''

  const dressBlock =
    colours.length || has(c.dressCode)
      ? `
  <section class="wrap sec center reveal">
    <p class="eyebrow">Dress code</p>
    <h2>Colours of the Day</h2>
    ${
      colours.length
        ? `<div class="swatches">
      ${colours
        .map(
          (s) => `
      <div class="swatch">
        <span style="background:${safeColor(s.hex, '#CDBCE8')}"></span>
        <em>${esc(s.label ?? '')}</em>
      </div>`
        )
        .join('')}
    </div>`
        : ''
    }
    ${has(c.dressCode) ? `<p class="dress">${esc(c.dressCode)}</p>` : ''}
  </section>`
      : ''

  const asoEbiBlock = has(c.asoEbi)
    ? `
  <section class="wrap sec center reveal">
    <p class="eyebrow">Wear the family colours</p>
    <h2>Aso Ebi</h2>
    <p class="body">${esc(c.asoEbi).replace(/\n+/g, '</p><p class="body">')}</p>
  </section>`
    : ''

  const letterCard = (name: string | undefined, text: string | undefined): string =>
    text
      ? `
    <article class="letter">
      ${name ? `<h3>${esc(name)}</h3>` : ''}
      <p>${esc(text).replace(/\n+/g, '</p><p>')}</p>
    </article>`
      : ''

  const lettersBlock =
    has(c.letter1) || has(c.letter2)
      ? `
  <section class="wrap sec reveal">
    <p class="eyebrow">In their own words</p>
    <h2>His and Hers</h2>
    ${letterCard(c.partner1, c.letter1)}
    ${letterCard(c.partner2, c.letter2)}
  </section>`
      : ''

  const scheduleBlock = items.length
    ? `
  <section class="wrap sec reveal">
    <p class="eyebrow">How the day runs</p>
    <h2>Itinerary</h2>
    <ol class="programme">
      ${items
        .map(
          (it) => `
      <li>
        <span class="t">${esc(it.time ?? '')}</span>
        <span class="d"><strong>${esc(it.title ?? '')}</strong>${it.description ? `<em>${esc(it.description)}</em>` : ''}</span>
      </li>`
        )
        .join('')}
    </ol>
  </section>`
    : ''

  const galleryBlock = photos.length
    ? `
  <section class="wrap sec reveal">
    <div class="gallery">
      ${photos
        .map((u) => `<img loading="lazy" decoding="async" src="${esc(img(u, 'f_auto,q_auto,w_700,c_fill'))}" alt="">`)
        .join('')}
    </div>
  </section>`
    : ''

  const wishesBlock = showWishes
    ? `
  <section class="wrap sec reveal" id="wishes">
    <p class="eyebrow">Leave us a prayer</p>
    <h2>Well Wishes</h2>
    <p class="body muted">${muslim ? 'Leave a du\u2019a' : 'Leave a prayer'} or a warm wish for the couple, and read the words others have left.</p>
    ${preview ? '<p class="note">This is a preview. The wall works once your site is published.</p>' : ''}
    <form id="wishForm" data-endpoint="${esc(apiBase ? `${apiBase}/sites/${siteId}/wishes` : '')}" novalidate>
      <fieldset ${preview ? 'disabled' : ''}>
        <label>Your name
          <input name="displayName" type="text" maxlength="60" required autocomplete="name">
        </label>
        <label>Your wish
          <textarea name="message" rows="4" maxlength="600" required></textarea>
        </label>
        <div class="hp" aria-hidden="true">
          <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
        </div>
        <button type="submit">Post wish</button>
      </fieldset>
    </form>
    <p id="wishMsg" class="note" role="status" aria-live="polite"></p>
    <div id="wishList" class="wishes" data-src="${esc(apiBase ? `${apiBase}/sites/${siteId}/wishes` : '')}"></div>
  </section>`
    : ''

  const rsvpBlock = showRsvp
    ? `
  <section class="wrap sec reveal" id="rsvp">
    <p class="eyebrow">Kindly respond</p>
    <h2>RSVP</h2>
    <p class="body muted">${esc(boardingNote)}. Send your details and the couple will be in touch about your pass.</p>
    ${preview ? '<p class="note">This is a preview. The form works once your site is published.</p>' : ''}
    <form id="rsvpForm" data-endpoint="${esc(apiBase ? `${apiBase}/sites/${siteId}/rsvp` : '')}" novalidate>
      <fieldset ${preview ? 'disabled' : ''}>
        <label>Full name
          <input name="guestName" type="text" maxlength="120" required autocomplete="name">
        </label>
        <div class="row">
          <label>Phone or WhatsApp
            <input name="phone" type="tel" maxlength="40" autocomplete="tel">
          </label>
          <label>Email
            <input name="email" type="email" maxlength="160" autocomplete="email">
          </label>
        </div>
        ${
          c.partner1 || c.partner2
            ? `<label>Whose guest are you
          <select name="side">
            <option value="">Prefer not to say</option>
            ${c.partner1 ? `<option value="partner1">${esc(c.partner1)}</option>` : ''}
            ${c.partner2 ? `<option value="partner2">${esc(c.partner2)}</option>` : ''}
          </select>
        </label>`
            : ''
        }
        <label>How you know them
          <input name="relationship" type="text" maxlength="80" placeholder="Friend, colleague, cousin">
        </label>
        <p class="sub">Are you coming?</p>
        <div class="choices">
          <label><input type="radio" name="attending" value="yes" required><span>Yes</span></label>
          <label><input type="radio" name="attending" value="maybe"><span>Maybe</span></label>
          <label><input type="radio" name="attending" value="no"><span>No</span></label>
        </div>
        <label>How many, including you
          <input name="guests" type="number" min="1" max="10" value="1" inputmode="numeric">
        </label>
        <label>A note for the couple
          <textarea name="message" rows="3" maxlength="600"></textarea>
        </label>
                  ${SUBMISSION_ID_FIELD}
        <div class="hp" aria-hidden="true">
          <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
        </div>
        <button type="submit">Submit RSVP</button>
      </fieldset>
    </form>
    <p id="rsvpMsg" class="note" role="status" aria-live="polite"></p>
  </section>`
    : ''

  const faqBlock = faq.length
    ? `
  <section class="wrap sec reveal">
    <p class="eyebrow">Good to know</p>
    <h2>Questions</h2>
    <div class="faq">
      ${faq
        .map(
          (q) => `
      <details>
        <summary>${esc(q.question ?? '')}</summary>
        <p>${esc(q.answer ?? '').replace(/\n+/g, '</p><p>')}</p>
      </details>`
        )
        .join('')}
    </div>
  </section>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(names || 'A wedding invitation')}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(names || 'A wedding invitation')}">
<meta property="og:description" content="${esc(description)}">
${c.heroPhoto ? `<meta property="og:image" content="${esc(img(c.heroPhoto, 'f_auto,q_auto,w_1200,h_630,c_fill,g_faces'))}">` : ''}
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${fonts}&display=swap">
<style>
:root{--accent:${p.accent};--deep:${p.deep};--sky:${p.bg};--ink:${p.ink};--line:${p.line};--card:${p.card};
  --display:${f.display};--body:${f.body};--script:${f.script}}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--sky);color:var(--ink);
  font:300 16px/1.75 var(--body);
  -webkit-font-smoothing:antialiased;overflow-x:hidden}
img{max-width:100%;display:block}
h1,h2,h3,.big{font-family:var(--display);font-weight:400;letter-spacing:-.005em}
h1{font-size:clamp(2.7rem,12vw,4.2rem);line-height:1.02;margin:0}
h2{font-size:clamp(1.7rem,6.5vw,2.4rem);line-height:1.15;margin:.1rem 0 1.3rem;color:var(--deep)}
h3{font-size:1.35rem;margin:0 0 .8rem;color:var(--deep)}
.wrap{max-width:680px;margin:0 auto;padding:0 22px}
.sec{padding:60px 22px}
.center{text-align:center}
.muted{opacity:.62}
.eyebrow{font-size:.64rem;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0 0 10px;font-weight:500}
.label{font-size:.6rem;letter-spacing:.26em;text-transform:uppercase;color:var(--accent);margin:0 0 8px;font-weight:500}
.ph{opacity:.35;font-style:italic}
.body{margin:0 0 14px}

/* Reveal on scroll. Hidden only once JS confirms it can reveal them again,
   so with scripting off every section is simply visible. */
.js .reveal{opacity:0;transform:translateY(18px);transition:opacity .7s ease,transform .7s ease}
.js .reveal.in{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){.js .reveal{opacity:1;transform:none;transition:none}}

header.hero{padding:64px 22px 10px;text-align:center;position:relative}
.pill{display:inline-block;padding:7px 16px;border:1px solid var(--line);border-radius:100px;background:rgba(255,255,255,.7);
  font-family:"Space Mono",monospace;font-size:.6rem;letter-spacing:.2em;text-transform:uppercase;color:var(--deep)}
.pill b{color:#1F8A4C;font-weight:700}
.bismillah{font-family:"Amiri",serif;font-size:1.45rem;color:var(--accent);margin:26px 0 0;direction:rtl}
.families{margin:26px 0 6px;font-size:.62rem;letter-spacing:.3em;text-transform:uppercase;color:var(--accent)}
.name-a{color:var(--accent)}
.amp{font-family:var(--script);font-size:clamp(2rem,8vw,2.8rem);color:var(--accent);line-height:1;display:block;margin:2px 0}
.lede{max-width:30rem;margin:20px auto 0;opacity:.8}
.lede b{font-weight:500;color:var(--deep)}

/* Boarding pass */
.pass{background:var(--card);border-radius:18px;overflow:hidden;box-shadow:0 18px 40px -26px rgba(47,27,80,.5);margin:34px 0 0}
.pass-head{background:var(--deep);color:#fff;display:flex;justify-content:space-between;align-items:center;
  padding:11px 18px;font-family:"Space Mono",monospace;font-size:.58rem;letter-spacing:.2em;text-transform:uppercase}
.pass-body{padding:22px 20px 20px}
.route{display:flex;align-items:flex-start;gap:10px;margin:0 0 24px}
.end{min-width:76px}
.end.right{text-align:right;margin-left:auto}
.end b{display:block;font-family:var(--display);font-size:2.1rem;line-height:1;color:var(--deep);font-weight:400}
.end i{display:block;font-style:normal;font-size:.55rem;letter-spacing:.18em;text-transform:uppercase;opacity:.5;margin-top:5px}
.arc{flex:1;height:34px;margin-top:6px;border-top:1px dashed var(--line);border-radius:50%/100% 100% 0 0;position:relative}
.arc span{position:absolute;left:50%;top:-11px;transform:translateX(-50%);color:var(--accent);font-size:1rem}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:15px 14px;margin:0}
.grid .wide{grid-column:1 / -1}
.grid dt{font-family:"Space Mono",monospace;font-size:.52rem;letter-spacing:.2em;text-transform:uppercase;opacity:.5;margin:0 0 3px}
.grid dd{margin:0;font-size:.98rem;font-weight:500;color:var(--deep)}
.barcode{height:44px;margin:24px 0 12px;
  background:repeating-linear-gradient(90deg,var(--deep) 0 2px,transparent 2px 4px,var(--deep) 4px 5px,transparent 5px 9px,var(--deep) 9px 12px,transparent 12px 14px)}
.seat{margin:0;font-weight:500;color:var(--deep)}
.pass-note{margin:10px 0 0;font-family:"Space Mono",monospace;font-size:.55rem;letter-spacing:.17em;text-transform:uppercase;opacity:.5}

/* Countdown */
.departs{text-align:center;padding:48px 22px 10px}
#cd{display:flex;justify-content:center;gap:20px;flex-wrap:wrap;margin:18px 0 0}
#cd span{display:flex;flex-direction:column;align-items:center;min-width:54px}
#cd b{font-family:var(--display);font-size:2rem;font-weight:400;line-height:1;color:var(--deep)}
#cd i{font-style:normal;font-size:.55rem;letter-spacing:.2em;text-transform:uppercase;opacity:.5;margin-top:6px}
.today{font-family:var(--display);font-size:1.7rem;color:var(--deep);margin:14px 0 0}
.tags{text-align:center;padding:24px 22px 40px;font-family:var(--script);font-size:1.4rem;color:var(--accent)}

/* Sky band */
.sky{position:relative;background:linear-gradient(180deg,#E6DCF5 0%,#F4EFFB 100%);padding:66px 0;overflow:hidden}
.clouds i{position:absolute;display:block;width:64px;height:20px;background:#fff;border-radius:40px;opacity:.75}
.clouds i::before{content:"";position:absolute;width:28px;height:28px;background:#fff;border-radius:50%;top:-12px;left:14px}
.clouds i:nth-child(1){top:8%;left:-70px;animation:drift 52s linear infinite}
.clouds i:nth-child(2){top:28%;left:-70px;transform:scale(.7);animation:drift 74s linear infinite 6s}
.clouds i:nth-child(3){top:52%;left:-70px;transform:scale(1.2);animation:drift 63s linear infinite 14s}
.clouds i:nth-child(4){top:71%;left:-70px;transform:scale(.8);animation:drift 86s linear infinite 3s}
.clouds i:nth-child(5){top:88%;left:-70px;animation:drift 68s linear infinite 22s}
@keyframes drift{to{left:110%}}
@media (prefers-reduced-motion:reduce){.clouds{display:none}}
.verse-item{margin:0 0 42px}
.verse-item:last-child{margin-bottom:0}
.verse{font-size:1.1rem;line-height:1.95;margin:0;color:var(--deep)}
.verse.rtl{font-family:"Amiri",serif;font-size:1.55rem;line-height:2.15}
.verse-tr{margin:16px 0 0;font-style:italic;opacity:.78}
.verse-item figcaption{margin-top:12px;font-family:"Space Mono",monospace;font-size:.55rem;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}

/* Panels */
.panel{background:var(--card);border-radius:14px;padding:22px;margin:0 0 14px}
.big{font-size:1.5rem;margin:0;color:var(--deep)}
.big.sm{font-size:1.25rem}
.at{margin:6px 0 0;font-family:"Space Mono",monospace;font-size:.7rem;letter-spacing:.14em;color:var(--accent)}
.addr{margin:8px 0 0;white-space:pre-line;opacity:.8}
.actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:18px}
.btn{display:inline-block;padding:11px 18px;border-radius:100px;background:var(--deep);color:#fff;text-decoration:none;
  font-size:.62rem;letter-spacing:.18em;text-transform:uppercase;transition:.2s}
.btn:hover{background:var(--accent)}
.btn.ghost{background:transparent;color:var(--deep);border:1px solid var(--line)}
.btn.ghost:hover{background:var(--deep);color:#fff}

.contacts{list-style:none;margin:0;padding:0}
.contacts li{display:flex;align-items:center;gap:12px;background:var(--card);border-radius:14px;padding:16px 18px;margin:0 0 10px}
.contacts strong{display:block;font-weight:500;color:var(--deep)}
.contacts em{display:block;font-style:normal;font-size:.75rem;opacity:.55}
.contacts a{display:block;margin-top:3px;color:var(--accent);text-decoration:none;font-family:"Space Mono",monospace;font-size:.85rem}
.copy{margin-left:auto;flex:none;border:1px solid var(--line);background:transparent;border-radius:100px;padding:8px 14px;
  font:inherit;font-size:.58rem;letter-spacing:.16em;text-transform:uppercase;color:var(--deep);cursor:pointer}
.copy:hover{background:var(--deep);color:#fff;border-color:var(--deep)}

.swatches{display:flex;justify-content:center;gap:16px;flex-wrap:wrap;margin:0 0 22px}
.swatch span{display:block;width:52px;height:52px;border-radius:50%;box-shadow:0 0 0 1px var(--line)}
.swatch em{display:block;margin-top:9px;font-style:normal;font-size:.55rem;letter-spacing:.16em;text-transform:uppercase;opacity:.6}
.dress{margin:0;opacity:.8}

.letter{background:var(--card);border-radius:14px;padding:24px;margin:0 0 14px}
.letter p{margin:0 0 12px}
.letter p:last-child{margin-bottom:0}

.programme{list-style:none;margin:0;padding:0}
.programme li{display:flex;gap:16px;padding:15px 0;border-top:1px solid var(--line)}
.programme li:last-child{border-bottom:1px solid var(--line)}
.programme .t{min-width:62px;font-family:"Space Mono",monospace;font-size:.75rem;color:var(--accent);padding-top:3px}
.programme .d strong{display:block;font-weight:500;color:var(--deep)}
.programme .d em{display:block;font-style:normal;opacity:.6;font-size:.9rem}

.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:8px}
.gallery img{aspect-ratio:3/4;object-fit:cover;width:100%;border-radius:10px}

form label{display:block;margin:0 0 14px;font-size:.6rem;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}
form input,form textarea,form select{display:block;width:100%;margin-top:7px;padding:13px 14px;border:1px solid var(--line);
  border-radius:10px;background:var(--card);font:inherit;font-size:.95rem;color:var(--ink);text-transform:none;letter-spacing:normal}
form input:focus,form textarea:focus,form select:focus{outline:none;border-color:var(--accent)}
form fieldset{border:0;margin:0;padding:0}
form fieldset[disabled]{opacity:.55}
.row{display:flex;gap:10px}.row label{flex:1}
.sub{margin:4px 0 10px;font-size:.6rem;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}
.choices{display:flex;gap:8px;margin:0 0 16px;flex-wrap:wrap}
.choices label{margin:0;flex:1;min-width:88px}
.choices input{position:absolute;opacity:0;width:0;height:0}
.choices span{display:block;text-align:center;padding:12px 8px;border:1px solid var(--line);border-radius:10px;background:var(--card);
  font-size:.75rem;letter-spacing:.1em;text-transform:uppercase;cursor:pointer;color:var(--ink)}
.choices input:checked+span{background:var(--deep);border-color:var(--deep);color:#fff}
.choices input:focus-visible+span{outline:2px solid var(--accent);outline-offset:2px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
button[type=submit]{width:100%;padding:16px;border:0;border-radius:100px;background:var(--deep);color:#fff;font:inherit;
  font-size:.66rem;letter-spacing:.22em;text-transform:uppercase;cursor:pointer}
button[type=submit]:hover{background:var(--accent)}
button[type=submit][disabled]{opacity:.5;cursor:default}
.note{margin:14px 0 0;font-size:.88rem;opacity:.72}
.note.ok{color:#1F6F43;opacity:1}
.note.err{color:#A3341F;opacity:1}

.wishes{margin:26px 0 0}
.wish{background:var(--card);border-radius:14px;padding:20px 22px;margin:0 0 10px}
.wish p{margin:0;font-style:italic;opacity:.85}
.wish cite{display:block;margin-top:12px;font-style:normal;font-size:.56rem;letter-spacing:.18em;text-transform:uppercase;color:var(--accent)}
.faq details{background:var(--card);border-radius:12px;margin:0 0 9px;overflow:hidden}
.faq summary{list-style:none;cursor:pointer;padding:16px 18px;font-weight:500;color:var(--deep);
  display:flex;justify-content:space-between;align-items:center;gap:12px}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";color:var(--accent);font-size:1.2rem;line-height:1}
.faq details[open] summary::after{content:"\u2212"}
.faq p{margin:0;padding:0 18px 18px;opacity:.8}

footer{background:var(--deep);color:#fff;text-align:center;padding:56px 22px 110px}
footer .duaa{font-family:"Amiri",serif;font-size:1.3rem;direction:rtl;margin:0 0 26px;opacity:.9}
footer .fnames{font-family:var(--display);font-size:2rem;line-height:1.15;margin:0}
footer .famp{font-family:var(--script);font-size:1.7rem;color:#C9B2F2;display:block}
footer .meta{margin:18px 0 0;font-family:"Space Mono",monospace;font-size:.58rem;letter-spacing:.18em;text-transform:uppercase;opacity:.6}
footer .credit{margin:28px 0 0;font-size:.56rem;letter-spacing:.2em;text-transform:uppercase;opacity:.4}
footer .credit a{color:inherit}

.sticky{position:fixed;left:50%;bottom:18px;transform:translate(-50%,120%);z-index:40;transition:transform .35s ease;
  background:var(--accent);color:#fff;text-decoration:none;border-radius:100px;padding:13px 26px;
  font-size:.62rem;letter-spacing:.2em;text-transform:uppercase;box-shadow:0 12px 26px -12px rgba(47,27,80,.8)}
.sticky.show{transform:translate(-50%,0)}
${MOTION_CSS}
</style>
</head>
<body>

<header class="hero">
  <p class="pill"><b>\u25CF</b> Now boarding${flightCode ? ` \u00B7 Flight ${esc(flightCode)}` : ''}</p>
  ${muslim ? '<p class="bismillah">\u0628\u0650\u0633\u0652\u0645\u0650 \u0627\u0644\u0644\u0651\u064E\u0647\u0650 \u0627\u0644\u0631\u0651\u064E\u062D\u0652\u0645\u064E\u0670\u0646\u0650 \u0627\u0644\u0631\u0651\u064E\u062D\u0650\u064A\u0645\u0650</p>' : ''}
  <p class="families">The families of</p>
  <h1>
    <span class="name-a">${c.partner1 ? esc(c.partner1) : ph(undefined, 'First name')}</span>
    <span class="amp">&amp;</span>
    <span>${c.partner2 ? esc(c.partner2) : ph(undefined, 'Second name')}</span>
  </h1>
  <p class="lede">request the pleasure of your company${ticketClass ? ` at their <b>${esc(ticketClass)}</b>` : ''}</p>
</header>

${pass}

${
  showCountdown
    ? `<section class="departs reveal">
  <p class="eyebrow">Departs in</p>
  <div id="cd" data-when="${esc(iso ?? '')}"></div>
</section>`
    : ''
}

${c.hashtag ? `<p class="tags">${esc(c.hashtag)}</p>` : ''}

${versesBlock}
${dayBlock}
${contactsBlock}
${dressBlock}
${asoEbiBlock}
${scheduleBlock}
${lettersBlock}
${galleryBlock}
${wishesBlock}
${rsvpBlock}
${faqBlock}

<footer>
  ${muslim ? '<p class="duaa">\u0628\u064E\u0627\u0631\u064E\u0643\u064E \u0627\u0644\u0644\u0651\u064E\u0647\u064F \u0644\u064E\u0643\u064F\u0645\u064E\u0627 \u0648\u064E\u0628\u064E\u0627\u0631\u064E\u0643\u064E \u0639\u064E\u0644\u064E\u064A\u0652\u0643\u064F\u0645\u064E\u0627 \u0648\u064E\u062C\u064E\u0645\u064E\u0639\u064E \u0628\u064E\u064A\u0652\u0646\u064E\u0643\u064F\u0645\u064E\u0627 \u0641\u0650\u064A \u062E\u064E\u064A\u0652\u0631\u064D</p>' : ''}
  <p class="fnames">${esc(c.partner1 ?? '')}<span class="famp">&amp;</span>${esc(c.partner2 ?? '')}</p>
  ${datePass || c.venueName ? `<p class="meta">${esc([datePass, c.venueName].filter(Boolean).join(' \u2014 '))}</p>` : ''}
  ${c.hashtag ? `<p class="meta">${esc(c.hashtag)}</p>` : ''}
  <p class="credit">Made with <a href="https://safwahtickets.com" target="_blank" rel="noopener">Safwah</a></p>
</footer>

${showRsvp ? '<a class="sticky" href="#rsvp">RSVP</a>' : ''}

<script>
(function(){
  var root=document.documentElement;
  root.className+=' js';

  // Reveal on scroll. If the observer is unavailable, show everything at once
  // rather than leaving a guest with a blank page.
  var items=[].slice.call(document.querySelectorAll('.reveal'));
  if(window.IntersectionObserver){
    var io=new IntersectionObserver(function(entries){
      entries.forEach(function(e){ if(e.isIntersecting){ e.target.className+=' in'; io.unobserve(e.target) } });
    },{rootMargin:'0px 0px -8% 0px'});
    items.forEach(function(el){ io.observe(el) });
  } else {
    items.forEach(function(el){ el.className+=' in' });
  }

  var cd=document.getElementById('cd');
  if(cd){
    var target=new Date(cd.getAttribute('data-when')).getTime();
    if(!isNaN(target)){
      var pad=function(n){ return n<10?'0'+n:''+n };
      var cell=function(v,l){ return '<span><b>'+v+'</b><i>'+l+'</i></span>' };
      var tick=function(){
        var left=target-Date.now();
        if(left<=0){ cd.innerHTML='<p class="today">The day is here</p>'; return }
        cd.innerHTML=cell(Math.floor(left/86400000),'days')
          +cell(pad(Math.floor(left/3600000)%24),'hrs')
          +cell(pad(Math.floor(left/60000)%60),'min')
          +cell(pad(Math.floor(left/1000)%60),'sec');
      };
      tick(); setInterval(tick,1000);
    }
  }

  [].slice.call(document.querySelectorAll('.copy')).forEach(function(btn){
    btn.addEventListener('click',function(){
      var value=btn.getAttribute('data-copy')||'';
      var done=function(){ var old=btn.textContent; btn.textContent='Copied'; setTimeout(function(){ btn.textContent=old },1600) };
      if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(value).then(done,function(){}) }
      else {
        var ta=document.createElement('textarea');
        ta.value=value; ta.setAttribute('readonly',''); ta.style.position='absolute'; ta.style.left='-9999px';
        document.body.appendChild(ta); ta.select();
        try{ document.execCommand('copy'); done() }catch(err){}
        document.body.removeChild(ta);
      }
    });
  });

  var sticky=document.querySelector('.sticky');
  var rsvp=document.getElementById('rsvp');
  if(sticky){
    window.addEventListener('scroll',function(){
      var past=window.pageYOffset>420;
      var atForm=rsvp&&rsvp.getBoundingClientRect().top<window.innerHeight*0.9;
      sticky.className='sticky'+(past&&!atForm?' show':'');
    },{passive:true});
  }

  // The wall is the one place content reaches this page without passing
  // through esc(), because it arrives as JSON after load. Every value is set
  // with textContent, so a wish can never carry markup onto the page.
  var wishList=document.getElementById('wishList');
  var wishSrc=wishList?wishList.getAttribute('data-src'):'';
  if(wishList&&wishSrc){
    fetch(wishSrc).then(function(r){ return r.json() }).then(function(data){
      var rows=(data&&data.wishes)||[];
      if(!rows.length){
        var none=document.createElement('p');
        none.className='note';
        none.textContent='No wishes yet. Be the first.';
        wishList.appendChild(none);
        return;
      }
      rows.forEach(function(w){
        var card=document.createElement('blockquote');
        card.className='wish';
        var body=document.createElement('p');
        body.textContent=w.message||'';
        var who=document.createElement('cite');
        who.textContent='\u2014 '+(w.displayName||'');
        card.appendChild(body); card.appendChild(who);
        wishList.appendChild(card);
      });
    }).catch(function(){});
  }

  var wishForm=document.getElementById('wishForm');
  var wishEndpoint=wishForm?wishForm.getAttribute('data-endpoint'):'';
  if(wishForm&&wishEndpoint){
    var wishOut=document.getElementById('wishMsg');
    wishForm.addEventListener('submit',function(event){
      event.preventDefault();
      if(!wishForm.reportValidity()) return;
      var wishBtn=wishForm.querySelector('button[type=submit]');
      wishBtn.disabled=true; wishOut.className='note'; wishOut.textContent='Sending...';
      var payload={}; new FormData(wishForm).forEach(function(value,key){ payload[key]=value });
      fetch(wishEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
        .then(function(r){ return r.json().then(function(j){ return {ok:r.ok,json:j} }) })
        .then(function(result){
          if(result.ok){
            wishForm.style.display='none';
            wishOut.className='note ok';
            wishOut.textContent=result.json.message||'Thank you';
            // Emptied so a refresh cannot bring the old words back.
            wishForm.reset();
            var first=document.querySelector('#wishList .note'); if(first) first.remove();
          } else {
            wishOut.className='note err';
            wishOut.textContent=result.json.message||'Please check your message and try again';
            wishBtn.disabled=false;
          }
        })
        .catch(function(){
          wishOut.className='note err';
          wishOut.textContent='Network problem. Please try again.';
          wishBtn.disabled=false;
        });
    });
  }

  var form=document.getElementById('rsvpForm');
  var endpoint=form?form.getAttribute('data-endpoint'):'';
  ${SUBMISSION_ID_INIT}
  ${RSVP_ONCE(siteId)}
  if(form&&endpoint){
    var out=document.getElementById('rsvpMsg');
    form.addEventListener('submit',function(event){
      event.preventDefault();
      if(!form.reportValidity()) return;
      var button=form.querySelector('button[type=submit]');
      button.disabled=true; out.className='note'; out.textContent='Sending your response...';
      var body={}; new FormData(form).forEach(function(value,key){ body[key]=value });
      fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
        .then(function(response){ return response.json().then(function(json){ return {ok:response.ok,json:json} }) })
        .then(function(result){
          if(result.ok){
            form.style.display='none';
            out.className='note ok';
            rsvpRemember();
            out.textContent=result.json.message||'Thank you, your response has been recorded';
                      } else {
            out.className='note err';
            out.textContent=result.json.message||'Please check your details and try again';
            button.disabled=false;
          }
        })
        .catch(function(){
          out.className='note err';
          out.textContent='Network problem. Please try again.';
          button.disabled=false;
        });
    });
  }
})();
</script>
${MOTION_INIT}
</body>
</html>`
}

export default renderBoardingPass