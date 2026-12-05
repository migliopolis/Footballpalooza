/* Tap a logo or a face to go there: anywhere on the site, an FBP team logo opens that team's page (#now/team/<id>)
   and a player's headshot opens his Player Page (#now/player/<MFL id>), unless the picture already does something
   when tapped. "Already does something" = it sits inside a link, button or form control, inside anything wired to a
   click handler (an element carrying data-* attributes, which is how the site's pages wire theirs), or it already
   shows the hand cursor before this script touches it. Headshots are ESPN's (img src or background-image); their
   ESPN ids map to MFL ids through data/mfl/players.json, loaded on the first tap. */
(function () {
  const HS = /\/headshots\/nfl\/players\/full\/(\d+)\.png/;
  let LOGO = null, ESPN = null;
  const logos = () => { if (LOGO) return LOGO; const T = window.FBP && FBP.teams ? FBP.teams() : null; if (!T) return {};
    LOGO = {}; Object.entries(T).forEach(([f, t]) => { if (t && t.logo) try { LOGO[new URL(t.logo, location.href).href] = f; } catch (e) {} }); return LOGO; };
  const espnMap = () => ESPN ? Promise.resolve(ESPN) : FBPU.json('data/mfl/players.json').then(mp => {
    ESPN = {}; const i = ((mp && mp.fields) || []).indexOf('espn_id');
    Object.entries((mp && mp.players) || {}).forEach(([k, v]) => { if (v[i]) ESPN[v[i]] = k; }); return ESPN; });
  // what a picture points at: ['team', id] or ['espn', id], or null
  function target(el) {
    if (el.tagName === 'IMG') { const f = logos()[el.src]; if (f) return ['team', f];
      const m = HS.exec(el.src); return m ? ['espn', m[1]] : null; }
    const bg = el.style && el.style.backgroundImage, m = bg && HS.exec(bg);
    return m ? ['espn', m[1]] : null;
  }
  const busy = el => {
    if (el.closest('a, button, label, input, select, textarea, summary, [role="button"], [onclick], .top, .tabs, .ticker')) return true;
    for (let n = el; n && n !== document.body; n = n.parentElement) if ([...n.attributes].some(a => a.name.startsWith('data-') && a.name !== 'data-fbp-go')) return true;
    return getComputedStyle(el).cursor === 'pointer';
  };
  // decide once per picture, before marking it (the mark itself changes the cursor)
  function eligible(el) {
    if (el.dataset.fbpGo) return el.dataset.fbpGo === '1' ? target(el) : null;
    const t = target(el); const ok = !!t && !busy(el);
    el.dataset.fbpGo = ok ? '1' : '0'; if (ok) el.classList.add('fbp-go');
    return ok ? t : null;
  }
  const pic = e => { const el = e.target; return el && el.nodeType === 1 && (el.tagName === 'IMG' || (el.style && el.style.backgroundImage)) ? el : null; };
  document.addEventListener('mouseover', e => { const el = pic(e); if (el) eligible(el); }, { passive: true });
  document.addEventListener('click', e => {
    const el = pic(e); if (!el || e.defaultPrevented || e.button) return;
    const t = eligible(el); if (!t) return;
    e.preventDefault();
    if (t[0] === 'team') { const h = '#now/team/' + t[1]; if (location.hash !== h) location.hash = h; return; }
    espnMap().then(M => { const id = M[t[1]]; if (id && location.hash !== '#now/player/' + id) location.hash = '#now/player/' + id; });
  });
})();
