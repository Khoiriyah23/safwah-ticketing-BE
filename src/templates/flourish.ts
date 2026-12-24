import type { WeddingContent } from './content'
import { esc, safeColor } from './shared'

/**
 * The movement that belongs to one design only. What every template shares
 * lives in shared.ts as MOTION_CSS and MOTION_INIT.
 *
 * The same promise holds here: anything that starts hidden does so only under
 * the `js` class, which MOTION_INIT adds when scripts run and the guest has
 * not asked their phone for less movement. Everyone else sees a still page
 * with nothing missing.
 */

const isDark = (hex: string): boolean => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255 < 0.5
}

// On a light page the small line needs the darker ink, and over a photograph,
// which is always darkened, all the lettering needs to be white.
const LIGHT_PAGE =
  '<style>.hero .lede{color:var(--ink)}.hero:not(.no-photo),.hero:not(.no-photo) .lede{color:#fff}</style>'

/**
 * aurora — northern lights behind the names, in the couple's own colours.
 *
 * Painted on a tiny canvas and stretched, so it costs no download and little
 * battery. It rests whenever the top of the page is out of sight. Only checked
 * #rrggbb values get through, because they are written into a script.
 */
export const auroraLights = (c: WeddingContent, accent: string, background: string): string => {
  const colours = [accent, ...(c.colours ?? []).map((x) => safeColor(x?.hex, '')).filter(Boolean)].slice(0, 3)
  return `
  <canvas class="lights" aria-hidden="true"></canvas>
  <script>
  (function(){
    try{
      var cv=document.querySelector('.lights'),k=cv.getContext('2d');
      var W=cv.width=180,H=cv.height=110,C=${JSON.stringify(colours)},dark=${isDark(background)};
      var rays=C.map(function(hex){
        var s=document.createElement('canvas'); s.width=1; s.height=64;
        var q=s.getContext('2d'),g=q.createLinearGradient(0,0,0,64);
        g.addColorStop(0,hex+'00'); g.addColorStop(.55,hex+'66'); g.addColorStop(.86,hex+'ff'); g.addColorStop(1,hex+'00');
        q.fillStyle=g; q.fillRect(0,0,1,64); return s;
      });
      var calm=k.createLinearGradient(0,H*.1,0,H*.7);
      calm.addColorStop(0,'rgba(0,0,0,0)'); calm.addColorStop(.28,'rgba(0,0,0,.86)'); calm.addColorStop(1,'rgba(0,0,0,.86)');
      function paint(t){
        k.clearRect(0,0,W,H);
        k.globalCompositeOperation=dark?'lighter':'source-over';
        for(var b=0;b<3;b++) for(var x=0;x<W;x++){
          var foot=H*(.2+.1*b)+Math.sin(x*.034+t*.32+b*2.1)*9+Math.sin(x*.083-t*.21+b)*4;
          var tall=H*(.4+.13*Math.sin(x*.045-t*.27+b*1.7));
          var glow=.5+.5*Math.sin(x*.03+t*.4+b*2.6),fine=.72+.28*Math.sin(x*.55+t*.9+Math.sin(x*.21+b)*3);
          k.globalAlpha=(dark?.62:.5)*glow*fine;
          k.drawImage(rays[b%rays.length],x,foot-tall,1,tall);
        }
        // Thinned behind the words, so they stay easy to read.
        k.globalAlpha=1; k.globalCompositeOperation='destination-out';
        k.fillStyle=calm; k.fillRect(0,0,W,H);
      }
      // The clock, not the page load: the builder redraws as the couple types,
      // and the lights should carry on rather than jump back to the start.
      function now(){ return Date.now()/1000%100000 }
      paint(now());
      if(!window.IntersectionObserver||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var on=false,last=0;
      function frame(ms){
        if(!on) return;
        if(ms-last>32){ last=ms; paint(now()) }
        requestAnimationFrame(frame);
      }
      new IntersectionObserver(function(es){
        var was=on; on=es[es.length-1].isIntersecting;
        if(on&&!was) requestAnimationFrame(frame);
      }).observe(cv);
    }catch(e){}
  })();
  </script>${isDark(background) ? '' : LIGHT_PAGE}`
}

/** aurora — the notes each partner wrote, in their own words. */
export const auroraLetters = (c: WeddingContent): string => {
  const letters = [
    { from: c.partner1, text: c.letter1 },
    { from: c.partner2, text: c.letter2 },
  ].filter((x) => x.text && x.text.trim())
  if (!letters.length) return ''
  return `
    <section class="wrap sec center">
      <p class="eyebrow">In our own words</p>
      ${letters
        .map(
          (x) => `
      <figure class="letter">
        <p class="story">${esc(x.text)}</p>
        ${x.from ? `<figcaption>${esc(x.from)}</figcaption>` : ''}
      </figure>`
        )
        .join('')}
    </section>`
}

export const AURORA_CSS = `
.lights{position:absolute;inset:0;width:100%;height:100%}
.hero-media .lights{z-index:1}
.hero:not(.no-photo) .lights{mix-blend-mode:screen;opacity:.6}
/* The dark layer is for photographs. Without one it only hides the lights. */
.hero-media::after{z-index:2}
.hero.no-photo .hero-media::after{background:linear-gradient(transparent 62%,var(--page))}
.letter{margin:0 auto 44px;max-width:540px}
.letter:last-child{margin-bottom:0}
.letter figcaption{font-family:var(--script);font-size:2rem;line-height:1.3;color:var(--accent);margin-top:12px}
/* A gold line leads the eye from one part of the day to the next. */
.sec::before{content:"";display:block;width:1px;height:72px;margin:0 auto 34px;
  background:linear-gradient(transparent,var(--accent));transform-origin:top}
@media (prefers-reduced-motion:no-preference){
  .js .sec::before{transform:scaleY(0);transition:transform 1.5s .25s cubic-bezier(.3,.6,.2,1)}
  .js .sec.seen::before{transform:none}
  /* The names come into focus like the title of a film. */
  .js .hero h1{animation:au-title 2.4s .3s cubic-bezier(.2,.7,.2,1) both}
  .js .hero .rule{animation:au-rule 1.4s 1.3s cubic-bezier(.2,.7,.2,1) both}
  .js .hero .cue{animation:sf-cue 2.4s ease-in-out infinite}
}
@keyframes au-title{from{opacity:0;filter:blur(16px);transform:scale(1.09)}to{opacity:1;filter:blur(0);transform:none}}
@keyframes au-rule{from{transform:scaleX(0)}to{transform:none}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.hero-media img,.cue{animation:none}}`

/** aso-oke — everything moves the way cloth does: lifted, folded or woven. */
export const ASO_OKE_CSS = `
/* A band of the couple's own cloth under every heading. */
.sec h2::after{content:"";display:block;width:min(12rem,64%);height:15px;margin-top:1rem;
  background:var(--cloth) 0 -5px/48px auto}
/* A wide screen gets cloth down both sides and the words between them. The
   second strip weaves upwards, so the two finish the page together. */
@media (min-width:900px){
  body::after{content:"";position:fixed;top:0;bottom:0;right:0;width:var(--edge);z-index:2;
    background:var(--cloth) 0 0/100% auto repeat-y;box-shadow:-3px 0 14px rgba(0,0,0,.3);
    clip-path:inset(var(--left) 0 0 -20px)}
  #page{margin-right:var(--edge);text-align:center}
  footer{margin-right:calc(var(--edge)*-1)}
  .wrap{max-width:52rem;margin-inline:auto}
  .hero{align-items:center}
  .hero h1{width:100%}
  .hero dl{text-align:left}
  .sec h2::after,.folds,.story,.letter,.timeline,.faq,.contacts,form,.wishes,.verse-item{margin-inline:auto}
  .verse.rtl{text-align:center}
  .cd,.actions,.swatches{justify-content:center}
  .rail{justify-content:safe center}
  .timeline,.faq,.contacts,form,.wishes{text-align:left}
}
@media (prefers-reduced-motion:no-preference){
  .js .sec h2::after{clip-path:inset(0 100% 0 0);transition:clip-path 1.5s .3s cubic-bezier(.4,0,.2,1)}
  .js .sec.seen h2::after{clip-path:inset(0)}
  /* Light passes over the closed cloth while it waits to be opened. */
  .js .open.on:not(.go) .strips::after{content:"";position:absolute;inset:0;
    background:linear-gradient(100deg,transparent 38%,rgba(255,255,255,.26) 50%,transparent 62%);
    animation:ao-sheen 5s ease-in-out infinite}
  /* The names wait for the cloth, then rise as it lifts. */
  .js .hero h1 span{animation:ao-rise .9s .2s cubic-bezier(.2,.7,.2,1) both}
  .js .hero h1 span:nth-child(2){animation-delay:.3s}
  .js .hero h1 span:nth-child(3){animation-delay:.4s}
  .js .open.go~#page h1 span{animation-delay:.8s}
  .js .open.go~#page h1 span:nth-child(2){animation-delay:.95s}
  .js .open.go~#page h1 span:nth-child(3){animation-delay:1.1s}
  .js.locked .hero,.js.locked .hero *{animation-play-state:paused}
  .js .fold{opacity:0;transform:perspective(700px) translateY(-20px) rotateX(-75deg);transform-origin:top;
    transition:transform 1.1s .35s cubic-bezier(.2,.8,.3,1),opacity .4s .35s}
  .js .fold:nth-child(2){transition-delay:.55s}
  .js .fold:nth-child(3){transition-delay:.75s}
  .js .seen .fold{opacity:1;transform:none}
  /* At the end the cloth closes again behind the couple's names. */
  .js footer[data-reveal]{opacity:1;transform:none}
  .js footer .strips i{transform:translateY(-101%);transition:transform 1.3s cubic-bezier(.3,0,.2,1)}
  .js footer .strips i:nth-child(even){transform:translateY(101%)}
  .js footer.seen .strips i{transform:none}
}
@keyframes ao-sheen{0%{transform:translateX(-70%)}65%,100%{transform:translateX(70%)}}
@keyframes ao-rise{from{clip-path:inset(-20% -20% 100% -20%);transform:translateY(.45em)}
  to{clip-path:inset(-20% -20% -30% -20%);transform:none}}`
