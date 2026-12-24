import { FIT_NAMES } from './fitNames'
import type { ScheduleItem, WeddingContent } from './content'

/**
 * Helpers every template uses. Everything a couple typed passes through esc()
 * before it reaches the page — content is user input and the page is built by
 * string concatenation, so this is the only thing standing between us and an
 * injected script.
 */

export const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Arabic, Hebrew and Persian ranges. Decides direction without asking. */
const RTL = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/

export const isRtl = (text: string): boolean => RTL.test(text)

/** A hex colour we are willing to put inside a style attribute. */
export const safeColor = (value: unknown, fallback: string): string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback

/**
 * Cloudinary can resize on the fly, so a 4MB phone photo reaches a guest as
 * something sensible. Anything hosted elsewhere is passed through untouched.
 */
export const img = (url: unknown, transform: string): string => {
  const raw = String(url ?? '')
  const match = raw.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/)
  return match ? `${match[1]}${transform}/${match[2]}` : raw
}

export const WAT = 'Africa/Lagos'

const parseWhen = (content: WeddingContent): Date | null => {
  if (!content.date) return null
  const when = new Date(`${content.date}T${content.time || '00:00'}:00+01:00`)
  return Number.isNaN(when.getTime()) ? null : when
}

export const formatDate = (content: WeddingContent, opts: Intl.DateTimeFormatOptions): string => {
  const when = parseWhen(content)
  if (!when) return ''
  return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: WAT }).format(when)
}

/** ISO instants for the countdown and the calendar link. */
export const startIso = (content: WeddingContent): string | null => {
  const when = parseWhen(content)
  return when ? when.toISOString() : null
}

export const googleCalendarUrl = (content: WeddingContent): string | null => {
  const when = parseWhen(content)
  if (!when) return null

  const end = new Date(when.getTime() + 4 * 60 * 60 * 1000)
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const title = [content.partner1, content.partner2].filter(Boolean).join(' & ')

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title ? `Wedding of ${title}` : 'Wedding',
    dates: `${stamp(when)}/${stamp(end)}`,
    location: [content.venueName, content.venueAddress].filter(Boolean).join(', '),
    ctz: WAT,
  })

  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export const mapsUrl = (content: WeddingContent): string | null => {
  if (content.mapUrl) return content.mapUrl
  const query = [content.venueName, content.venueAddress].filter(Boolean).join(', ')
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null
}

/** RSVPs are closed once the deadline day has passed in Lagos. */
export const rsvpOpen = (content: WeddingContent): boolean => {
  if (content.rsvpEnabled === false) return false
  if (!content.rsvpDeadline) return true
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: WAT }).format(new Date())
  return today <= content.rsvpDeadline
}

export const scheduleItems = (content: WeddingContent): ScheduleItem[] =>
  (content.schedule ?? []).filter((item) => item && (item.time || item.title))

export const galleryImages = (content: WeddingContent): string[] =>
  (content.gallery ?? []).filter((url) => typeof url === 'string' && url.length > 0).slice(0, 12)

// ---------------------------------------------------------------------------
// Colour
//
// A couple can choose any background they like, so no text colour can be
// fixed in the template. Everything that must stay readable is derived from
// their two choices and checked against WCAG contrast — a deep burgundy page
// gets light writing without anyone having to think about it.
// ---------------------------------------------------------------------------

type Rgb = [number, number, number]

const toRgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

const toHex = (rgb: Rgb): string =>
  '#' +
  rgb
    .map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0'))
    .join('')

/** Blend toward another colour. 0 keeps a, 1 returns b. */
const mix = (a: string, b: string, amount: number): string => {
  const from = toRgb(a)
  const to = toRgb(b)
  const t = Math.max(0, Math.min(1, amount))
  return toHex([
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ])
}

/** WCAG relative luminance. */
const luminance = (hex: string): number => {
  const [r, g, b] = toRgb(hex).map((n) => {
    const s = n / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/**
 * Nudges a colour toward whichever end the background is not, until it is
 * legible on it. A colour that already reads comes back untouched, so a
 * couple's choice is only overridden when it would otherwise disappear.
 */
const legible = (colour: string, on: string, ratio: number): string => {
  if (contrast(colour, on) >= ratio) return colour

  // Try both directions rather than guessing one from the background's
  // luminance. A mid-tone background like sage sits below any sensible
  // "is it dark" threshold yet can only be cleared by going darker, not
  // lighter — guessing picked white and capped out at 2.6:1.
  let best = colour
  let bestRatio = contrast(colour, on)

  for (const towards of ['#000000', '#ffffff']) {
    for (let step = 1; step <= 20; step += 1) {
      const candidate = mix(colour, towards, step / 20)
      const reached = contrast(candidate, on)
      if (reached >= ratio) return candidate
      if (reached > bestRatio) {
        best = candidate
        bestRatio = reached
      }
    }
  }

  // Some backgrounds cannot carry the target at all — a mid grey tops out
  // around 5:1 against anything. Return the most readable colour available
  // rather than pretending, and never silently change what they chose.
  return best
}

export interface Palette {
  accent: string
  bg: string
  deep: string
  ink: string
  line: string
  card: string
  /** Legible against `deep` — for text sitting on a dark band. */
  onDeep: string
}

export const palette = (
  content: WeddingContent,
  fallbackAccent: string,
  fallbackBackground: string
): Palette => {
  const chosen = safeColor(content.accent, fallbackAccent)
  const bg = safeColor(content.background, fallbackBackground)
  const dark = luminance(bg) < 0.35
  const away = dark ? '#ffffff' : '#000000'

  const deep = legible(mix(chosen, away, 0.35), bg, 5.5)

  return {
    accent: legible(chosen, bg, 4.5),
    bg,
    deep,
    // Whichever end reads better on the deep band. A template that paints
    // text onto that band cannot use the page background for it: the couple
    // may have made the page dark too.
    onDeep: contrast('#ffffff', deep) >= contrast('#000000', deep) ? '#ffffff' : '#000000',
    // Body text keeps a trace of the couple's background rather than being
    // flat grey, then is pushed until it clears the stricter 7:1 ratio.
    ink: legible(mix(bg, away, 0.86), bg, 7),
    line: dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.12)',
    card: dark ? mix(bg, '#ffffff', 0.1) : '#ffffff',
  }
}

// ---------------------------------------------------------------------------
// Type
//
// A typed-in font name cannot work: the page loads specific families from
// Google Fonts, so anything else falls back to Times New Roman without
// telling anyone. These are real pairings — a face for the names, one for
// reading, one for the flourishes — each checked against both layouts.
// ---------------------------------------------------------------------------

export interface FontSet {
  label: string
  /** Google Fonts query fragments, without the leading ? or display=swap. */
  query: string
  display: string
  body: string
  script: string
}

const SANS = 'ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif'

const FONT_SETS: Record<string, FontSet> = {
  editorial: {
    label: 'Editorial — crisp and modern',
    query: 'family=DM+Serif+Display&family=Outfit:wght@300;400;500;600&family=Great+Vibes',
    display: '"DM Serif Display",Georgia,serif',
    body: `"Outfit",${SANS}`,
    script: '"Great Vibes",cursive',
  },
  timeless: {
    label: 'Timeless — fine and formal',
    query:
      'family=Cormorant+Garamond:wght@300;400;500;600&family=Jost:wght@300;400;500&family=Pinyon+Script',
    display: '"Cormorant Garamond",Georgia,"Times New Roman",serif',
    body: `"Jost",${SANS}`,
    script: '"Pinyon Script",cursive',
  },
  dramatic: {
    label: 'Dramatic — high contrast',
    query:
      'family=Bodoni+Moda:wght@400;500;600&family=Jost:wght@300;400;500&family=Italianno',
    display: '"Bodoni Moda",Didot,Georgia,serif',
    body: `"Jost",${SANS}`,
    script: '"Italianno",cursive',
  },
  warm: {
    label: 'Warm — friendly and open',
    query:
      'family=Playfair+Display:wght@400;500;600&family=Lato:wght@300;400;700&family=Dancing+Script:wght@400;700',
    display: '"Playfair Display",Georgia,serif',
    body: `"Lato",${SANS}`,
    script: '"Dancing Script",cursive',
  },
  gentle: {
    label: 'Gentle — soft and rounded',
    query:
      'family=Lora:wght@400;500;600&family=Nunito+Sans:wght@300;400;600&family=Parisienne',
    display: '"Lora",Georgia,serif',
    body: `"Nunito Sans",${SANS}`,
    script: '"Parisienne",cursive',
  },
  regal: {
    label: 'Regal — carved and classical',
    query: 'family=Marcellus&family=Karla:wght@300;400;500&family=Allura',
    display: '"Marcellus",Georgia,serif',
    body: `"Karla",${SANS}`,
    script: '"Allura",cursive',
  },
}

/** For the builder's dropdown, so the names live in one place. */
export const FONT_OPTIONS = Object.entries(FONT_SETS).map(([value, set]) => ({
  value,
  label: set.label,
}))

/**
 * Letters most of the headline faces above do not carry: the dotted vowels
 * and s of Yoruba and Igbo, and n with a grave. The browser borrows a missing
 * letter from another font, so a name like Ọláṣubòmí came out in two weights.
 */
const DOTTED = /[ẸẹỌọṢṣỊịỤụǸǹ]/

/**
 * What the names are set in instead, chosen to sit close to each style. Each
 * was checked for every letter above. One weight each on purpose: with only
 * that face loaded the browser uses it whatever weight a template asks for.
 * Timeless is absent because its own face already has them all.
 */
const DOTTED_FACES: Record<string, { query: string; display: string }> = {
  editorial: { query: 'family=Playfair:wght@700', display: '"Playfair",Georgia,serif' },
  dramatic: { query: 'family=Noto+Serif+Display:wght@500', display: '"Noto Serif Display",Georgia,serif' },
  warm: { query: 'family=Playfair:wght@500', display: '"Playfair",Georgia,serif' },
  gentle: { query: 'family=Noto+Serif+Display:wght@400', display: '"Noto Serif Display",Georgia,serif' },
  regal: { query: 'family=Cormorant:wght@600', display: '"Cormorant",Georgia,serif' },
}

export const fontsFor = (content: WeddingContent): FontSet => {
  const asked = String(content.fonts ?? '')
  const key = Object.hasOwn(FONT_SETS, asked) ? asked : 'editorial'
  const set = FONT_SETS[key]

  // NFC because some phones send Ọ as an O followed by a separate dot.
  const names = [content.partner1, content.partner2, content.brideParents, content.groomParents]
    .join(' ')
    .normalize('NFC')
  const face = DOTTED_FACES[key]
  if (!face || !DOTTED.test(names)) return set

  // The headline family is always first in a set's query, so only it is swapped.
  return { ...set, display: face.display, query: set.query.replace(/^[^&]+/, face.query) }
}

export const coupleNames = (content: WeddingContent): string =>
  [content.partner1, content.partner2].filter(Boolean).join(' & ')

/**
 * Makes a double-tapped RSVP harmless. The page mints one key per form load
 * and sends it with the response; the server recognises a repeat as the
 * submission it already holds rather than a second guest.
 *
 * Both halves live here so a template cannot carry the field and forget the
 * initialiser, or the reverse. The initialiser is self-contained and can be
 * dropped anywhere in a template's script block.
 */
/**
 * Motion for a published invitation, shared so every template moves the same
 * way and the rules below are written once.
 *
 * The important inversion: nothing is hidden by default. The CSS only applies
 * under a `js` class that the script adds, and the script removes it again if
 * anything throws. A guest whose JavaScript is blocked, slow or broken sees
 * the whole invitation — never a blank page on someone's wedding day.
 *
 * Targets `section` and the hero's children directly, so a template needs no
 * markup changes to take part. No library, no scroll listener, one observer.
 */
export const MOTION_CSS = `
@media (prefers-reduced-motion:no-preference){
  .js section,.js [data-reveal]{opacity:0;transform:translateY(22px);
    transition:opacity .8s cubic-bezier(.2,.7,.3,1),transform .8s cubic-bezier(.2,.7,.3,1)}
  .js section.seen,.js [data-reveal].seen{opacity:1;transform:none}
  .js .hero>*{animation:sf-enter .9s cubic-bezier(.2,.7,.3,1) both}
  .js .hero>*:nth-child(1){animation-delay:.05s}
  .js .hero>*:nth-child(2){animation-delay:.17s}
  .js .hero>*:nth-child(3){animation-delay:.29s}
  .js .hero>*:nth-child(4){animation-delay:.41s}
  .js .hero>*:nth-child(5){animation-delay:.53s}
  .js .hero>*:nth-child(6){animation-delay:.65s}
  .js .hero>*:nth-child(n+7){animation-delay:.74s}
  @keyframes sf-enter{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
}`

export const MOTION_INIT = `${FIT_NAMES}
  <script>
  (function(){
    try{
      if(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      document.documentElement.classList.add('js');
      var targets=document.querySelectorAll('section,[data-reveal]');
      if(!('IntersectionObserver' in window)){
        for(var i=0;i<targets.length;i++) targets[i].classList.add('seen');
        return;
      }
      var io=new IntersectionObserver(function(es){
        for(var i=0;i<es.length;i++){
          if(es[i].isIntersecting){ es[i].target.classList.add('seen'); io.unobserve(es[i].target) }
        }
      },{rootMargin:'0px 0px -12% 0px',threshold:.04});
      for(var j=0;j<targets.length;j++) io.observe(targets[j]);
    }catch(e){
      // Put everything back rather than leaving sections hidden.
      try{ document.documentElement.classList.remove('js') }catch(_){}
    }
  })();
  </script>`

/**
 * Remembers on this device that a reply was already sent.
 *
 * Deliberately not a lock. Shared phones are ordinary — one handset goes round
 * a family, and a guest replies for a relative who does not use WhatsApp.
 * Blocking the second reply would quietly cost the couple guests from their
 * headcount, which is worse than a duplicate they can see.
 *
 * So: no blank form on a return visit, and a plain way to reply again on
 * purpose. Declared inside each template's RSVP script, so rsvpRemember() is
 * in scope where the submit succeeds.
 */
export const RSVP_ONCE = (siteId: string): string => `
    var rsvpKey='safwah_rsvp_'+${JSON.stringify(siteId)};
    function rsvpRemember(){ if(form) form.reset(); try{ localStorage.setItem(rsvpKey,'1') }catch(e){} }
    (function(){
      // boarding-pass declares form without guaranteeing it exists, so this
      // checks rather than assuming every caller has already returned early.
      if(!form) return;
      var already=false; try{ already=localStorage.getItem(rsvpKey)==='1' }catch(e){}
      if(!already) return;
      var out=document.getElementById('rsvpMsg'); if(!out) return;
      form.style.display='none';
      out.textContent='You have already replied from this device. ';
      var again=document.createElement('button');
      again.type='button';
      again.textContent='Reply for someone else';
      again.style.cssText='background:none;border:0;padding:0;font:inherit;'
        +'text-decoration:underline;cursor:pointer;color:inherit';
      again.addEventListener('click',function(){ form.style.display=''; out.textContent='' });
      out.appendChild(again);
    })();`

export const SUBMISSION_ID_FIELD = '<input type="hidden" name="submissionId" autocomplete="off">'

export const SUBMISSION_ID_INIT = `(function(){
    var f=document.getElementById('rsvpForm'); if(!f) return;
    var sid=f.querySelector('input[name=submissionId]'); if(!sid||sid.value) return;
    sid.value=(window.crypto&&crypto.randomUUID)?crypto.randomUUID()
      :Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  })();`