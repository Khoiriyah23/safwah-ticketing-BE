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
  MOTION_CSS,
  MOTION_INIT,
  palette,
  rsvpOpen,
  scheduleItems,
  startIso,
  SUBMISSION_ID_FIELD,
  RSVP_ONCE,
  SUBMISSION_ID_INIT,
} from './shared'
import { AURORA_CSS, auroraLetters, auroraLights } from './flourish'

/**
 * aurora — the cinematic template.
 *
 * Where classic-gold is an engraved card and boarding-pass is a joke told
 * well, this one is a film poster: a full-height photograph a guest falls
 * into, then everything else told quietly over a dark page.
 *
 * Same field set as the other two on purpose. A couple can switch between
 * all three without losing a word they typed, so every section here has to
 * exist even when another template presents it differently.
 *
 * Two states this has to survive that a hand-built invitation never faces:
 *   - an empty draft, seconds after the couple creates the site
 *   - mode 'preview', where the forms must be visible but inert
 */

// Starting colours only. The couple may change both to anything, and
// palette() works readable text out from whatever they choose — including
// keeping this dark, which is the point of the template.
const MIDNIGHT = '#121019'
const GOLD = '#C9A86A'

const titleOf = (c: WeddingContent): string => coupleNames(c) || 'A wedding invitation'

export const renderAurora: TemplateRenderer = ({
  content,
  siteId,
  mode,
  apiBase,
}: RenderOptions) => {
  const c = content ?? {}
  const preview = mode === 'preview'
  const p = palette(c, GOLD, MIDNIGHT)
  const f = fontsFor(c)

  /** In the builder, show the couple where a field will land. Never on a live page. */
  const ph = (value: string | undefined, placeholder: string): string =>
    value ? esc(value) : preview ? `<span class="ph">${esc(placeholder)}</span>` : ''

  const has = (value: string | undefined): boolean => Boolean(value && value.trim())

  const names = coupleNames(c)
  const hero = c.heroPhoto ? img(c.heroPhoto, 'f_auto,q_auto,w_1600,c_fill,g_faces') : ''
  const iso = startIso(c)
  const calendar = googleCalendarUrl(c)
  const maps = mapsUrl(c)
  const verses = (c.verses ?? []).filter((v) => v && v.text)
  const anyRtl = verses.some((v) => isRtl(v.text))
  const items = scheduleItems(c)
  const photos = galleryImages(c)
  const contacts = (c.contacts ?? []).filter((x) => x && (x.name || x.phone))
  const faq = (c.faq ?? []).filter((x) => x && x.question && x.answer)
  const colours = (c.colours ?? []).filter((x) => x && x.hex)

  const showWishes = c.wishesEnabled !== false && (preview || Boolean(apiBase))
  const showCountdown = c.showCountdown !== false && Boolean(iso)
  const showRsvp = rsvpOpen(c) && (preview || Boolean(apiBase))

  const dateLong = formatDate(c, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const timeText = formatDate(c, { hour: 'numeric', minute: '2-digit', hour12: true })

  // Amiri is only loaded when there is right-to-left text on the page. A
  // Christian couple, or one who chose no verse, never downloads an Arabic face.
  const fonts = anyRtl ? `family=Amiri:wght@400;700&${f.query}` : f.query

  const description = [names, dateLong, c.venueName].filter(Boolean).join(' · ')

  // ---------------------------------------------------------------------
  // Sections
  // ---------------------------------------------------------------------

  const invitationLine =
    has(c.brideParents) || has(c.groomParents)
      ? `
    <section class="band">
      <div class="wrap center">
        <p class="eyebrow">Together with their families</p>
        ${c.groomParents ? `<p class="family">${esc(c.groomParents)}</p>` : ''}
        ${c.groomParents && c.brideParents ? '<p class="amp">and</p>' : ''}
        ${c.brideParents ? `<p class="family">${esc(c.brideParents)}</p>` : ''}
        <p class="family-note">request the pleasure of your company</p>
      </div>
    </section>`
      : ''

  // Direction is decided per verse, not per page: a couple may pair an Arabic
  // ayah with an English translation, and each needs its own treatment.
  const verseBlock = verses.length
    ? `
    <section class="verses">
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

  const countdownBlock = showCountdown
    ? `
    <section class="wrap sec center">
      <p class="eyebrow">Counting down</p>
      <div id="cd" class="cd" data-when="${esc(iso ?? '')}"></div>
    </section>`
    : ''

  const venueBlock =
    has(c.venueName) || has(c.date) || preview
      ? `
    <section class="wrap sec center">
      <p class="eyebrow">The day</p>
      <p class="big">${dateLong ? esc(dateLong) : ph(undefined, 'Your date')}</p>
      ${timeText ? `<p class="at">${esc(timeText)}</p>` : ''}
      <p class="venue">${c.venueName ? esc(c.venueName) : ph(undefined, 'Your venue')}</p>
      ${c.venueAddress ? `<p class="addr">${esc(c.venueAddress)}</p>` : ''}
      <div class="actions">
        ${maps ? `<a class="btn ghost" href="${esc(maps)}" target="_blank" rel="noopener">Open in Maps</a>` : ''}
        ${calendar ? `<a class="btn ghost" href="${esc(calendar)}" target="_blank" rel="noopener">Add to calendar</a>` : ''}
      </div>
      ${c.receptionDetails ? `<p class="reception">${esc(c.receptionDetails)}</p>` : ''}
    </section>`
      : ''

  const scheduleBlock = items.length
    ? `
    <section class="wrap sec">
      <p class="eyebrow center">How the day runs</p>
      <ol class="timeline">
        ${items
          .map(
            (s) => `
        <li>
          <span class="t">${esc(s.time ?? '')}</span>
          <div>
            <p class="t-title">${esc(s.title ?? '')}</p>
            ${s.description ? `<p class="t-desc">${esc(s.description)}</p>` : ''}
          </div>
        </li>`
          )
          .join('')}
      </ol>
    </section>`
    : ''

  const storyBlock = has(c.story)
    ? `
    <section class="wrap sec">
      <p class="eyebrow center">Our story</p>
      <p class="story">${esc(c.story ?? '')}</p>
    </section>`
    : ''

  // Edge-to-edge and horizontally scrolled rather than a grid: photographs
  // of people read better large, and a phone has no room for a grid of them.
  const galleryBlock = photos.length
    ? `
    <section class="sec">
      <p class="eyebrow center">Us</p>
      <div class="rail" role="list">
        ${photos
          .map(
            (src) => `
        <figure role="listitem"><img src="${esc(img(src, 'f_auto,q_auto,w_900,c_fill,g_faces'))}" alt="" loading="lazy"></figure>`
          )
          .join('')}
      </div>
    </section>`
    : ''

  const dressBlock =
    has(c.dressCode) || colours.length
      ? `
    <section class="wrap sec center">
      <p class="eyebrow">What to wear</p>
      ${c.dressCode ? `<p class="dress">${esc(c.dressCode)}</p>` : ''}
      ${
        colours.length
          ? `<div class="swatches">${colours
              .map(
                (x) => `
        <span class="swatch"><i style="background:${esc(x.hex ?? '')}"></i>${x.label ? esc(x.label) : ''}</span>`
              )
              .join('')}</div>`
          : ''
      }
      ${c.asoEbi ? `<p class="aso">${esc(c.asoEbi)}</p>` : ''}
    </section>`
      : ''

  const faqBlock = faq.length
    ? `
    <section class="wrap sec">
      <p class="eyebrow center">Good to know</p>
      <div class="faq">
        ${faq
          .map(
            (q) => `
        <details>
          <summary>${esc(q.question ?? '')}</summary>
          <p>${esc(q.answer ?? '')}</p>
        </details>`
          )
          .join('')}
      </div>
    </section>`
    : ''

  const contactsBlock = contacts.length
    ? `
    <section class="wrap sec">
      <p class="eyebrow center">Someone to ask</p>
      <div class="contacts">
        ${contacts
          .map(
            (x) => `
        <div class="contact">
          <p class="c-name">${esc(x.name ?? '')}</p>
          ${x.role ? `<p class="c-role">${esc(x.role)}</p>` : ''}
          ${
            x.phone
              ? `<p class="c-phone"><a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>
                 <button type="button" class="copy" data-copy="${esc(x.phone)}">Copy</button></p>`
              : ''
          }
        </div>`
          )
          .join('')}
      </div>
    </section>`
    : ''

  const rsvpBlock = showRsvp
    ? `
    <section class="wrap sec" id="rsvp">
      <p class="eyebrow center">Kindly respond</p>
      <h2 class="center">Will you join us?</h2>
      ${c.rsvpDeadline ? `<p class="addr center">Please reply by ${esc(formatDate({ date: c.rsvpDeadline }, { day: 'numeric', month: 'long' }))}</p>` : ''}
      ${preview ? '<p class="note center">This is a preview. The form works once your site is published.</p>' : ''}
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
      <p id="rsvpMsg" class="note center" role="status" aria-live="polite"></p>
    </section>`
    : ''

  const wishBlock = showWishes
    ? `
    <section class="wrap sec" id="wishes">
      <p class="eyebrow center">The wall</p>
      <h2 class="center">Leave a wish</h2>
      <p class="story center">Write a few words for the couple, and read what others have left.</p>
      ${preview ? '<p class="note center">This is a preview. The wall works once your site is published.</p>' : ''}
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
      <p id="wishMsg" class="note center" role="status" aria-live="polite"></p>
      <div id="wishList" class="wishes" data-src="${esc(apiBase ? `${apiBase}/sites/${siteId}/wishes` : '')}"></div>
    </section>`
    : ''

  // ---------------------------------------------------------------------
  // Scripts — identical behaviour to the other templates on purpose.
  // ---------------------------------------------------------------------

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
      button.disabled=true; out.className='note center'; out.textContent='Sending your response...';
      var body={}; new FormData(form).forEach(function(value,key){ body[key]=value });
      fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
        .then(function(response){ return response.json().then(function(json){ return {ok:response.ok,json:json} }) })
        .then(function(result){
          if(result.ok){
            form.style.display='none';
            out.className='note center ok';
            rsvpRemember();
            out.textContent=result.json.message||'Thank you, your response has been recorded';    
                  } else {
            out.className='note center err';
            out.textContent=result.json.message||'Please check your details and try again';
            button.disabled=false;
          }
        })
        .catch(function(){
          out.className='note center err';
          out.textContent='Network problem. Please try again.';
          button.disabled=false;
        });
    });
  })();
  </script>`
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
          none.className='note center';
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
      btn.disabled=true; out.className='note center'; out.textContent='Sending...';
      var payload={}; new FormData(form).forEach(function(value,key){ payload[key]=value });
      fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
        .then(function(r){ return r.json().then(function(j){ return {ok:r.ok,json:j} }) })
        .then(function(result){
          if(result.ok){
            form.style.display='none';
            out.className='note center ok';
out.textContent=result.json.message||'Thank you';
            // Emptied so a refresh cannot bring the old words back.
            form.reset();
            var first=document.querySelector('#wishList .note'); if(first) first.remove();
           } else {
            out.className='note center err';
            out.textContent=result.json.message||'Please check your message and try again';
            btn.disabled=false;
          }
        })
        .catch(function(){
          out.className='note center err';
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

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleOf(c))}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(titleOf(c))}">
<meta property="og:description" content="${esc(description)}">
${hero ? `<meta property="og:image" content="${esc(img(c.heroPhoto, 'f_auto,q_auto,w_1200,h_630,c_fill,g_faces'))}">` : ''}
${hero ? '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">' : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Safwah">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${fonts}&display=swap">
<style>
:root{--accent:${p.accent};--deep:${p.deep};--page:${p.bg};--onDeep:${p.onDeep};--ink:${p.ink};--line:${p.line};--card:${p.card};
  --display:${f.display};--body:${f.body};--script:${f.script}}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--page);color:var(--ink);
  font:400 16px/1.8 var(--body);
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
img{max-width:100%;display:block}
h1,h2,.big,.family,.venue,.dress,.cd b{font-family:var(--display);font-weight:300}
h2{font-size:clamp(1.5rem,5.5vw,2.1rem);line-height:1.25;margin:.1rem 0 .8rem}
a{color:inherit}
.wrap{width:min(760px,calc(100% - 44px));margin-inline:auto}
.center{text-align:center}
.sec{padding:74px 0}
.ph{opacity:.38;font-style:italic}

/* ---- Hero: a photograph you fall into, then the page begins ---- */
.hero{position:relative;min-height:100svh;display:flex;flex-direction:column;
  align-items:center;justify-content:center;text-align:center;padding:92px 24px 110px;overflow:hidden}
.hero-media{position:absolute;inset:0;z-index:0}
.hero-media img{width:100%;height:100%;object-fit:cover;
  /* Faces sit in the upper third of almost every photograph people choose.
     Cropping from the centre takes the head off a standing portrait, which
     is exactly what a couple uploads. */
  object-position:center 28%;
  animation:sf-drift 26s ease-in-out infinite alternate}
.hero-media::after{content:"";position:absolute;inset:0;
  /* Strongest behind the names, which sit around the middle. Lighter at the
     top and bottom so the photograph a couple chose is actually visible —
     a scrim that reaches page colour early buries the whole point. */
  background:linear-gradient(180deg,rgba(0,0,0,.34) 0%,rgba(0,0,0,.5) 44%,
    rgba(0,0,0,.44) 72%,var(--page) 100%)}
.hero.no-photo .hero-media{background:
  radial-gradient(130% 80% at 50% 0%,color-mix(in srgb,var(--accent) 24%,var(--page)) 0%,var(--page) 68%)}
.hero>*:not(.hero-media):not(.cue){position:relative;z-index:1}
@keyframes sf-drift{from{transform:scale(1.02)}to{transform:scale(1.11)}}

.lede{font-size:.66rem;letter-spacing:.42em;text-transform:uppercase;margin:0 0 26px;color:var(--accent)}
h1{font-size:clamp(2rem,9.5vw,5rem);line-height:1.04;margin:0;letter-spacing:-.015em;
  overflow-wrap:break-word;max-width:100%}
.hero .rule{width:58px;height:1px;background:var(--accent);margin:30px auto;opacity:.85}
.hero .when{font-size:.78rem;letter-spacing:.3em;text-transform:uppercase;margin:0}
.hero .where{font-size:.78rem;letter-spacing:.08em;margin:10px 0 0;opacity:.78}
.cue{position:absolute;bottom:26px;left:50%;transform:translateX(-50%);z-index:1;
  width:18px;height:18px;border-right:1px solid var(--accent);border-bottom:1px solid var(--accent);
  rotate:45deg;opacity:.6;animation:sf-cue 2.4s ease-in-out infinite}
@keyframes sf-cue{0%,100%{transform:translate(-50%,0);opacity:.25}50%{transform:translate(-50%,7px);opacity:.75}}

.eyebrow{font-size:.62rem;letter-spacing:.38em;text-transform:uppercase;color:var(--accent);margin:0 0 16px}

/* ---- Families ---- */
.band{background:color-mix(in srgb,var(--accent) 7%,var(--page));padding:66px 0;
  border-block:1px solid var(--line)}
.family{font-size:clamp(1.15rem,4vw,1.5rem);margin:.2rem 0;line-height:1.4}
.amp{font-family:var(--script);font-size:1.5rem;color:var(--accent);margin:.3rem 0}
.family-note{font-size:.84rem;opacity:.72;margin:18px 0 0}

/* ---- Verses: Arabic gets room, not a footnote ---- */
.verses{padding:76px 0;background:var(--deep);color:var(--onDeep)}
.verses .eyebrow{color:var(--onDeep);opacity:.65}
.verse-item{margin:0 0 38px}
.verse-item:last-child{margin-bottom:0}
.verse{font-size:clamp(1.1rem,4vw,1.4rem);line-height:1.85;margin:0}
.verse.rtl{font-family:"Amiri",serif;font-size:clamp(1.5rem,6vw,2.1rem);line-height:2.1}
.verse-tr{font-size:.95rem;opacity:.82;margin:12px 0 0;font-style:italic}
.verse-src{font-size:.68rem;letter-spacing:.22em;text-transform:uppercase;opacity:.6;margin-top:14px}

/* ---- Countdown ---- */
.cd{display:flex;justify-content:center;gap:clamp(14px,5vw,38px);flex-wrap:wrap}
.cd span{display:flex;flex-direction:column;align-items:center;min-width:62px}
.cd b{font-size:clamp(2.1rem,9vw,3.4rem);line-height:1;color:var(--accent);font-variant-numeric:tabular-nums}
.cd i{font-style:normal;font-size:.6rem;letter-spacing:.3em;text-transform:uppercase;opacity:.6;margin-top:10px}

/* ---- The day ---- */
.big{font-size:clamp(1.5rem,6vw,2.3rem);margin:0;line-height:1.25}
.at{font-size:.8rem;letter-spacing:.26em;text-transform:uppercase;margin:12px 0 30px;opacity:.72}
.venue{font-size:clamp(1.1rem,4vw,1.4rem);margin:0}
.addr{font-size:.92rem;opacity:.74;margin:8px 0 0;white-space:pre-line}
.reception{font-size:.92rem;opacity:.74;margin:28px 0 0;white-space:pre-line}
.actions{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:28px}
.btn{display:inline-block;border-radius:100px;padding:12px 24px;text-decoration:none;
  font-size:.62rem;letter-spacing:.24em;text-transform:uppercase}
.btn.ghost{border:1px solid var(--line);color:var(--ink)}
.btn.ghost:hover{border-color:var(--accent);color:var(--accent)}

/* ---- Timeline ---- */
.timeline{list-style:none;margin:0;padding:0;max-width:540px;margin-inline:auto}
.timeline li{display:flex;gap:20px;padding:20px 0;border-bottom:1px solid var(--line)}
.timeline li:last-child{border-bottom:0}
.timeline .t{flex:0 0 76px;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;
  color:var(--accent);padding-top:4px}
.t-title{margin:0;font-size:1.02rem}
.t-desc{margin:4px 0 0;font-size:.9rem;opacity:.72}

.story{font-size:1.02rem;line-height:1.95;white-space:pre-line;margin:0;opacity:.88}

/* ---- Gallery: edge to edge, swiped not scanned ---- */
.rail{display:flex;gap:14px;overflow-x:auto;padding:4px 22px 18px;
  scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch}
.rail::-webkit-scrollbar{height:0}
.rail figure{margin:0;flex:0 0 min(78vw,420px);scroll-snap-align:center}
.rail img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:14px}

/* ---- Dress ---- */
.dress{font-size:clamp(1.1rem,4vw,1.4rem);margin:0}
.swatches{display:flex;gap:16px;justify-content:center;flex-wrap:wrap;margin-top:22px}
.swatch{display:flex;align-items:center;gap:8px;font-size:.76rem;opacity:.82}
.swatch i{width:22px;height:22px;border-radius:50%;display:block;border:1px solid var(--line)}
.aso{font-size:.92rem;opacity:.74;margin:24px 0 0;white-space:pre-line}

/* ---- FAQ ---- */
.faq{max-width:560px;margin-inline:auto}
.faq details{border-bottom:1px solid var(--line);padding:16px 0}
.faq summary{cursor:pointer;font-size:1rem;list-style:none}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";float:right;color:var(--accent)}
.faq details[open] summary::after{content:"\\2212"}
.faq p{margin:12px 0 0;font-size:.94rem;opacity:.78}

/* ---- Contacts ---- */
.contacts{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));max-width:620px;margin-inline:auto}
.contact{border:1px solid var(--line);border-radius:14px;padding:18px;text-align:center;background:var(--card)}
.c-name{margin:0;font-size:1rem}
.c-role{margin:4px 0 0;font-size:.74rem;letter-spacing:.14em;text-transform:uppercase;opacity:.6}
.c-phone{margin:12px 0 0;font-size:.92rem}
.c-phone a{text-decoration:none;color:var(--accent)}
.copy{margin-left:10px;background:none;border:1px solid var(--line);border-radius:100px;
  padding:4px 12px;font:inherit;font-size:.66rem;color:inherit;cursor:pointer;opacity:.7}
.copy:hover{opacity:1;border-color:var(--accent)}

/* ---- Forms ---- */
form{max-width:470px;margin:26px auto 0}
fieldset{border:0;margin:0;padding:0}
fieldset[disabled]{opacity:.55}
label{display:block;font-size:.76rem;letter-spacing:.1em;text-transform:uppercase;
  opacity:.72;margin-bottom:16px}
input,textarea{width:100%;margin-top:7px;background:var(--card);color:var(--ink);
  border:1px solid var(--line);border-radius:10px;padding:13px 14px;font:inherit;font-size:.95rem}
input:focus,textarea:focus{outline:none;border-color:var(--accent)}
.row{display:grid;gap:0 14px;grid-template-columns:1fr 1fr}
.sub{font-size:.76rem;letter-spacing:.1em;text-transform:uppercase;opacity:.72;margin:0 0 10px}
.choices{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px}
.choices label{margin:0;text-transform:none;letter-spacing:0;opacity:1}
.choices input{position:absolute;opacity:0;width:0;height:0}
.choices span{display:inline-block;border:1px solid var(--line);border-radius:100px;
  padding:9px 20px;font-size:.84rem;cursor:pointer}
.choices input:checked+span{border-color:var(--accent);color:var(--accent)}
.choices input:focus-visible+span{outline:2px solid var(--accent);outline-offset:2px}
button[type=submit]{width:100%;border:0;border-radius:100px;background:var(--accent);
  color:var(--page);padding:15px;font:inherit;font-size:.68rem;letter-spacing:.24em;
  text-transform:uppercase;cursor:pointer}
button[type=submit]:disabled{opacity:.55;cursor:default}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.note{font-size:.86rem;opacity:.74;margin:16px 0 0}
.note.ok{color:var(--accent);opacity:1}
.note.err{color:#e2706a;opacity:1}

/* ---- Wishes ---- */
.wishes{display:grid;gap:12px;max-width:560px;margin:30px auto 0}
.wish{margin:0;border:1px solid var(--line);border-radius:14px;padding:18px;background:var(--card)}
.wish p{margin:0;font-size:.96rem;line-height:1.75}
.wish cite{display:block;margin-top:10px;font-style:normal;font-size:.72rem;
  letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}

footer{text-align:center;padding:56px 26px 70px;border-top:1px solid var(--line)}
.hash{font-family:var(--script);font-size:2rem;color:var(--accent);margin:0 0 12px}
.credit{font-size:.62rem;letter-spacing:.22em;text-transform:uppercase;opacity:.4;margin:0}

@media (max-width:520px){
  .row{grid-template-columns:1fr}
  .sec{padding:58px 0}
}
${MOTION_CSS}
${AURORA_CSS}
${preview ? '.js .hero h1,.js .hero .rule{animation:none}' : ''}
</style>
</head>
<body>

<header class="hero${hero ? '' : ' no-photo'}">
  <div class="hero-media">${auroraLights(c, p.accent, p.bg)}${hero ? `<img src="${esc(hero)}" alt="${esc(names)}">` : ''}</div>
  <p class="lede">${esc(c.tagline || (preview ? 'Your short line' : 'You are invited'))}</p>
  <h1>${names ? esc(names) : ph(undefined, 'Your names')}</h1>
  <div class="rule"></div>
  <p class="when">${dateLong ? esc(dateLong) : ph(undefined, 'Your date')}</p>
  ${c.venueName ? `<p class="where">${esc(c.venueName)}</p>` : ''}
  <span class="cue" aria-hidden="true"></span>
</header>

${invitationLine}
${verseBlock}
${countdownBlock}
${venueBlock}
${scheduleBlock}
${storyBlock}
${auroraLetters(c)}
${galleryBlock}
${dressBlock}
${faqBlock}
${contactsBlock}
${rsvpBlock}
${wishBlock}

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
