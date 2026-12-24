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
 * classic-gold — the editorial Nikkah template.
 *
 * Returns a complete HTML document. The Cloudflare Worker serves the string as
 * the response body; the builder drops the same string into an iframe srcdoc.
 * One function, two consumers, so the preview can never drift from the page a
 * guest sees.
 *
 * Two states this has to survive that a hand-built invitation never faces:
 *   - an empty draft, seconds after the couple creates the site
 *   - mode 'preview', where the RSVP form must be visible but inert
 */

// The template's own background, and now only a starting point: the couple
// can change it to anything, and palette() works the rest out from there.
const CREAM = '#F7F2E8'

/** First letters, for the seal. Falls back to nothing rather than to junk. */
const initials = (c: WeddingContent): string =>
  [c.partner1, c.partner2]
    .map((name) => (name ?? '').trim().charAt(0).toUpperCase())
    .filter(Boolean)
    .join('\u00B7')

const titleOf = (c: WeddingContent): string => coupleNames(c) || 'A wedding invitation'

export const renderClassicGold: TemplateRenderer = ({ content, siteId, mode, apiBase }: RenderOptions) => {
  const c = content ?? {}
  const preview = mode === 'preview'
  const p = palette(c, '#9A7634', CREAM)
  const f = fontsFor(c)

  /** In the builder, show the couple where a field will land. Never on a live page. */
  const ph = (value: string | undefined, placeholder: string): string =>
    value ? esc(value) : preview ? `<span class="ph">${esc(placeholder)}</span>` : ''

  const has = (value: string | undefined): boolean => Boolean(value && value.trim())

  const names = coupleNames(c)
  const seal = initials(c)
  const hero = c.heroPhoto ? img(c.heroPhoto, 'f_auto,q_auto,w_1200,c_fill,g_faces') : ''
  const iso = startIso(c)
  const calendar = googleCalendarUrl(c)
  const maps = mapsUrl(c)
  const verses = (c.verses ?? []).filter((v) => v && v.text)
  const anyRtl = verses.some((v) => isRtl(v.text))
  const items = scheduleItems(c)
  const photos = galleryImages(c)
  const contacts = (c.contacts ?? []).filter((x) => x && (x.name || x.phone))
  const faq = (c.faq ?? []).filter((x) => x && x.question && x.answer)
  const muslim = c.faith === 'muslim'
  const showWishes = c.wishesEnabled !== false && (preview || Boolean(apiBase))
  const showCountdown = c.showCountdown !== false && Boolean(iso)
  const showRsvp = rsvpOpen(c) && (preview || Boolean(apiBase))

  const dateLong = formatDate(c, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const dateShort = formatDate(c, { day: '2-digit', month: 'short', year: 'numeric' })
  const timeText = formatDate(c, { hour: 'numeric', minute: '2-digit', hour12: true })

  // Amiri is only loaded when there is right-to-left text on the page. A
  // Christian couple, or one who chose no verse, never downloads an Arabic face.
  const fonts = anyRtl ? `family=Amiri:wght@400;700&${f.query}` : f.query

  const description = [names, dateLong, c.venueName].filter(Boolean).join(' \u00B7 ')

  const folio = `
    <div id="folio" aria-hidden="true">
      <div class="folio-inner">
        <div class="arch sm"></div>
        ${seal ? `<p class="seal">${esc(seal)}</p>` : ''}
        <p class="folio-name">${esc(names || '')}</p>
      </div>
    </div>`

  // Direction is decided per verse, not per page: a couple may pair an Arabic
  // ayah with an English hadith translation, and each needs its own treatment.
  const verseBlock = verses.length
    ? `
    <section class="band">
      <div class="wrap center">
        ${verses
          .map((v) => {
            const rtl = isRtl(v.text)
            return `
        <figure class="verse-item">
          <p class="verse ${rtl ? 'rtl' : ''}" ${rtl ? 'dir="rtl" lang="ar"' : ''}>${esc(v.text)}</p>
          ${v.translation ? `<p class="verse-tr">${esc(v.translation)}</p>` : ''}
          ${v.source ? `<figcaption class="verse-src">${esc(v.source)}</figcaption>` : ''}
        </figure>`
          })
          .join('')}
      </div>
    </section>`
    : ''

  const familiesBlock =
    has(c.brideParents) || has(c.groomParents)
      ? `
    <section class="wrap sec">
      <p class="label center">With the blessing of</p>
      <div class="families">
        ${has(c.brideParents) ? `<p>${esc(c.brideParents)}</p>` : ''}
        ${has(c.brideParents) && has(c.groomParents) ? '<span class="amp">&amp;</span>' : ''}
        ${has(c.groomParents) ? `<p>${esc(c.groomParents)}</p>` : ''}
      </div>
    </section>`
      : ''

  const venueBlock =
    has(c.venueName) || has(c.venueAddress) || preview
      ? `
    <section class="wrap sec">
      <p class="label">The venue</p>
      <h2>${ph(c.venueName, 'Venue name')}</h2>
      ${has(c.venueAddress) ? `<p class="addr">${esc(c.venueAddress)}</p>` : ''}
      ${has(c.receptionDetails) ? `<p class="addr muted">${esc(c.receptionDetails)}</p>` : ''}
      <div class="actions">
        ${maps ? `<a class="btn" href="${esc(maps)}" target="_blank" rel="noopener">Open in Maps</a>` : ''}
        ${calendar ? `<a class="btn ghost" href="${esc(calendar)}" target="_blank" rel="noopener">Add to calendar</a>` : ''}
      </div>
    </section>`
      : ''

  const scheduleBlock = items.length
    ? `
    <section class="wrap sec">
      <p class="label">Order of the day</p>
      <ol class="programme">
        ${items
          .map(
            (item) => `
        <li>
          <span class="t">${esc(item.time ?? '')}</span>
          <span class="d">
            <strong>${esc(item.title ?? '')}</strong>
            ${item.description ? `<em>${esc(item.description)}</em>` : ''}
          </span>
        </li>`,
          )
          .join('')}
      </ol>
    </section>`
    : ''

  const storyBlock = has(c.story)
    ? `
    <section class="wrap sec">
      <p class="label">How we met</p>
      <p class="story">${esc(c.story).replace(/\n+/g, '</p><p class="story">')}</p>
    </section>`
    : ''

  const galleryBlock = photos.length
    ? `
    <section class="wrap sec">
      <div class="gallery">
        ${photos
          .map(
            (url) =>
              `<img loading="lazy" decoding="async" src="${esc(img(url, 'f_auto,q_auto,w_700,c_fill'))}" alt="">`,
          )
          .join('')}
      </div>
    </section>`
    : ''

  const colours = (c.colours ?? []).filter((x) => x && (x.label || x.hex))

  const dressBlock =
    colours.length || has(c.dressCode)
      ? `
    <section class="wrap sec center">
      <p class="label">Dress code</p>
      ${
        colours.length
          ? `<div class="swatches">
        ${colours
          .map(
            (s) => `
        <div class="swatch">
          <span style="background:${safeColor(s.hex, '#D9CBB2')}"></span>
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
    <section class="wrap sec center">
      <p class="label">Wear the family colours</p>
      <p class="story">${esc(c.asoEbi).replace(/\n+/g, '</p><p class="story">')}</p>
    </section>`
    : ''

  const letterCard = (name: string | undefined, text: string | undefined): string =>
    text
      ? `
      <article class="letter">
        ${name ? `<p class="label">${esc(name)}</p>` : ''}
        <p>${esc(text).replace(/\n+/g, '</p><p>')}</p>
      </article>`
      : ''

  const lettersBlock =
    has(c.letter1) || has(c.letter2)
      ? `
    <section class="wrap sec">
      <p class="label center">In their own words</p>
      ${letterCard(c.partner1, c.letter1)}
      ${letterCard(c.partner2, c.letter2)}
    </section>`
      : ''

  // The centrepiece object. This is the part people screenshot and forward.
  const wishesBlock = showWishes
    ? `
    <section class="wrap sec" id="wishes">
      <p class="label center">${muslim ? 'Leave us a du\u2019a' : 'Leave us a prayer'}</p>
      <p class="story center muted">Write a few words for the couple, and read what others have left.</p>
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

  const contactsBlock = contacts.length
    ? `
    <section class="wrap sec">
      <p class="label center">Someone to ask</p>
      <ul class="contacts">
        ${contacts
          .map(
            (person) => `
        <li>
          <div>
            <strong>${esc(person.name ?? '')}</strong>
            ${person.role ? `<em>${esc(person.role)}</em>` : ''}
            ${
              person.phone
                ? `<a href="tel:${esc(String(person.phone).replace(/[^+\d]/g, ''))}">${esc(person.phone)}</a>`
                : ''
            }
          </div>
          ${person.phone ? `<button type="button" class="copy" data-copy="${esc(person.phone)}">Copy</button>` : ''}
        </li>`
          )
          .join('')}
      </ul>
    </section>`
    : ''

  const faqBlock = faq.length
    ? `
    <section class="wrap sec">
      <p class="label center">Good to know</p>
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

  const cardBlock =
    has(c.venueName) || dateShort
      ? `
    <section class="wrap sec">
      <div class="card">
        <div class="card-main">
          <p class="label">Invitation</p>
          <p class="card-names">${esc(names || '')}</p>
          <dl>
            <div><dt>Date</dt><dd>${esc(dateShort || '—')}</dd></div>
            <div><dt>Time</dt><dd>${esc(timeText || '—')}</dd></div>
            <div><dt>Venue</dt><dd>${esc(c.venueName || '—')}</dd></div>
          </dl>
        </div>
        <div class="card-stub">
          ${seal ? `<p class="seal sm">${esc(seal)}</p>` : ''}
          <p class="stub-note">Admit<br>as invited</p>
        </div>
      </div>
    </section>`
      : ''

  const rsvpBlock = showRsvp
    ? `
    <section class="wrap sec" id="rsvp">
      <p class="label">Kindly respond</p>
      <h2>Will you join us?</h2>
      ${c.rsvpDeadline ? `<p class="addr muted">Please reply by ${esc(formatDate({ date: c.rsvpDeadline }, { day: 'numeric', month: 'long' }))}</p>` : ''}
      ${preview ? '<p class="note">This is a preview. The form works once your site is published.</p>' : ''}
      <form id="rsvpForm" data-endpoint="${esc(apiBase ? `${apiBase}/sites/${siteId}/rsvp` : '')}" novalidate>
        <fieldset ${preview ? 'disabled' : ''}>
          <label>Your name
            <input name="guestName" type="text" maxlength="120" required autocomplete="name">
          </label>
          <div class="row">
            <label>Phone
              <input name="phone" type="tel" maxlength="40" autocomplete="tel">
            </label>
            <label>Email
              <input name="email" type="email" maxlength="160" autocomplete="email">
            </label>
          </div>
          <p class="sub">Are you coming?</p>
          <div class="choices">
            <label><input type="radio" name="attending" value="yes" required><span>Yes</span></label>
            <label><input type="radio" name="attending" value="maybe"><span>Maybe</span></label>
            <label><input type="radio" name="attending" value="no"><span>No</span></label>
          </div>
          <label>How many of you
            <input name="guests" type="number" min="1" max="10" value="1" inputmode="numeric">
          </label>
          <label>A note for the couple
            <textarea name="message" rows="3" maxlength="600"></textarea>
          </label>
          <div class="hp" aria-hidden="true">
            <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
            ${SUBMISSION_ID_FIELD}
          </div>
          <button type="submit">Send my response</button>
        </fieldset>
      </form>
      <p id="rsvpMsg" class="note" role="status" aria-live="polite"></p>
    </section>`
    : ''

  // The wall is the one place content reaches this page without passing
  // through esc(), because it arrives as JSON after load. Every value is set
  // with textContent, so a wish can never carry markup onto the page.
  const wishScript =
    showWishes && !preview
      ? `
  <script>
  (function(){
    var list=document.getElementById('wishList');
    var src=list?list.getAttribute('data-src'):'';
    if(list&&src){
      fetch(src).then(function(r){ return r.json() }).then(function(data){
        var rows=(data&&data.wishes)||[];
        if(!rows.length){
          var none=document.createElement('p');
          none.className='note';
          none.textContent='No wishes yet. Be the first.';
          list.appendChild(none);
          return;
        }
        rows.forEach(function(w){
          var card=document.createElement('blockquote');
          card.className='wish';
          var body=document.createElement('p');
          body.textContent=w.message||'';
          var who=document.createElement('cite');
          who.textContent='\\u2014 '+(w.displayName||'');
          card.appendChild(body); card.appendChild(who);
          list.appendChild(card);
        });
      }).catch(function(){});
    }

    var form=document.getElementById('wishForm');
    var endpoint=form?form.getAttribute('data-endpoint'):'';
    if(!form||!endpoint) return;
    var out=document.getElementById('wishMsg');
    form.addEventListener('submit',function(event){
      event.preventDefault();
      if(!form.reportValidity()) return;
      var btn=form.querySelector('button[type=submit]');
      btn.disabled=true; out.className='note'; out.textContent='Sending...';
      var payload={}; new FormData(form).forEach(function(value,key){ payload[key]=value });
      fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
        .then(function(r){ return r.json().then(function(j){ return {ok:r.ok,json:j} }) })
        .then(function(result){
          if(result.ok){
            form.style.display='none';
            out.className='note ok';
out.textContent=result.json.message||'Thank you';
            // Emptied so a refresh cannot bring the old words back.
            form.reset();
            var first=document.querySelector('#wishList .note'); if(first) first.remove();
          } else {
            out.className='note err';
            out.textContent=result.json.message||'Please check your message and try again';
            btn.disabled=false;
          }
        })
        .catch(function(){
          out.className='note err';
          out.textContent='Network problem. Please try again.';
          btn.disabled=false;
        });
    });
  })();
  </script>`
      : ''

  const copyScript = contacts.length
    ? `
  <script>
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
  </script>`
    : ''

  const countdownScript = showCountdown
    ? `
  <script>
  (function(){
    var el=document.getElementById('cd'); if(!el) return;
    var target=new Date(el.getAttribute('data-when')).getTime();
    if(isNaN(target)) return;
    function pad(n){ return n<10 ? '0'+n : ''+n }
    function cell(v,l){ return '<span><b>'+v+'</b><i>'+l+'</i></span>' }
    function tick(){
      var left=target-Date.now(); if(left<0) left=0;
      el.innerHTML=cell(Math.floor(left/86400000),'days')
        +cell(pad(Math.floor(left/3600000)%24),'hrs')
        +cell(pad(Math.floor(left/60000)%60),'min')
        +cell(pad(Math.floor(left/1000)%60),'sec');
    }
    tick(); setInterval(tick,1000);
  })();
  </script>`
    : ''

  const rsvpScript =
    showRsvp && !preview
      ? `
  <script>
  (function(){
    var form=document.getElementById('rsvpForm'); if(!form) return;
    ${SUBMISSION_ID_INIT}
    ${RSVP_ONCE(siteId)}   
     var out=document.getElementById('rsvpMsg');
    var endpoint=form.getAttribute('data-endpoint'); if(!endpoint) return;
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
  })();
  </script>`
      : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleOf(c))}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(titleOf(c))}">
<meta property="og:description" content="${esc(description)}">
${hero ? `<meta property="og:image" content="${esc(img(c.heroPhoto, 'f_auto,q_auto,w_1200,h_630,c_fill,g_faces'))}">` : ''}
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${fonts}&display=swap">
<style>
:root{--accent:${p.accent};--deep:${p.deep};--page:${p.bg};--cream:${p.onDeep};--ink:${p.ink};--line:${p.line};
  --display:${f.display};--body:${f.body};--script:${f.script}}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--page);color:var(--ink);
  font:400 16px/1.75 var(--body);
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
img{max-width:100%;display:block}
h1,h2,.display,.folio-name,.card-names,.dress{font-family:var(--display);font-weight:300}
h1{font-size:clamp(2.6rem,11vw,4.4rem);line-height:1.04;margin:0;letter-spacing:-.01em}
h2{font-size:clamp(1.6rem,6vw,2.3rem);line-height:1.2;margin:.1rem 0 .6rem}
.wrap{max-width:680px;margin:0 auto;padding:0 26px}
.sec{padding:52px 26px}
.center{text-align:center}
.muted{opacity:.62}
.label{font-size:.68rem;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0 0 14px;font-weight:600}
.ph{opacity:.35;font-style:italic}

/* Opening folio. Pure CSS, so it clears even with JavaScript switched off,
   and it is removed entirely when the guest prefers reduced motion. */
#folio{position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:var(--deep);color:var(--cream);
  animation:folio 2.6s ease-in-out forwards}
.folio-inner{text-align:center;animation:rise 1.1s ease-out both}
.folio-name{font-size:clamp(1.8rem,8vw,2.8rem);margin:14px 0 0;color:var(--cream)}
@keyframes folio{0%,62%{opacity:1}100%{opacity:0;visibility:hidden;pointer-events:none}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#folio{display:none}.folio-inner{animation:none}}

.arch{width:150px;height:210px;margin:0 auto;border:1px solid var(--accent);
  border-radius:75px 75px 6px 6px;position:relative}
.arch.sm{width:92px;height:128px;border-radius:46px 46px 4px 4px;border-color:var(--accent)}
.arch.photo{width:min(300px,78vw);height:min(420px,108vw);overflow:hidden;border-width:0;
  box-shadow:0 0 0 1px var(--accent),0 0 0 7px var(--cream),0 0 0 8px var(--line)}
.arch.photo img{width:100%;height:100%;object-fit:cover}

.seal{font-family:var(--display);font-size:1.05rem;letter-spacing:.34em;
  color:var(--accent);margin:0;padding-left:.34em}
.seal.sm{font-size:.9rem}

header.hero{padding:76px 26px 30px;text-align:center}
header.hero .lede{margin:22px 0 0;letter-spacing:.22em;text-transform:uppercase;font-size:.7rem;color:var(--accent)}
header.hero .tagline{margin:14px 0 0;font-size:1.02rem;opacity:.72}
.rule{width:1px;height:46px;background:var(--line);margin:30px auto}

.band{background:var(--deep);color:var(--cream);padding:54px 0;margin:10px 0}
.band .label{color:var(--accent)}
.verse-item{margin:0 0 44px}
.verse-item:last-child{margin-bottom:0}
.verse{font-size:1.18rem;line-height:1.95;margin:0}
.verse.rtl{font-family:"Amiri",serif;font-size:1.6rem;line-height:2.1}
.verse-tr{margin:18px 0 0;opacity:.82;font-style:italic}
.verse-src{margin:14px 0 0;font-size:.74rem;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}

.families{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.families p{margin:0;font-size:1.06rem}
.amp{color:var(--accent);font-family:var(--script);font-size:2rem;line-height:1}

.when{text-align:center}
.when .big{font-family:var(--display);font-size:clamp(1.9rem,8vw,2.8rem);font-weight:300;margin:0}
.when .at{margin:8px 0 0;letter-spacing:.2em;text-transform:uppercase;font-size:.74rem;color:var(--accent)}
#cd{display:flex;justify-content:center;gap:22px;margin:28px 0 0;flex-wrap:wrap}
#cd span{display:flex;flex-direction:column;align-items:center;min-width:58px}
#cd b{font-family:var(--display);font-size:1.9rem;font-weight:400;line-height:1}
#cd i{font-style:normal;font-size:.62rem;letter-spacing:.2em;text-transform:uppercase;opacity:.55;margin-top:6px}

.addr{margin:0 0 6px;white-space:pre-line}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
.btn{display:inline-block;padding:12px 20px;border:1px solid var(--accent);color:var(--accent);
  text-decoration:none;font-size:.74rem;letter-spacing:.18em;text-transform:uppercase;transition:.2s}
.btn:hover{background:var(--accent);color:var(--cream)}
.btn.ghost{border-color:var(--line);color:var(--ink)}
.btn.ghost:hover{background:var(--ink);color:var(--cream);border-color:var(--ink)}

.programme{list-style:none;margin:0;padding:0}
.programme li{display:flex;gap:18px;padding:16px 0;border-top:1px solid var(--line)}
.programme li:last-child{border-bottom:1px solid var(--line)}
.programme .t{min-width:74px;color:var(--accent);font-size:.82rem;letter-spacing:.08em;padding-top:3px}
.programme .d strong{display:block;font-weight:500}
.programme .d em{display:block;font-style:normal;opacity:.6;font-size:.92rem}

.story{margin:0 0 14px}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.gallery img{aspect-ratio:3/4;object-fit:cover;width:100%}
.dress{font-size:1.3rem;margin:0}
.swatches{display:flex;justify-content:center;gap:18px;flex-wrap:wrap;margin:0 0 18px}
.swatch span{display:block;width:54px;height:54px;border-radius:50%;box-shadow:0 0 0 1px var(--line)}
.swatch em{display:block;margin-top:9px;font-style:normal;font-size:.58rem;letter-spacing:.2em;
  text-transform:uppercase;opacity:.6}
.letter{border-top:1px solid var(--line);padding:22px 0 0;margin:22px 0 0}
.letter:first-of-type{border-top:0;padding-top:0;margin-top:14px}
.letter p{margin:0 0 12px}
.letter p:last-child{margin-bottom:0}
.contacts{list-style:none;margin:14px 0 0;padding:0}
.contacts li{display:flex;align-items:center;gap:14px;padding:16px 0;border-top:1px solid var(--line)}
.contacts li:last-child{border-bottom:1px solid var(--line)}
.contacts strong{display:block;font-weight:400;font-size:1.05rem}
.contacts em{display:block;font-style:normal;font-size:.8rem;opacity:.55}
.contacts a{display:block;margin-top:3px;color:var(--accent);text-decoration:none}
.copy{margin-left:auto;flex:none;border:1px solid var(--line);background:transparent;border-radius:100px;
  padding:8px 15px;font:inherit;font-size:.58rem;letter-spacing:.18em;text-transform:uppercase;
  color:var(--ink);cursor:pointer}
.copy:hover{background:var(--ink);color:var(--cream);border-color:var(--ink)}
.faq{margin:14px 0 0}
.faq details{border-top:1px solid var(--line);padding:16px 0}
.faq details:last-child{border-bottom:1px solid var(--line)}
.faq summary{cursor:pointer;font-size:1.02rem;list-style:none}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";float:right;color:var(--accent)}
.faq details[open] summary::after{content:"\\2013"}
.faq p{margin:10px 0 0;opacity:.8}
.wishes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:16px;margin:26px 0 0}
/* Each wish is a small engraved card, with a second fine line inside the first. */
.wish{margin:0;display:flex;flex-direction:column;gap:14px;padding:28px 24px;text-align:center;background:${p.card};
  border:1px solid var(--accent);outline:1px solid var(--line);outline-offset:-7px}
.wish p{margin:auto 0;white-space:pre-line;overflow-wrap:anywhere}
.wish cite{font-style:normal;font-size:.8rem;letter-spacing:.14em;text-transform:uppercase;color:var(--accent)}

.card{display:flex;border:1px solid var(--line);background:#fff;box-shadow:0 1px 0 var(--line)}
.card-main{flex:1;padding:26px}
.card-names{font-size:1.7rem;margin:0 0 18px;line-height:1.1}
.card dl{margin:0;display:grid;gap:10px}
.card dl div{display:flex;gap:14px}
.card dt{min-width:62px;font-size:.64rem;letter-spacing:.2em;text-transform:uppercase;color:var(--accent);padding-top:4px}
.card dd{margin:0;font-size:.98rem}
.card-stub{width:108px;border-left:1px dashed var(--line);display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:12px;padding:18px 8px;text-align:center}
.stub-note{margin:0;font-size:.58rem;letter-spacing:.18em;text-transform:uppercase;opacity:.5;line-height:1.8}
@media (max-width:520px){.card{flex-direction:column}.card-stub{width:auto;border-left:0;border-top:1px dashed var(--line);flex-direction:row}}

form label{display:block;margin:0 0 14px;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
form input,form textarea{display:block;width:100%;margin-top:7px;padding:12px 14px;border:1px solid var(--line);
  background:#fff;font:inherit;font-size:.96rem;color:var(--ink);border-radius:0;text-transform:none;letter-spacing:normal}
form input:focus,form textarea:focus{outline:none;border-color:var(--accent)}
form fieldset{border:0;margin:0;padding:0}
form fieldset[disabled]{opacity:.55}
.row{display:flex;gap:12px}.row label{flex:1}
.sub{margin:4px 0 10px;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
.choices{display:flex;gap:8px;margin:0 0 18px;flex-wrap:wrap}
.choices label{margin:0;flex:1;min-width:92px}
.choices input{position:absolute;opacity:0;width:0;height:0}
.choices span{display:block;text-align:center;padding:11px 8px;border:1px solid var(--line);background:#fff;
  font-size:.8rem;letter-spacing:.12em;text-transform:uppercase;cursor:pointer;color:var(--ink)}
.choices input:checked+span{background:var(--accent);border-color:var(--accent);color:var(--cream)}
.choices input:focus-visible+span{outline:2px solid var(--accent);outline-offset:2px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
button[type=submit]{width:100%;padding:15px;border:0;background:var(--deep);color:var(--cream);
  font:inherit;font-size:.76rem;letter-spacing:.22em;text-transform:uppercase;cursor:pointer}
button[type=submit]:hover{background:var(--accent)}
button[type=submit][disabled]{opacity:.5;cursor:default}
.note{margin:14px 0 0;font-size:.88rem;opacity:.72}
.note.ok{color:#1F6F43;opacity:1}
.note.err{color:#A3341F;opacity:1}

footer{text-align:center;padding:46px 26px 60px;border-top:1px solid var(--line);margin-top:30px}
.hash{font-family:var(--script);font-size:1.9rem;color:var(--accent);margin:0 0 10px}
.credit{font-size:.66rem;letter-spacing:.2em;text-transform:uppercase;opacity:.4;margin:0}
.credit a{color:inherit}
${MOTION_CSS}
</style>
</head>
<body>
${folio}

<header class="hero">
  ${hero ? `<div class="arch photo"><img src="${esc(hero)}" alt="${esc(names)}"></div>` : '<div class="arch"></div>'}
  <p class="lede">${esc(c.tagline || (preview ? 'Your short line' : 'You are invited'))}</p>
  <div class="rule"></div>
  <h1>${names ? esc(names) : ph(undefined, 'Your names')}</h1>
  ${dateLong ? `<p class="tagline">${esc(dateLong)}</p>` : preview ? '<p class="tagline ph">Your wedding date</p>' : ''}
</header>

${verseBlock}
${familiesBlock}

${
  dateLong || showCountdown
    ? `<section class="wrap sec when">
  <p class="label">The day</p>
  <p class="big">${esc(dateLong)}</p>
  ${timeText ? `<p class="at">${esc(timeText)}</p>` : ''}
  ${showCountdown ? `<div id="cd" data-when="${esc(iso ?? '')}"></div>` : ''}
</section>`
    : ''
}

${venueBlock}
${cardBlock}
${scheduleBlock}
${dressBlock}
${asoEbiBlock}
${storyBlock}
${lettersBlock}
${galleryBlock}
${faqBlock}
${contactsBlock}
${rsvpBlock}
${wishesBlock}

<footer>
  ${c.hashtag ? `<p class="hash">${esc(c.hashtag)}</p>` : ''}
  <p class="credit">Made with <a href="https://safwahtickets.com" target="_blank" rel="noopener">Safwah</a></p>
</footer>
${countdownScript}
${rsvpScript}
${copyScript}
${wishScript}
${MOTION_INIT}
</body>
</html>`
}

export default renderClassicGold