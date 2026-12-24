/**
 * Keeps the couple's names whole on every screen.
 *
 * Each name stays on one line, and the lettering shrinks until the longer one
 * fits. Only when a full name would become too small to read does it move to
 * a second line, and then between words, never inside one.
 *
 * It watches the room the names actually have rather than the window. A
 * scrollbar appearing, or the real typeface arriving after a fallback, changes
 * the fit without the window changing size at all.
 *
 * Part of MOTION_INIT, so every template has it without asking.
 */
export const FIT_NAMES = `
  <script>
  (function(){
    try{
      var els=[].slice.call(document.querySelectorAll('h1,.patch-names'));
      var jobs=els.map(function(el){
        var w=document.createTreeWalker(el,4),texts=[],n;
        while(n=w.nextNode()) texts.push({node:n,plain:n.data,whole:n.data.trim().split(' & ').map(function(s){ return s.replace(/ /g,'\\u00a0') }).join(' & ')});
        return {el:el,texts:texts,room:-1};
      });
      function write(job,kind){ job.texts.forEach(function(t){ if(t.plain.trim()&&t.node.data!==t[kind]) t.node.data=t[kind] }) }
      function size(el){ return parseFloat(getComputedStyle(el).fontSize) }
      // The width the longest unbreakable piece needs.
      function need(el){
        var s=el.style,w=s.width,m=s.maxWidth,o=s.overflowWrap;
        s.width='min-content'; s.maxWidth='none'; s.overflowWrap='normal';
        var px=el.offsetWidth;
        s.width=w; s.maxWidth=m; s.overflowWrap=o;
        return px;
      }
      function shrink(job,room){
        job.el.style.fontSize='';
        for(var i=0;i<3;i++){
          var px=need(job.el);
          if(px<=room) break;
          job.el.style.fontSize=Math.floor(size(job.el)*room/px*98)/100+'px';
        }
        return size(job.el);
      }
      function fit(force){
        jobs.forEach(function(job){
          var box=job.el.parentNode,c=getComputedStyle(box);
          var room=box.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);
          if(room<=0||(!force&&room===job.room)) return;
          job.room=room;
          write(job,'whole');
          if(shrink(job,room)<(job.el.nodeName==='H1'?24:18)){ write(job,'plain'); shrink(job,room) }
        });
      }
      fit(true);
      if(window.ResizeObserver){
        var ro=new ResizeObserver(function(){ fit(false) });
        jobs.forEach(function(job){ ro.observe(job.el.parentNode) });
      }
      addEventListener('resize',function(){ fit(false) });
      if(document.fonts){
        document.fonts.ready.then(function(){ fit(true) });
        if(document.fonts.addEventListener) document.fonts.addEventListener('loadingdone',function(){ fit(true) });
      }
    }catch(e){}
  })();
  </script>`
