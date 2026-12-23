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
  safeColor,
  scheduleItems,
  startIso,
  SUBMISSION_ID_FIELD,
  RSVP_ONCE,
  SUBMISSION_ID_INIT,
} from './shared'
import { ASO_OKE_CSS } from './flourish'

/**
 * aso-oke — the woven template.
 *
 * The invitation arrives wrapped in cloth. The guest unfolds it, and a strip
 * of the same cloth weaves itself down the side of the page as they read.
 *
 * The pattern is grown from the couple's names and coloured with the colours
 * they chose, so the design is shared but the cloth is theirs. It is drawn on
 * the guest's phone from a few numbers, so it costs no image download.
 *
 * Same field set as the other templates, so a couple can switch without
 * losing a word. Two rules worth keeping:
 *   - the opening only exists when the script runs. Without it a guest sees
 *     the whole invitation, never a cover they cannot lift.
 *   - no opening in preview. The builder redraws as the couple types, and a
 *     cover returning on every keystroke would hide what they are editing.
 */

const CRIMSON = '#7A1030'
const THREAD = '#FFB3BD'

const channels = (hex: string): number[] =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

/** 0 keeps a, 1 returns b. Decorative only: text colours come from palette(). */
const blend = (a: string, b: string, amount: number): string => {
  const to = channels(b)
  return (
    '#' +
    channels(a)
      .map((n, i) => Math.round(n + (to[i] - n) * amount).toString(16).padStart(2, '0'))
      .join('')
  )
}

const brightness = (hex: string): number => {
  const [r, g, b] = channels(hex)
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255
}

interface Cloth {
  seed: number
  warp: string[]
  thread: string[]
}

/**
 * Only a number and checked hex colours ever reach the script, never the
 * names themselves, so nothing a couple types can break out of it.
 */
const clothFor = (c: WeddingContent, accent: string, background: string): Cloth => {
  const name = coupleNames(c).normalize('NFC').toLowerCase() || 'safwah'
  let seed = 2166136261
  for (let i = 0; i < name.length; i += 1) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619)

  const chosen = (c.colours ?? []).map((x) => safeColor(x?.hex, '')).filter(Boolean)
  const darkPage = brightness(background) < 0.5
  const body = chosen[0] ?? (darkPage ? blend(background, accent, 0.16) : accent)

  // A thread too close to the cloth would vanish into it.
  const visible = (hex: string): string =>
    Math.abs(brightness(hex) - brightness(body)) >= 0.22
      ? hex
      : blend(hex, brightness(body) < 0.5 ? '#ffffff' : '#000000', 0.55)

  const first = visible(chosen[1] ?? accent)
  const second = visible(chosen[2] ?? blend(first, '#FFE08A', 0.55))

  return {
    seed: seed >>> 0,
    warp: [body, blend(body, '#ffffff', 0.15), blend(body, '#000000', 0.32)],
    thread: [first, second],
  }
}

const titleOf = (c: WeddingContent): string => coupleNames(c) || 'A wedding invitation'

export const renderAsoOke: TemplateRenderer = ({
  content,
  siteId,
  mode,
  apiBase,
}: RenderOptions) => {
  const c = content ?? {}
  const preview = mode === 'preview'
  const p = palette(c, THREAD, CRIMSON)
  const cloth = clothFor(c, p.accent, p.bg)
  const f = fontsFor(c)

  /** In the builder, show the couple where a field will land. Never on a live page. */
  const ph = (value: string | undefined, placeholder: string): string =>
    value ? esc(value) : preview ? `<span class="ph">${esc(placeholder)}</span>` : ''

  const has = (value: string | undefined): boolean => Boolean(value && value.trim())

  const names = coupleNames(c)
  const hero = c.heroPhoto ? img(c.heroPhoto, 'f_auto,q_auto,w_1400,c_limit') : ''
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
      <div class="wrap">
        <p>Together with their families</p>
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
      <div class="wrap">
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
    <section class="wrap sec">
      <h2>Counting down</h2>
      <div id="cd" class="cd" data-when="${esc(iso ?? '')}"></div>
    </section>`
    : ''

  const venueBlock =
    has(c.venueName) || has(c.date) || preview
      ? `
    <section class="wrap sec">
      <h2>The day</h2>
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
      <h2>How the day runs</h2>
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
      <h2>Our story</h2>
      <p class="story">${esc(c.story ?? '')}</p>
    </section>`
    : ''

  // Swiped rather than a grid: photographs of people read better large, and
  // a phone has no room for a grid of them.
  const galleryBlock = photos.length
    ? `
    <section class="sec">
      <div class="wrap"><h2>The two of us</h2></div>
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
    <section class="wrap sec">
      <h2>What to wear</h2>
      <div class="folds" aria-hidden="true"><div class="fold cloth"></div><div class="fold cloth"></div><div class="fold cloth"></div></div>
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
      <h2>Good to know</h2>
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
      <h2>Someone to ask</h2>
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
      <h2>Will you join us?</h2>
      ${c.rsvpDeadline ? `<p class="addr">Please reply by ${esc(formatDate({ date: c.rsvpDeadline }, { day: 'numeric', month: 'long' }))}</p>` : ''}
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
      <p id="rsvpMsg" class="note center" role="status" aria-live="polite"></p>
    </section>`
    : ''

  const wishBlock = showWishes
    ? `
    <section class="wrap sec" id="wishes">
      <h2>Leave a wish</h2>
      <p class="story">Write a few words for the couple, and read what others have left.</p>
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

  // The notes each partner wrote, in their own words.
  const letters = [
    { from: c.partner1, text: c.letter1 },
    { from: c.partner2, text: c.letter2 },
  ].filter((x) => has(x.text))
  const lettersBlock = letters.length
    ? `
    <section class="wrap sec">
      <h2>In our own words</h2>
      ${letters
        .map(
          (x) => `
      <figure class="letter">
        <p class="story">${esc(x.text ?? '')}</p>
        ${x.from ? `<figcaption>${esc(x.from)}</figcaption>` : ''}
      </figure>`
        )
        .join('')}
    </section>`
    : ''

  const strips = '<div class="strips" aria-hidden="true">' + '<i class="cloth"></i>'.repeat(9) + '</div>'
  const namesHtml = [c.partner1, c.partner2]
    .filter(Boolean)
    .map((n) => `<span>${esc(n)}</span>`)
    .join('<span class="amp">&amp;</span>')

  // Drawn before the page below it, so the cover is there from the first
  // paint instead of dropping over an invitation the guest already saw.
  const clothScript = `
  <script>
  (function(){
    try{
      var P=${JSON.stringify(cloth)},h=P.seed;
      function r(){ h=h+0x6D2B79F5|0; var t=Math.imul(h^h>>>15,1|h); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296 }
      var W=48,H=168,S=4,x,y,m,i,q,cv=document.createElement('canvas'); cv.width=W*S; cv.height=H*S;
      var k=cv.getContext('2d'),half=[],rows=[],tall=[11,15,8,4,12];
      while(half.length<24){
        var thin=r()<.3,w=thin?1+(r()*2|0):2+(r()*6|0),col=thin?P.thread[r()*2|0]:P.warp[r()*3|0];
        while(w--) half.push(col);
      }
      y=5;
      while(y<H-17){ var kind=r()*5|0; rows.push({y:y,h:tall[kind],k:kind,c:P.thread[r()*2|0]}); y+=tall[kind]+4+(r()*13|0) }
      function on(m,x,v){
        var d=Math.abs(v-(m.h-1)/2);
        if(m.k==0){ q=Math.abs(x%12-5.5)+d|0; return q==5||q<2 }
        if(m.k==1){ q=Math.abs(x-23.5)*.55+d|0; return q==7||q==4||q<2 }
        if(m.k==2) return (v+Math.abs(x%8-3.5)|0)%4<2;
        if(m.k==3) return v!=1;
        return (x%6<3)!=((v/3|0)%2==1);
      }
      for(y=0;y<H;y++){
        m=null; for(i=0;i<rows.length;i++) if(y>=rows[i].y&&y<rows[i].y+rows[i].h) m=rows[i];
        for(x=0;x<W;x++){
          k.fillStyle=m&&on(m,x,y-m.y)?m.c:half[x<24?x:47-x]; k.fillRect(x*S,y*S,S,S);
          k.fillStyle=(x+y)%2?'rgba(255,255,255,.09)':'rgba(0,0,0,.15)'; k.fillRect(x*S,y*S,S,S);
          k.fillStyle='rgba(0,0,0,.2)'; k.fillRect(x*S,y*S+S-1,S,1);
        }
      }
      document.documentElement.style.setProperty('--cloth','url('+cv.toDataURL()+')');
    }catch(e){}
  })();
  </script>`

  const opening = preview
    ? ''
    : `
<div class="open" id="open" role="dialog" aria-modal="true" aria-label="Wedding invitation">
  ${strips}
  <div class="patch">
    <p>${names ? 'You are invited to the wedding of' : 'You are invited'}</p>
    ${names ? `<p class="patch-names">${esc(names)}</p>` : ''}
    <button type="button" class="btn" id="unfold">Unfold the cloth</button>
  </div>
</div>
  <script>
  (function(){
    var o=document.getElementById('open'),root=document.documentElement,key='safwah_open_'+${JSON.stringify(siteId)};
    function page(shut){ var p=document.getElementById('page'); if(p) p.inert=shut }
    try{
      // Once per visit. Someone coming back for the address should get it,
      // and a link straight to the reply form should land on the form.
      var seen=false; try{ seen=sessionStorage.getItem(key)==='1' }catch(e){}
      if(seen||location.hash) return;
      var shut=true;
      o.className='open on'; root.classList.add('locked');
      document.addEventListener('DOMContentLoaded',function(){
        if(shut){ page(true); document.getElementById('unfold').focus({preventScroll:true}) }
      });
      document.getElementById('unfold').addEventListener('click',function(){
        shut=false; try{ sessionStorage.setItem(key,'1') }catch(e){}
        o.className='open on go'; root.classList.remove('locked'); page(false);
        var still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
        setTimeout(function(){ o.className='open' },still?0:2100);
      });
    }catch(e){ o.className='open'; root.classList.remove('locked'); page(false) }
  })();
  </script>`

  // Shrinks the names until the longest single word fits. Without the script
  // a very long name breaks onto a second line instead.
  const pageScript = `
  <script>
  (function(){
    var root=document.documentElement,h1=document.querySelector('.hero h1');
    function fit(){
      if(!h1) return;
      h1.style.fontSize=''; h1.classList.add('measure');
      var wide=0,s=h1.querySelectorAll('span'),i;
      for(i=0;i<s.length;i++) wide=Math.max(wide,s[i].offsetWidth);
      h1.classList.remove('measure');
      if(wide>h1.clientWidth) h1.style.fontSize=(parseFloat(getComputedStyle(h1).fontSize)*h1.clientWidth/wide*.98)+'px';
    }
    function weave(){
      var room=root.scrollHeight-innerHeight;
      root.style.setProperty('--left',(room>0?Math.max(0,70-88*pageYOffset/room):0)+'%');
    }
    fit(); weave();
    addEventListener('scroll',weave,{passive:true});
    addEventListener('resize',function(){ fit(); weave() });
    addEventListener('load',weave);
    if(document.fonts&&document.fonts.ready) document.fonts.ready.then(fit);
  })();
  </script>`

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleOf(c))}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${p.bg}">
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
:root{--accent:${p.accent};--page:${p.bg};--ink:${p.ink};--line:${p.line};--card:${p.card};
  --display:${f.display};--body:${f.body};--script:${f.script};
  --edge:clamp(30px,10vw,130px);--left:0%;
  /* Plain stripes until the cloth is drawn, or if it never is. */
  --cloth:linear-gradient(90deg,${cloth.warp[2]} 8%,${cloth.warp[0]} 8% 44%,${cloth.thread[0]} 44% 48%,${cloth.warp[2]} 48% 52%,${cloth.thread[0]} 52% 56%,${cloth.warp[0]} 56% 92%,${cloth.warp[2]} 92%)}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
html.locked,html.locked body{overflow:hidden}
body{margin:0;background:var(--page);color:var(--ink);font:400 1rem/1.7 var(--body);-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}
a{color:inherit}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
h1,h2,.big,.family,.venue,.dress,.cd b,.patch-names{font-family:var(--display);font-weight:400}
h2{font-size:clamp(2rem,8.4vw,3.3rem);line-height:1.08;margin:0 0 1.5rem;text-wrap:balance}
p{overflow-wrap:break-word}
.ph{opacity:.6;font-style:italic}
.cloth{background:${cloth.warp[0]} var(--cloth) 0 0/100% auto repeat-y}

/* The strip that weaves itself as the guest reads. */
.edge{position:fixed;top:0;bottom:0;left:0;width:var(--edge);z-index:2;box-shadow:3px 0 14px rgba(0,0,0,.3);
  clip-path:inset(0 -20px var(--left) 0)}
#page{margin-left:var(--edge)}
.wrap{padding-inline:clamp(1.3rem,7vw,6rem);max-width:58rem}
.sec{padding-block:clamp(3.4rem,10vw,6rem)}

.hero{min-height:100vh;min-height:100svh;display:flex;flex-direction:column;justify-content:space-between;gap:2.4rem;
  padding:2.2rem clamp(1.3rem,7vw,6rem) 2.6rem}
.hero p,.hero dl{margin:0}
.lede{font-size:1.1rem;max-width:26rem}
h1{font-size:clamp(3rem,18vw,9.5rem);line-height:1.12;margin:0;overflow-wrap:anywhere}
h1 span{display:block}
h1 .amp{color:var(--accent);font-size:.6em;line-height:1.2}
h1.measure span{width:min-content;overflow-wrap:normal}
.hero dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1.2rem}
.hero dt{color:var(--accent)}
.hero dd{margin:0;font-weight:600}
.photo img{width:100%;max-height:92vh;object-fit:cover;object-position:center 28%}

.band{background:var(--card);padding-block:clamp(3rem,9vw,5rem)}
.band p{margin:0}
.family{font-size:clamp(1.35rem,5.4vw,2rem);line-height:1.3}
.band .amp{color:var(--accent);margin:.3rem 0}
.band .family-note,.band p:first-child{margin-block:.9rem}

.verses{padding-block:clamp(3.4rem,10vw,6rem)}
.verse-item{margin:0 0 2.8rem;max-width:36rem}
.verse-item:last-child{margin-bottom:0}
.verse{font-size:1.25rem;line-height:1.75;margin:0}
.verse.rtl{font-family:Amiri,serif;font-size:clamp(1.65rem,7vw,2.5rem);line-height:2.05;text-align:right}
.verse-tr{margin:1rem 0 0}
.verse-src{margin-top:.8rem;color:var(--accent)}

.cd{display:grid;grid-template-columns:repeat(4,auto);justify-content:start;gap:clamp(.9rem,5vw,2.6rem)}
.cd span{display:block}
.cd b{display:block;font-size:clamp(2rem,10vw,4rem);line-height:1;font-variant-numeric:tabular-nums}
.cd i{font-style:normal;color:var(--accent)}

.big{font-size:clamp(1.5rem,6.4vw,2.4rem);line-height:1.2;margin:0}
.at{margin:.4rem 0 1.6rem;font-weight:600;color:var(--accent)}
.venue{font-size:1.35rem;line-height:1.3;margin:0}
.addr,.reception,.aso{margin:.5rem 0 0;white-space:pre-line}
.reception,.aso{margin-top:1.5rem}
.actions{display:flex;gap:.7rem;flex-wrap:wrap;margin-top:1.6rem}
.btn,button[type=submit]{display:inline-block;min-height:48px;padding:.75rem 1.4rem;border:1px solid var(--ink);border-radius:3px;
  background:var(--ink);color:var(--page);font:600 1rem/1.4 var(--body);text-decoration:none;cursor:pointer}
.btn.ghost{background:none;color:var(--ink)}
.btn:hover,button[type=submit]:hover{background:var(--accent);border-color:var(--accent);color:var(--page)}
button[type=submit]:disabled{opacity:.6;cursor:default}

.timeline{list-style:none;margin:0;padding:0;max-width:36rem}
.timeline li{display:grid;grid-template-columns:4.6rem 1fr;padding:1rem 0;border-top:1px solid var(--line)}
.timeline .t{color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums}
.t-title,.t-desc{margin:0}
.story{white-space:pre-line;margin:0;max-width:36rem}
.letter{margin:0 0 2.4rem}
.letter:last-child{margin:0}
.letter figcaption{font-family:var(--script);font-size:2rem;line-height:1.3;color:var(--accent);margin-top:.6rem}

.rail{display:flex;gap:.8rem;overflow-x:auto;padding:0 clamp(1.3rem,7vw,6rem) 1rem;scroll-snap-type:x proximity}
.rail figure{margin:0;flex:0 0 min(70vw,400px);scroll-snap-align:center}
.rail img{width:100%;aspect-ratio:4/5;object-fit:cover}

.folds{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:.7rem;max-width:30rem;margin:0 0 1.6rem}
.fold{aspect-ratio:3/4;border-radius:2px 2px 8px 8px;position:relative;box-shadow:0 10px 22px rgba(0,0,0,.25)}
.fold::after{content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(rgba(255,255,255,.2) 0 1%,transparent 9% 30%,rgba(0,0,0,.4) 33%,rgba(255,255,255,.14) 35%,transparent 44% 63%,rgba(0,0,0,.4) 66%,rgba(255,255,255,.14) 68%,transparent 78%)}
.fold:nth-child(2){margin-top:1.4rem;background-position-y:-70px}
.fold:nth-child(3){margin-top:2.8rem;background-position-y:-160px}
.dress{font-size:1.35rem;line-height:1.35;margin:0}
.swatches{display:flex;gap:.7rem 1.3rem;flex-wrap:wrap;margin-top:1.2rem}
.swatch{display:flex;align-items:center;gap:.5rem}
.swatch i{width:26px;height:26px;border-radius:3px;border:1px solid var(--line)}

.faq{max-width:36rem}
.faq details{border-top:1px solid var(--line)}
.faq summary{cursor:pointer;font-weight:600;padding:.9rem 0}
.faq details p{margin:0 0 1.1rem}
.contacts{max-width:36rem}
.contact{border-top:1px solid var(--line);padding:1rem 0}
.contact p{margin:0}
.c-name{font-weight:600}
.c-phone a{display:inline-block;padding:.5rem 0}
.copy{margin-left:.8rem;min-height:40px;padding:.3rem .9rem;border:1px solid var(--line);border-radius:3px;background:none;color:inherit;font:inherit;cursor:pointer}

form{max-width:30rem;margin-top:1.4rem}
fieldset{border:0;margin:0;padding:0;min-width:0}
fieldset[disabled]{opacity:.6}
form label,.sub{display:block;font-weight:600;margin:0 0 1.1rem}
.sub{margin-bottom:.45rem}
input,textarea{display:block;width:100%;min-height:48px;margin-top:.35rem;padding:.65rem .8rem;background:var(--card);color:var(--ink);
  border:1px solid var(--ink);border-radius:3px;font:400 1rem/1.5 var(--body)}
.row{display:grid;grid-template-columns:1fr 1fr;gap:0 .8rem}
.choices{display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem;margin-bottom:1.1rem}
.choices label{margin:0;position:relative}
.choices input{position:absolute;opacity:0;inset:0;margin:0;height:100%;cursor:pointer}
.choices span{display:block;text-align:center;border:1px solid var(--ink);border-radius:3px;padding:.65rem .3rem}
.choices input:checked+span{background:var(--ink);color:var(--page)}
.choices input:focus-visible+span{outline:3px solid var(--accent);outline-offset:3px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.note{margin:1rem 0 0}
.note.ok,.note.err{font-weight:600}
.note.err::before{content:"Not sent. "}
.wishes{max-width:36rem;margin-top:2rem}
.wish{margin:0;border-top:1px solid var(--line);padding:1.1rem 0}
.wish p{margin:0}
.wish cite{font-style:normal;color:var(--accent)}

.strips{position:absolute;inset:0;display:flex}
.strips i{flex:1;box-shadow:inset 1px 0 rgba(0,0,0,.45),inset -1px 0 rgba(0,0,0,.45)}
.strips i:nth-child(even){background-position-y:-95px}
.patch{position:relative;width:min(20rem,86vw);padding:2.2rem 1.6rem;text-align:center;background:var(--page);color:var(--ink);
  outline:2px dashed var(--accent);outline-offset:-11px;box-shadow:0 16px 44px rgba(0,0,0,.45)}
.patch p{margin:0}
.patch .patch-names{font-size:2.1rem;line-height:1.2;margin:.7rem 0 1.2rem;overflow-wrap:anywhere}
footer{position:relative;z-index:3;margin-left:calc(var(--edge)*-1);min-height:75vh;display:grid;place-items:center;padding:3rem 1rem;overflow:hidden}
.patch .hash{font-family:var(--script);font-size:1.6rem;line-height:1.3;color:var(--accent);overflow-wrap:anywhere}
.patch .credit{margin-top:1rem}

.open{display:none}
.open.on{position:fixed;inset:0;z-index:20;display:grid;place-items:center;overflow:hidden}
.open .strips i{transition:transform 1.25s cubic-bezier(.7,0,.2,1)}
.open .patch{transition:opacity .3s}
.open.go{pointer-events:none}
.open.go .patch{opacity:0}
.open.go .strips i{transform:translateY(-102%)}
.open.go .strips i:nth-child(even){transform:translateY(102%)}
.open .strips i:nth-child(2){transition-delay:.08s}
.open .strips i:nth-child(3){transition-delay:.16s}
.open .strips i:nth-child(4){transition-delay:.24s}
.open .strips i:nth-child(5){transition-delay:.32s}
.open .strips i:nth-child(n+6){transition-delay:.4s}
@media (max-width:700px){.strips i:nth-child(n+6){display:none}}
@media (max-width:520px){.row{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.open .strips i,.open .patch{transition:none}}
${MOTION_CSS}
${ASO_OKE_CSS}
</style>
</head>
<body>
${clothScript}
${opening}
<div class="edge cloth" aria-hidden="true"></div>
<main id="page">

<header class="hero">
  <p class="lede">${esc(c.tagline || (preview ? 'Your short line' : 'You are invited'))}</p>
  <h1>${namesHtml || ph(undefined, 'Your names')}</h1>
  <dl>
    <dt>When</dt><dd>${dateLong ? esc(dateLong) : ph(undefined, 'Your date')}</dd>
    ${c.venueName || preview ? `<dt>Where</dt><dd>${ph(c.venueName, 'Your venue')}</dd>` : ''}
  </dl>
</header>

${hero ? `<div class="photo" data-reveal><img src="${esc(hero)}" alt="${esc(names)}"></div>` : ''}
${invitationLine}
${verseBlock}
${countdownBlock}
${venueBlock}
${scheduleBlock}
${storyBlock}
${lettersBlock}
${galleryBlock}
${dressBlock}
${faqBlock}
${contactsBlock}
${rsvpBlock}
${wishBlock}

<footer data-reveal>
  ${strips}
  <div class="patch">
    ${names ? `<p>This cloth was woven for</p><p class="patch-names">${esc(names)}</p>` : ''}
    ${c.hashtag ? `<p class="hash">${esc(c.hashtag)}</p>` : ''}
    <p class="credit">Made with <a href="https://safwahtickets.com" target="_blank" rel="noopener">Safwah</a></p>
  </div>
</footer>
</main>
${pageScript}
${countdownScript}
${rsvpScript}
${copyScript}
${wishScript}
${MOTION_INIT}
</body>
</html>`
}
