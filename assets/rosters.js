/* League Now > Rosters (#now/rosters, #now/rosters/<franchise>): every FBP roster, from data/rosters.json
   (scripts/rosters.py). Team logos up top pick the team. Tiles, points by week against the league average, and a
   roster table grouped by position (then taxi and IR) that sorts by any column. Tapping a player opens his box:
   News, Game log and Schedule load from ESPN when opened (news is ESPN's RotoWire feed); Analytics and Salary come
   from the site's own data. */
window.FBPRosters = (function () {
  let R = null, loading = false, failed = false, X = null;
  let sort = ['sal', -1];
  let pickX = null;
  let wkShut = false, noteShut = false, howOpen = false, schedShut = true;   // howOpen: the Roster table's how-to-read notes
  try { wkShut = localStorage.getItem('fbp-ro-wk') === 'shut'; noteShut = localStorage.getItem('fbp-ro-note') === 'shut'; schedShut = localStorage.getItem('fbp-ro-sched') !== 'open'; } catch (e) {}   // where the team-logo row was scrolled, so picking a team doesn't send it back to the start
  const open = new Set(), tabOf = {}, cache = {};
  let ppShut = {}; try { ppShut = JSON.parse(localStorage.getItem('fbp-pp-fold') || '{}') || {}; } catch (e) {}
  // Player Page: the sections from Season analytics down fold (tap the header) and reorder (press and hold a header,
  // then drag it up or down); both remembered on this device for every player
  let ppOrder = []; try { ppOrder = JSON.parse(localStorage.getItem('fbp-pp-order2') || '[]') || []; } catch (e) {}
  // the Player Page's sections come in four labeled groups (Right now, This season, Value, History); each group's
  // sections can be dragged into another order within the group
  function group(label, items) {
    const body = sortable(items); if (!items.some(x => x[2])) return '';
    return `<h3 class="pp-grp"><span>${label}</span></h3>${body}`;
  }
  function sortable(items) {
    const at = k => { const i = ppOrder.indexOf(k); return i < 0 ? 100 + items.findIndex(x => x[0] === k) : i; };
    const list = items.filter(x => x[2]).sort((a, b) => at(a[0]) - at(b[0]));
    return `<div class="pp-sort">${list.map(([k, title, body, cls]) => `<section class="card ro-card pp-sec ro-fold pp-drag${cls ? ' ' + cls : ''}${ppShut[k] ? ' shut' : ''}" data-pp-k="${k}"><button type="button" class="ro-tog" data-pp-fold="${k}" aria-expanded="${!ppShut[k]}" title="Tap to open or close · press and hold to move"><span class="ro-car" aria-hidden="true"></span><h2>${title}</h2><span class="pp-grip" aria-hidden="true">⋮⋮</span></button><div class="ro-fb">${body}</div></section>`).join('')}</div>`;
  }
  // press and hold a header for 450ms to pick the section up; drag; let go to drop
  let drag = null, holdT = 0, justDragged = false;
  const endHold = () => { clearTimeout(holdT); holdT = 0; };
  document.addEventListener('pointerdown', e => {
    const h = e.target.closest && e.target.closest('.pp-drag > .ro-tog'); if (!h || (e.button != null && e.button !== 0)) return;
    const sec = h.parentElement, x0 = e.clientX, y0 = e.clientY;
    endHold();
    holdT = setTimeout(() => {
      holdT = 0; drag = { sec, list: sec.parentElement, y: y0, id: e.pointerId };
      sec.classList.add('pp-lift'); document.body.classList.add('pp-dragging');
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (err) {}
    }, 450);
    const cancel = ev => { if (Math.abs(ev.clientX - x0) > 8 || Math.abs(ev.clientY - y0) > 8) endHold(); };
    h.addEventListener('pointermove', cancel, { once: false });
    const up = () => { endHold(); h.removeEventListener('pointermove', cancel); };
    h.addEventListener('pointerup', up, { once: true }); h.addEventListener('pointercancel', up, { once: true });
  });
  const moveTo = y => {
    if (!drag) return;
    const { sec, list } = drag, sibs = [...list.children].filter(c => c !== sec);
    const next = sibs.find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
    if (next) { if (sec.nextElementSibling !== next) list.insertBefore(sec, next); } else if (list.lastElementChild !== sec) list.appendChild(sec);
  };
  document.addEventListener('pointermove', e => { if (drag) { e.preventDefault(); moveTo(e.clientY); } }, { passive: false });
  document.addEventListener('touchmove', e => { if (drag) { e.preventDefault(); moveTo(e.touches[0].clientY); } }, { passive: false });
  const drop = () => {
    if (!drag) return;
    const { sec, list } = drag; drag = null; justDragged = true; setTimeout(() => { justDragged = false; }, 300);
    sec.classList.remove('pp-lift'); document.body.classList.remove('pp-dragging');
    const now = [...list.children].map(c => c.dataset.ppK);
    ppOrder = [...now, ...ppOrder.filter(k => !now.includes(k))];   // keys this player doesn't have keep their place
    try { localStorage.setItem('fbp-pp-order2', JSON.stringify(ppOrder)); } catch (err) {}
  };
  document.addEventListener('pointerup', drop); document.addEventListener('pointercancel', drop); document.addEventListener('touchend', drop);
  document.addEventListener('contextmenu', e => { if (drag || holdT) e.preventDefault(); });
  // player search across all 12 rosters: the results list redraws in place as you type, so the box keeps focus
  let findQ = '';
  const fold = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/-/g, ' ').replace(/[^a-z0-9 ]/g, '');
  function findHits() {
    const t = fold(findQ).split(' ').filter(Boolean); if (!R || !t.length) return null;
    const out = [];
    Object.entries(R.teams).forEach(([f, tm]) => tm.rows.forEach(r => { const n = fold(r.name);
      if (t.every(x => n.includes(x))) out.push({ r, f, lead: n.startsWith(t[0]) || n.split(' ').some(w => w.startsWith(t[0])) }); }));
    return out.sort((a, b) => (b.lead - a.lead) || b.r.sal - a.r.sal).slice(0, 8);
  }
  function findList() {
    const hits = findHits(); if (!hits) return '';
    const esc = X.esc, tmx = f => X.teams[f] || {};
    if (!hits.length) return '<div class="ro-res" role="listbox"><p class="ro-none">No rostered player matches. Free agents are on the Stats page.</p></div>';
    return `<div class="ro-res" role="listbox">${hits.map(({ r, f }, i) => {
      const img = r.pos === 'DEF' && r.nfl ? `class="ro-def" style="background-image:url(https://a.espncdn.com/i/teamlogos/nfl/500/${NFL_ESPN[r.nfl] || r.nfl.toLowerCase()}.png)"`
        : r.espn ? `class="tcr${FBPU.ovc(r.id)}" style="background-image:url(${FBPU.headshot(r.espn)}),var(--ovg,var(--ov0));${FBPU.tc(f)}"` : '';
      const st = r.st === 'TAXI_SQUAD' ? ' · taxi' : r.st === 'INJURED_RESERVE' ? ' · IR' : '';
      return `<a role="option" href="#now/team/${f}/${r.id}" data-ro-hit${i === 0 ? ' class="on"' : ''}><span class="ro-ph"><span ${img}></span></span>
        <span class="ro-rn"><b>${esc(r.name)}</b><small>${r.pos}${r.nfl ? ' · ' + esc(r.nfl) : ''} · ${$(r.sal)}${st}</small></span>
        <span class="ro-rt">${tmx(f).logo ? `<img src="${tmx(f).logo}" alt="">` : ''}<b>${esc(tmx(f).abbr || '')}</b></span></a>`; }).join('')}</div>`;
  }
  function findBox(esc) {
    return `<div class="ro-find"><input class="pr-q ro-q" type="search" placeholder="Find a player on any roster" aria-label="Find a player on any roster" autocomplete="off" value="${esc(findQ)}">${findList()}</div>`;
  }
  const findRedraw = () => { const box = document.querySelector('.ro-find'); if (!box) return;
    const old = box.querySelector('.ro-res'); if (old) old.remove(); box.insertAdjacentHTML('beforeend', findList()); };
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.ro-q')) { findQ = e.target.value; findRedraw(); } });
  document.addEventListener('keydown', e => {
    if (!(e.target.matches && e.target.matches('.ro-q'))) return;
    const list = [...document.querySelectorAll('[data-ro-hit]')], i = list.findIndex(a => a.classList.contains('on'));
    if (e.key === 'Escape') { findQ = ''; e.target.value = ''; findRedraw(); return; }
    if (!list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      list.forEach((a, k) => a.classList.toggle('on', k === j)); list[j].scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter') { e.preventDefault(); findQ = ''; location.hash = list[Math.max(i, 0)].getAttribute('href').slice(1); }
  });
  function load() {
    if (R || loading) return;
    loading = true;
    FBPU.json('data/rosters.json').then(j => j == null ? Promise.reject() : j)
      .then(j => { R = j; loading = false; redraw(); })
      .catch(() => { failed = true; loading = false; redraw(); });
  }
  const redraw = () => { const y = window.scrollY; if (X && X.rerender) { X.rerender(); window.scrollTo(0, y); } };
  const $ = n => '$' + Math.round(n);
  const fx = (v, d) => v == null ? '—' : (+v).toFixed(d);
  const sg = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
  const ord = FBPU.ord;
  const POS = ['QB', 'RB', 'WR', 'TE', 'DEF'];
  const GRP = { QB: 'Quarterbacks', RB: 'Running backs', WR: 'Wide receivers', TE: 'Tight ends', DEF: 'Defense' };
  const YEARS = k => (R.season || 2026) + 1 + k;
  const TABS = [['news', 'News'], ['log', 'Game log'], ['sched', 'Schedule'], ['an', 'Analytics'], ['sal', 'Salary'], ['jour', 'Journey'], ['card', 'Player Card']];
  const STEP = { 3: [3, 6], 5: [3, 6, 9, 12], 6: [0, 3, 6, 9, 12] };
  const NFL_ESPN = { GBP: 'gb', KCC: 'kc', NEP: 'ne', NOS: 'no', SFO: 'sf', TBB: 'tb', LVR: 'lv', JAC: 'jax', WAS: 'wsh', LA: 'lar' };
  const STAT = { QB: [['passing', ['CMP', 'ATT', 'YDS', 'TD', 'INT']], ['rushing', ['CAR', 'YDS', 'TD']]],
    RB: [['rushing', ['CAR', 'YDS', 'TD']], ['receiving', ['REC', 'YDS', 'TD']]],
    WR: [['receiving', ['REC', 'TGTS', 'YDS', 'TD']]], TE: [['receiving', ['REC', 'TGTS', 'YDS', 'TD']]] };
  const nflLogo = ab => ab ? `<img class="ro-nfl" src="https://a.espncdn.com/i/teamlogos/nfl/500/${String(ab).toLowerCase()}.png" alt="" loading="lazy">` : '';
  const EAPI = 'https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/';

  function espn(key, url) {
    if (cache[key]) return cache[key].data;
    cache[key] = { data: null };
    (/^data\//.test(url) ? FBPU.json(url).then(j => j == null ? Promise.reject() : j) : fetch(url).then(r => r.ok ? r.json() : Promise.reject())).then(j => { cache[key].data = j; redraw(); })
      .catch(() => { cache[key].data = { failed: true }; redraw(); });
    return null;
  }
  const when = iso => { const d = new Date(iso), h = (Date.now() - d) / 36e5;
    return h < 24 ? Math.max(1, Math.round(h)) + 'h ago' : h < 24 * 7 ? Math.round(h / 24) + 'd ago' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };

  // each NFL team's opponent in a week, from ESPN's scoreboard for that week: { ab, home } or { bye: true }
  const SB = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=';
  function nflWeek(w) {
    const j = espn('sb' + w, SB + w + '&dates=' + R.season);
    if (!j || j.failed) return null;
    const m = {};
    (j.events || []).forEach(ev => { const cs = ((ev.competitions || [])[0] || {}).competitors || [];
      cs.forEach(c => { const o = cs.find(x => x !== c); if (o) m[c.team.abbreviation.toLowerCase()] = { ab: o.team.abbreviation.toLowerCase(), home: c.homeAway === 'home' }; }); });
    return m;
  }
  const oppOf = (r, w) => { if (!r.nfl) return null; const m = nflWeek(w); if (!m) return null;
    return m[NFL_ESPN[r.nfl] || r.nfl.toLowerCase()] || (r.bye === w ? { bye: true } : null); };
  const oppCell = (r, w) => { const o = oppOf(r, w); if (!r.nfl) return '<td class="ro-wo">—</td>';
    if (!o) return '<td class="ro-wo"></td>'; if (o.bye) return '<td class="ro-wo ro-bye">BYE</td>';
    return `<td class="ro-wo"><span class="ro-wou"><span class="ro-vs">${o.home ? 'vs' : '@'}</span>${nflLogo(o.ab)}</span></td>`; };
  // Heat Check for one player: his Nuclear / Hot / Cold / Bust / Witness Protection weeks and Heat Score (data/analytics.json)
  const HEATK = [['N', 'Nuclear', 'nuke'], ['H', 'Hot', 'hot'], ['C', 'Cold', 'cold'], ['B', 'Bust', 'bust'], ['W', 'Witness Protection', 'wp']];
  // the label he earned in a week (Nuclear, Hot, Cold, Bust, Witness Protection), as a small chip
  function heatChip(r, w) {
    const A = espn('AN', 'data/analytics.json'); if (!A || A.failed) return '';
    const h = (A.heatPlayers || {})[r.id], i = (A.heatWeeks || []).indexOf(+w); if (!h || i < 0) return '';
    const c = h.w[i], k = HEATK.find(x => x[0] === c); if (!k) return '';
    return `<span class="hc-chip ${k[2]}" title="${k[1]}">${c === 'W' ? 'WP' : c}</span>`;
  }
  const heatOf = r => { const A = espn('AN', 'data/analytics.json'); return A && !A.failed ? (A.heatPlayers || {})[r.id] || null : null; };
  // the Heat Check score as a roster cell, coloured hot to cold
  const heatCell = r => { const A = espn('AN', 'data/analytics.json'); if (!A || A.failed) return '<td class="c ro-ht">…</td>';
    const h = heatOf(r); if (!h) return '<td class="c ro-ht"><span class="hc-v z" title="Heat Check: no Nuclear, Hot, Cold, Bust or Witness Protection weeks">0</span></td>';
    const k = h.s >= 6 ? 'h3' : h.s >= 3 ? 'h2' : h.s > 0 ? 'h1' : h.s === 0 ? 'z' : h.s > -3 ? 'c1' : h.s > -6 ? 'c2' : 'c3';
    return `<td class="c ro-ht"><span class="hc-v ${k}" title="Heat Check: ${h.s > 0 ? '+' : ''}${h.s} in ${h.g} games">${h.s > 0 ? '+' : ''}${h.s}</span></td>`; };
  function heatStrip(r) {
    const A = espn('AN', 'data/analytics.json');
    if (!A || A.failed) return '';
    const h = (A.heatPlayers || {})[r.id], wk = A.heatWeeks || [];
    if (!h) return `<p class="ro-bnote">Heat Check: no Nuclear, Hot, Cold, Bust or Witness Protection weeks${wk.length ? ` through week ${wk[wk.length - 1]}` : ''}.</p>`;
    const cnt = HEATK.map(([c, l, k], i) => h.c[i] ? `<span class="hc-n ${k}"><b>${h.c[i]}</b> ${l}</span>` : '').join('');
    const cells = wk.map((w, i) => { const c = h.w[i] || '-', k = (HEATK.find(x => x[0] === c) || [])[2];
      return `<span class="hc-w${k ? ' ' + k : c === '-' ? ' off' : ''}" title="Week ${w}: ${k ? HEATK.find(x => x[0] === c)[1] : c === '-' ? 'no game' : 'played'}"><small>${w}</small><i>${k ? c === 'W' ? 'WP' : c : ''}</i></span>`; }).join('');
    return `<div class="hc-p"><div class="hc-top"><b>Heat Check</b><span class="hc-s ${h.s > 0 ? 'up' : h.s < 0 ? 'dn' : ''}">${h.s > 0 ? '+' : ''}${h.s}</span><span class="hc-cnt">${cnt} <span class="hc-g">in ${h.g} games</span></span></div><div class="hc-wks">${cells}</div></div>`;
  }
  // current NFL injury designation (ESPN's injury report; the daily snapshot if ESPN can't be reached)
  const INJ = { 'Questionable': 'Q', 'Doubtful': 'D', 'Out': 'O', 'Injured Reserve': 'IR', 'Suspension': 'SUS', 'Day-To-Day': 'DTD', 'Physically Unable to Perform': 'PUP' };
  function injMap() {
    const j = espn('INJ', 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries');
    if (j && !j.failed) {
      if (!j._m) { j._m = {}; (j.injuries || []).forEach(t => (t.injuries || []).forEach(i => { const a = i.athlete || {}; let id = a.id;
        if (!id) (a.links || []).some(l => { const m = /\/id\/(\d+)/.exec(l.href || ''); if (m) id = m[1]; return !!m; });
        if (id) j._m[id] = { status: i.status, note: i.shortComment || '' }; })); }
      // ESPN's live report drops some long-term injuries; the daily snapshot (which adds them from team rosters) fills the gaps
      const k = espn('INJF', 'data/espn/injuries.json');
      if (k && !k.failed && !j._f) { j._f = true; Object.entries(k).forEach(([id, v]) => { if (id !== '_m' && v && v.status && !j._m[id]) j._m[id] = { status: v.status, note: v.short || '' }; }); }
      return j._m;
    }
    if (j && j.failed) { const k = espn('INJF', 'data/espn/injuries.json');
      if (k && !k.failed) { if (!k._m) k._m = Object.fromEntries(Object.entries(k).filter(([key]) => key !== '_m').map(([id, v]) => [id, { status: v.status, note: v.short || '' }])); return k._m; } }
    return {};
  }
  // All-FBP 1st or 2nd Team this season: a gold or silver photo
  // his honors, plus the season's Biggest OVR Riser / Faller chip (Awards; data/ovr.json movers)
  const honOf = r => { const O = espn('OV', 'data/ovr.json'), M = (O && O.movers) || {}, u = (M.up || [])[0], d = (M.down || [])[0];
    return (r.hon || []).concat(u && u.id === r.id ? [['▲ Riser', 'up', `Biggest OVR riser this season (${u.from} → ${u.to})`]] : [], d && d.id === r.id ? [['▼ Faller', 'down', `Biggest OVR faller this season (${d.from} → ${d.to})`]] : []); };
  const medalOf = r => (r.hon || []).some(h => h[0] === '1st Team') ? 'gold' : (r.hon || []).some(h => h[0] === '2nd Team') ? 'silver' : (r.hon || []).some(h => h[0] === 'Rookie Team') ? 'rook' : '';
  // MFL's injury report first (data/mfl/injuries.json, the league's own designations); ESPN's when that isn't there yet
  const MINJ = { 'Questionable': 'Q', 'Doubtful': 'D', 'Out': 'O', 'IR': 'IR', 'IR-R': 'IR', 'IR-PUP': 'PUP', 'IR-NFI': 'IR', 'Suspended': 'SUS', 'Holdout': 'HO' };
  const mflInj = () => { const j = espn('MINJ', 'data/mfl/injuries.json'); if (!j || j.failed) return null;
    if (!j._m) { j._m = {}; (((j.injuries || {}).injury) || []).forEach(x => { j._m[x.id] = x; }); } return j._m; };
  const injOnly = r => { const M = mflInj();
    if (M) { const x = M[r.id], t = x && MINJ[x.status]; if (!t) return '';
      const tip = `${x.status}${x.details ? ': ' + x.details : ''}${x.exp_return ? ' · expected back ' + x.exp_return : ''} (MFL)`;
      return `<span class="ro-inj" data-inj="${r.id}" role="link" tabindex="0" title="${X && X.esc ? X.esc(tip) : tip}">${t}</span>`; }
    if (!r.espn) return ''; const i = injMap()[r.espn], t = i && INJ[i.status]; if (!t) return '';
    return `<span class="ro-inj" data-inj="${r.id}" role="link" tabindex="0" title="${X && X.esc ? X.esc(i.status + (i.note ? ': ' + i.note : '')) : i.status}">${t}</span>`; };
  // his injury tag, then a TRADE chip when he's on the trade block (FBPU.tbChip)
  const injChip = r => injOnly(r) + FBPU.tbChip(r.id);
  // L3: his average over his last three games, skipping his bye week (fewer if he has played fewer)
  const l3 = r => { const w = Object.entries(r.wsc || {}).filter(([k]) => +k !== +r.bye).sort((a, b) => b[0] - a[0]).slice(0, 3);
    return w.length ? w.reduce((s, x) => s + x[1], 0) / w.length : null; };
  // Trend: which way he's heading. His last three games against his season average (60%), and MFL's projection for
  // this week against that average (40%; left out on his bye or with no projection), as a share of his average
  // (at least 6 points, so a few points off a tiny average isn't a big swing). The projection can soften the arrow
  // but never turn it around: a player whose last three games are below his average can't be "up" on projection
  // alone. Under 6 a game both on the season and lately is too little to read: no arrow. Needs three games.
  const LOW = 6;
  // out: on NFL injured reserve, suspended or PUP (ESPN), or no game logged in the last week played (not his bye; a player
  // who sat out has no line that week). An injured player's last good games aren't a trend, so he gets OUT instead of an
  // arrow. An FBP injured-reserve slot alone doesn't count: a player can be back on the field before he's moved off it.
  const outNow = r => {
    const M = mflInj(), m = M && M[r.id];
    if (m && /^(IR|IR-R|IR-PUP|IR-NFI|Suspended)$/.test(m.status)) return `${m.status === 'Suspended' ? 'suspended' : 'on NFL injured reserve'}${m.details ? ' (' + m.details.toLowerCase() + ')' : ''}`;
    const i = !M && r.espn && injMap()[r.espn];
    if (i && /^(Injured Reserve|Suspension|Physically Unable to Perform)$/.test(i.status)) return 'NFL ' + i.status.toLowerCase();
    const last = +R.through === +r.bye ? R.through - 1 : R.through, ws = Object.keys(r.wsc || {}).map(Number);
    if (ws.length && last && !ws.includes(last)) return `didn’t play in week ${last}` + (r.st === 'INJURED_RESERVE' ? ' (on FBP injured reserve)' : '');
    return '';
  };
  const trend = r => {
    const o = outNow(r); if (o) return { s: null, out: o };
    const w = Object.entries(r.wsc || {}).filter(([k]) => +k !== +r.bye); if (w.length < 3) return null;
    const avg = w.reduce((s, x) => s + x[1], 0) / w.length, l = l3(r);
    const pj = r.proj != null && +r.bye !== +R.projWeek ? +r.proj : null;
    if (Math.max(avg, l) < LOW) return { s: null, low: true, avg, l, pj };
    const a = l - avg, b = pj != null ? pj - avg : null;
    let v = b != null ? 0.6 * a + 0.4 * b : a;
    if (b != null && a * b < 0 && v * a < 0) v = 0;
    return { s: v / Math.max(avg, LOW), avg, l, pj };
  };
  const TREND = [[0.3, '⇈', 'up2', 'Surging'], [0.12, '↗', 'up', 'Trending up'], [-0.12, '→', 'eq', 'Holding steady'], [-0.3, '↘', 'dn', 'Trending down'], [-Infinity, '⇊', 'dn2', 'Sliding']];
  const trendCell = r => { const t = trend(r); if (!t) return '<td class="c ro-tr"><span class="ro-trd">—</span></td>';
    if (t.out) return `<td class="c ro-tr"><span class="ro-trd out" title="Out: ${X && X.esc ? X.esc(t.out) : t.out}" aria-label="Out">OUT</span></td>`;
    if (t.low) { const tip = `Too few points to read a trend: ${t.avg.toFixed(1)} a game this season, ${t.l.toFixed(1)} over his last 3`;
      return `<td class="c ro-tr"><span class="ro-trd lo" title="${tip}" aria-label="${tip}">·</span></td>`; }
    const [, ic, c, lab] = TREND.find(([min]) => t.s >= min);
    const tip = `${lab}: last 3 games ${t.l.toFixed(1)} a game against a ${t.avg.toFixed(1)} season average${t.pj != null ? `; projected ${t.pj.toFixed(1)} for week ${R.projWeek}` : ''}`;
    return `<td class="c ro-tr"><span class="ro-trd ${c}" title="${tip}" aria-label="${tip}">${ic}</span></td>`; };
  // sortable columns: key, label, value (text sorts A to Z first; missing values sink)
  const cols = () => [
    ['name', 'Player', r => r.name],
    ['ovr', 'OVR', r => { const o = ovrOf(r.id); return o ? o.o : null; }],
    ['tr', 'Trend', r => { const t = trend(r); return t ? t.s : null; }],
    ['pts', 'Pts', r => r.pts],
    ['ppw', 'Pts/wk', r => r.gp ? r.pts / r.gp : null],
    ['l3', 'L3', r => l3(r)],
    ['heat', 'Heat', r => { const h = heatOf(r); return h ? h.s : null; }],
    ['ecr', 'ECR', r => r.ecrPos == null ? null : -r.ecrPos],
    ['rk', 'Rank', r => r.rk == null ? null : -r.rk],
    ['bye', 'Bye', r => r.bye],
    ['proj', `Wk ${R.projWeek} proj`, r => r.proj],
    ['o0', `Wk ${R.projWeek}`, r => (oppOf(r, R.projWeek) || {}).ab || null],
    ['o1', `Wk ${R.projWeek + 1}`, r => (oppOf(r, R.projWeek + 1) || {}).ab || null],
    ['sal', String(R.season), r => r.sal],
    ['cy', 'Yr', r => r.fut ? r.fut.length : -1],
    ...[0, 1, 2, 3, 4].map(k => ['y' + k, String(YEARS(k)), r => r.fut && r.fut[k] != null ? r.fut[k] : null]),
  ];

  // the player's profile: scoring archetypes from the weekly data, plus role labels read from his ESPN game log
  function role(r) {
    if (!r.espn || !['QB', 'RB', 'WR', 'TE'].includes(r.pos)) return [];
    const j = espn('g' + r.espn, EAPI + r.espn + '/gamelog');
    if (!j || j.failed) return [];
    const stt = (j.seasonTypes || []).find(x => /Regular/.test(x.displayName || '')) || (j.seasonTypes || [])[0];
    const labels = j.labels || [], evs = []; ((stt && stt.categories) || []).forEach(c => (c.events || []).forEach(e => evs.push(e.stats)));
    const n = evs.length; if (n < 3) return [];
    const sum = (cat, lab) => { let off = 0; for (const c of (j.categories || [])) { if (c.name === cat) { const i = labels.slice(off, off + c.count).indexOf(lab); return i < 0 ? 0 : evs.reduce((s, st) => s + (parseFloat(st[off + i]) || 0), 0); } off += c.count; } return 0; };
    const out = [], g = x => x / n;
    if (r.pos === 'QB') {
      if (g(sum('passing', 'ATT')) >= 36) out.push(['Volume King', `${g(sum('passing', 'ATT')).toFixed(0)} pass attempts a game`]);
      if (g(sum('rushing', 'YDS')) >= 30) out.push(['Dual Threat', `${g(sum('rushing', 'YDS')).toFixed(0)} rushing yards a game`]);
    } else if (r.pos === 'RB') {
      const tch = g(sum('rushing', 'CAR') + sum('receiving', 'REC')), td = g(sum('rushing', 'TD') + sum('receiving', 'TD'));
      if (tch >= 18) out.push(['Volume King', `${tch.toFixed(1)} touches a game`]);
      else if (td >= .6 && tch < 13) out.push(['TD-Dependent', `${td.toFixed(1)} TDs a game on ${tch.toFixed(1)} touches`]);
      if (g(sum('receiving', 'REC')) >= 3.5) out.push(['Pass-Catching Back', `${g(sum('receiving', 'REC')).toFixed(1)} catches a game`]);
    } else {
      const tg = g(sum('receiving', 'TGTS')), td = g(sum('receiving', 'TD'));
      if (tg >= (r.pos === 'TE' ? 7 : 9)) out.push(['Volume King', `${tg.toFixed(1)} targets a game`]);
      else if (td >= .5 && tg < (r.pos === 'TE' ? 5 : 6)) out.push(['TD-Dependent', `${td.toFixed(1)} TDs a game on ${tg.toFixed(1)} targets`]);
    }
    return out;
  }
  // Archetypes: what kind of fantasy player he's been. Scoring archetypes come from his weekly points (scripts/rosters.py,
  // 4+ games; big week QB 25+, RB/WR 20+, TE 15+; dud QB under 10, RB/WR under 5, TE under 3; starter line QB 16,
  // RB/WR 10, TE 7); role archetypes from his ESPN game log (role() above). Each has an icon and a plain explainer.
  const ARCH = {
    'Mr. Reliable': ['🛡️', 'Starter-level scoring every week: never a dud week, and few big swings either way.'],
    'High Floor': ['🧱', 'Always gives you something: no dud weeks (QB under 10, RB/WR under 5, TE under 3), and three of every four weeks clear the starter line for his position.'],
    'Low Floor': ['🕳️', 'Averages like a starter, but a quarter of his weeks are duds.'],
    'Boom or Bust': ['🎢', 'At least two big weeks and at least two duds: the highs are high and the lows are low.'],
    'Ceiling Chaser': ['🚀', 'Finished top 3 at his position in at least two weeks.'],
    'One-Week Wonder': ['☄️', 'At least 40% of his season’s points came in a single week.'],
    'Bench Bomb': ['💣', 'At least two big weeks while sitting on an FBP bench.'],
    'Volume King': ['👑', 'Heavy usage: among the most passes (QB), touches (RB) or targets (WR, TE) a game at his position.'],
    'Dual Threat': ['⚔️', 'A quarterback who adds 30+ rushing yards a game.'],
    'TD-Dependent': ['🎯', 'Scores touchdowns at a high rate on modest volume, so his weeks lean on finding the end zone.'],
    'Pass-Catching Back': ['🧤', 'A running back who catches 3.5+ passes a game.'],
  };
  // role archetypes: worked out nightly (scripts/roles.py, r.role), or live from his game log when that hasn't run
  const archetypes = r => (r.prof || []).map(p => [...p, 's']).concat((r.role || role(r)).map(p => [...p, 'r']))
    .map(([l, why, k]) => ({ l, why, k, ic: (ARCH[l] || ['•'])[0], ex: (ARCH[l] || ['', ''])[1] }));
  // the roster row: his archetype icons after his age (tap one for its name and his numbers); only what's already in the
  // roster data, so the table never waits on ESPN
  const archIcons = r => { const L = (r.prof || []).concat(r.role || []); if (!L.length) return '';
    return ` · <span class="ro-arch">${L.map(([l, why]) => `<i title="${(ARCH[l] ? l + ': ' : '') + why}${ARCH[l] ? '. ' + ARCH[l][1] : ''}" aria-label="${l}">${(ARCH[l] || ['•'])[0]}</i>`).join('')}</span>`; };
  function profile(r, href) {
    const tags = archetypes(r);
    if (!tags.length && !href) return '';
    return `<div class="ro-prof">${tags.map(a => `<span class="ro-pt ${a.k}"><b><span class="ro-ai" aria-hidden="true">${a.ic}</span>${a.l}</b><small>${a.why}</small></span>`).join('')}${href ? `<a class="ro-pp" href="${href}">Player Page<span aria-hidden="true"> ›</span></a>` : ''}</div>`;
  }
  // one tab's content; the Player Page shows them all at once (full: more news)
  function part(r, t, ctx, tab, full) {
    const esc = ctx.esc;
    const wait = '<p class="ro-wait">Loading from ESPN…</p>', fail = '<p class="ro-wait">ESPN didn’t answer. Try again in a minute.</p>', noid = '<p class="ro-wait">No ESPN id for this player yet.</p>';
    const fpts = w => r.wks[String(w)];
    const wv = w => { const v = (r.wsc || {})[String(w)]; return v == null ? null : v; };   // his points that week, wherever he was
    let body = '';
    if (r.pos === 'DEF' && (tab === 'news' || tab === 'log')) body = '<p class="ro-wait">Team defenses don’t have player news or a game log. See Schedule.</p>';
    else if (tab === 'news') {
      const j = r.espn && espn('n' + r.espn, `https://site.api.espn.com/apis/fantasy/v2/games/ffl/news/players?playerId=${r.espn}&limit=12`);
      body = !r.espn ? noid : !j ? wait : j.failed ? fail : !(j.feed || []).length ? '<p class="ro-wait">No recent news.</p>'
        : (() => { // RotoWire blurbs first; ESPN articles show just their summary, never the article body
            const strip = x => String(x || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
            const rw = j.feed.filter(n => n.type === 'Rotowire'), list = (rw.length ? rw : j.feed).slice(0, full ? 5 : 1);
            const item = n => { const rot = n.type === 'Rotowire', txt = strip(rot ? n.story : n.description);
              return `<div class="ro-nw"><b>${esc(strip(n.headline))}</b>${txt && txt !== strip(n.headline) ? `<p>${esc(txt)}</p>` : ''}<small>${rot ? 'RotoWire' : 'ESPN'} · ${when(n.published)}</small></div>`; };
            // the Player Page: the latest report up top, older ones folded underneath
            return item(list[0]) + (list.length > 1 ? `<details class="pp-more"><summary>More recent news (${list.length - 1})</summary>${list.slice(1).map(item).join('')}</details>` : ''); })();
    } else if (tab === 'log') {
      const j = r.espn && espn('g' + r.espn, EAPI + r.espn + '/gamelog');
      if (!r.espn) body = noid; else if (!j) body = wait; else if (j.failed) body = fail;
      else {
        const stt = (j.seasonTypes || []).find(x => /Regular/.test(x.displayName || '')) || (j.seasonTypes || [])[0];
        const labels = j.labels || [], byEv = {};
        ((stt && stt.categories) || []).forEach(c => (c.events || []).forEach(e => { (byEv[e.eventId] = byEv[e.eventId] || []).push(...e.stats); }));
        const pick = (stats, cat, lab) => { let off = 0;
          for (const c of (j.categories || [])) { if (c.name === cat) { const i = labels.slice(off, off + c.count).indexOf(lab); return i < 0 ? '' : stats[off + i]; } off += c.count; }
          return ''; };
        const C = (STAT[r.pos] || []).flatMap(([cat, labs]) => labs.map(l => [cat, l]));
        const evs = Object.entries(j.events || {}).filter(([id]) => byEv[id]).sort((a, b) => (a[1].week || 0) - (b[1].week || 0));
        body = !evs.length ? '<p class="ro-wait">No games yet this season.</p>' : `<div class="tbl-wrap"><table class="ro-bt"><thead><tr><th class="l">Wk</th><th class="l">Opp</th><th class="l">Result</th><th>FBP pts</th>${C.map(([c, l]) =>
          `<th>${c === 'rushing' && r.pos !== 'RB' ? 'Ru ' : c === 'receiving' && r.pos === 'RB' ? 'Re ' : ''}${l}</th>`).join('')}</tr></thead><tbody>
          ${evs.map(([id, e]) => { const fp = fpts(e.week);
            return `<tr><td class="l">${e.week || ''}</td><td class="l ro-op">${e.atVs || ''} ${nflLogo((e.opponent || {}).abbreviation)}${esc((e.opponent || {}).abbreviation || '')}</td><td class="l">${esc(e.gameResult || '')} ${esc(e.score || '')}</td><td><b>${fp ? fp[0].toFixed(1) : wv(e.week) != null ? wv(e.week).toFixed(1) : '—'}</b>${heatChip(r, e.week)}${fp ? `<small>${fp[1] ? 'started' : 'bench'}${fp[2] !== t.abbr ? ' · ' + esc(fp[2]) : ''}</small>` : wv(e.week) != null ? `<small>${r.st === 'TAXI_SQUAD' ? 'taxi' : 'off lineup'}</small>` : ''}</td>${C.map(([c, l]) => `<td>${esc(String(pick(byEv[id], c, l) || ''))}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
          <p class="ro-bnote">FBP points are league scoring. Started or bench shows his FBP lineup that week.</p>`;
      }
    } else if (tab === 'sched') {
      const code = NFL_ESPN[r.nfl] || (r.nfl || '').toLowerCase(), j = code && espn('s' + code, `https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${code}/schedule`);
      if (!code) body = '<p class="ro-wait">He isn’t on an NFL team right now.</p>'; else if (!j) body = wait; else if (j.failed) body = fail;
      else {
        const evs = j.events || [], wks = evs.map(e => e.week && e.week.number), out = [];
        for (let w = 1; w <= 18; w++) { const e = evs[wks.indexOf(w)];
          if (!e) { out.push(`<tr class="bye"><td class="l">${w}</td><td class="l" colspan="3">Bye</td></tr>`); continue; }
          const c = e.competitions[0], me = c.competitors.find(x => x.team.abbreviation.toLowerCase() === code) || c.competitors[0], op = c.competitors.find(x => x !== me) || {};
          const done = c.status && c.status.type && c.status.type.completed, fp = fpts(w);
          const sc = done ? `${me.winner ? 'W' : op.winner ? 'L' : 'T'} ${(me.score || {}).displayValue}-${(op.score || {}).displayValue}`
            : new Date(e.date).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          out.push(`<tr class="${done ? 'pst' : ''}"><td class="l">${w}</td><td class="l ro-op">${me.homeAway === 'home' ? 'vs' : '@'} ${nflLogo(op.team && op.team.abbreviation)}${esc(op.team ? op.team.abbreviation : '')}</td><td class="l">${sc}</td><td>${done && fp ? fp[0].toFixed(1) : done && wv(w) != null ? wv(w).toFixed(1) : ''}${done ? heatChip(r, w) : ''}</td></tr>`); }
        body = `<div class="tbl-wrap"><table class="ro-bt"><thead><tr><th class="l">Wk</th><th class="l">Opp</th><th class="l">Result or kickoff</th><th>FBP pts</th></tr></thead><tbody>${out.join('')}</tbody></table></div>`;
      }
    } else if (tab === 'an') {
      const W = r.fa ? Object.entries(r.wsc || {}).map(([w, v]) => ({ w: +w, pts: v, s: 0, team: '' })) : Object.entries(r.wks).map(([w, v]) => ({ w: +w, pts: v[0], s: v[1], team: v[2] }));
      const mine = W.filter(x => x.team === t.abbr), S = mine.filter(x => x.s), sp = S.reduce((s, x) => s + x.pts, 0);
      const best = W.slice().sort((a, b) => b.pts - a.pts)[0];
      const bar = { QB: 20, RB: 15, WR: 15, TE: 10, DEF: 10 }[r.pos] || 15;
      const benched = mine.filter(x => !x.s).reduce((s, x) => s + x.pts, 0);
      const tile = (l, v, sub) => `<div><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
      body = `<div class="ro-g">
        ${tile('Season', r.pts.toFixed(1), `${r.rk ? r.pos + r.rk + ' at his position' : '—'} · ${r.gp ? (r.pts / r.gp).toFixed(1) : '0.0'} a game`)}
        ${r.fa ? tile('FBP lineups', `${Object.keys(r.wks || {}).length} start${Object.keys(r.wks || {}).length === 1 ? '' : 's'}`, 'weeks he started for an FBP team this season') : `${tile('Started for ' + esc(t.abbr), `${S.length} of ${mine.length}`, `${sp.toFixed(1)} pts started · ${t.pf ? (100 * sp / t.pf).toFixed(1) : 0}% of the team’s points`)}
        ${tile('Left on the bench', benched.toFixed(1), `points scored while not in ${esc(t.abbr)}’s lineup`)}`}
        ${tile('Best week', best ? best.pts.toFixed(1) : '—', best ? `week ${best.w}` : 'no games yet')}
        ${tile(`${bar}+ point weeks`, `${W.filter(x => x.pts >= bar).length} of ${W.length}`, `under ${Math.round(bar / 3)}: ${W.filter(x => x.pts < bar / 3).length}`)}
        ${tile('Rest of season', r.ecrPos ? r.pos + r.ecrPos : '—', `${r.ecr ? 'FantasyPros #' + r.ecr + ' overall · ' : ''}week ${R.projWeek} projection ${fx(r.proj, 1)}`)}
      </div>`;
    } else if (tab === 'sal' && r.fa) {
      body = '<p class="ro-wait">He’s an FBP free agent: no contract. Whoever adds him sets his salary.</p>';
    } else if (tab === 'sal') {
      const m = /(\d+)\/(\d+)/.exec(r.cy || ''), n = m ? +m[1] : 0, N = m ? (r.st === 'TAXI_SQUAD' && +m[2] === 5 && n === 1 ? 6 : +m[2]) : 0;
      const yrs = [[R.season, r.sal, n ? `Year ${n} of ${N}` : 'No contract year']].concat((r.fut || []).map((v, k) => [YEARS(k), v, `Year ${n + k + 1} · +$${STEP[N] ? STEP[N][n + k - 1] : ''}`]));
      const owed = yrs.reduce((s, y) => s + y[1], 0);
      body = `<div class="ro-yrs">${yrs.map(y => `<div><small>${y[0]}</small><b>$${y[1]}</b><span>${y[2]}</span></div>`).join('')}${N ? `<div class="fy"><small>${YEARS((r.fut || []).length)}</small><b>FA</b><span>back to the auction</span></div>` : ''}</div>
        <p class="ro-bnote">Acquired: <b>${esc(r.acq || '—')}</b>${r.newDeal ? ' (a new 3-year veteran deal)' : ''}. ${N === 6 ? 'Taxi rookie: a full first season on taxi earns the 6th year with salary frozen in year 2. ' : ''}${N ? `Owed ${$(owed)} through ${R.season + (r.fut || []).length}, escalators included.` : ''}</p>`;
    }
    if (tab === 'card') {
      // the trading card from Beta > Player Cards (assets/beta.js), with his archetypes: icons on the front, explained on the back
      body = window.FBPBeta && FBPBeta.cardFor ? `<div class="ro-pcard">${FBPBeta.cardFor(r.id, Object.assign({}, ctx, { rerender: redraw }), archetypes(r))}</div>` : '<p class="ro-wait">The player card didn’t load.</p>';
    }
    if (tab === 'jour') {
      // the timeline (assets/journey.js): vertical on phones, a lane on wider screens
      body = window.FBPJourney ? FBPJourney.html([r.id], { teams: ctx.teams, nameOf: ctx.nameOf, esc, rerender: redraw })
        : '<p class="ro-wait">The journey didn’t load.</p>';
    }
    return body;
  }
  function box(r, t, ctx) {
    const tab = tabOf[r.id] || 'news';
    const head = `<div class="ro-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-ro-tab="${r.id}|${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>`;
    // up top: his Heat Check (the archetypes live on his Player Card and Player Page)
    return `<div class="ro-box"><div class="ro-top">${heatStrip(r)}<a class="ro-pp" href="${t.fid ? `#now/team/${t.fid}/${r.id}` : `#now/player/${r.id}`}">Player Page<span aria-hidden="true"> ›</span></a></div>${head}<div class="ro-bb">${part(r, t, ctx, tab)}</div></div>`;
  }

  // the Player Page (#now/rosters/<franchise>/<player>): everything the site has on one player
  const CAREER = { QB: [['passing', ['GP', 'CMP', 'ATT', 'YDS', 'TD', 'INT', 'RTG']], ['rushing', ['CAR', 'YDS', 'TD']]],
    RB: [['rushing', ['GP', 'CAR', 'YDS', 'AVG', 'TD']], ['receiving', ['REC', 'YDS', 'TD']]],
    WR: [['receiving', ['GP', 'REC', 'TGTS', 'YDS', 'AVG', 'TD']], ['rushing', ['CAR', 'YDS']]],
    TE: [['receiving', ['GP', 'REC', 'TGTS', 'YDS', 'AVG', 'TD']]] };
  function careerStats(r, esc) {
    const j = espn('c' + r.espn, EAPI + r.espn + '/stats');
    if (!j) return '<p class="ro-wait">Loading from ESPN…</p>';
    if (j.failed) return '<p class="ro-wait">ESPN didn’t answer. Try again in a minute.</p>';
    const cats = Object.fromEntries((j.categories || []).map(c => [c.name, c]));
    const want = (CAREER[r.pos] || []).filter(([c]) => cats[c] && (cats[c].statistics || []).length);
    if (!want.length) return '<p class="ro-wait">No NFL stats on record.</p>';
    const key = x => x.season.year + '|' + (x.teamSlug || x.teamId), seasons = [];
    want.forEach(([c]) => cats[c].statistics.forEach(x => { if (!seasons.some(s => s.k === key(x))) seasons.push({ k: key(x), y: x.season.year, slug: x.teamSlug }); }));
    seasons.sort((a, b) => b.y - a.y);
    const val = (c, lab, x) => { const i = cats[c].labels.indexOf(lab); return i < 0 || !x ? '' : x.stats[i]; };
    const cols = want.flatMap(([c, labs], wi) => labs.filter(l => cats[c].labels.includes(l) && !(wi && l === 'GP')).map(l => [c, l]));
    const hdr = cols.map(([c, l], i) => `<th${i && cols[i - 1][0] !== c ? ' class="gap"' : ''}>${c === 'rushing' && r.pos !== 'RB' && l !== 'GP' ? 'Ru ' : c === 'receiving' && r.pos === 'RB' ? 'Re ' : ''}${l}</th>`).join('');
    const ab = slug => ((j.teams || {})[slug] || {}).abbreviation || '';
    const rows = seasons.map(S => `<tr><td class="l">${S.y}</td><td class="l ro-op">${nflLogo(NFL_ESPN[ab(S.slug)] || ab(S.slug))}${esc(ab(S.slug))}</td>${cols.map(([c, l], i) => {
      const x = cats[c].statistics.find(z => key(z) === S.k); return `<td${i && cols[i - 1][0] !== c ? ' class="gap"' : ''}>${esc(String(val(c, l, x) || ''))}</td>`; }).join('')}</tr>`).join('');
    const tot = `<tr class="pp-tot"><td class="l" colspan="2">Career</td>${cols.map(([c, l], i) => { const k = cats[c].labels.indexOf(l); return `<td${i && cols[i - 1][0] !== c ? ' class="gap"' : ''}>${esc(String((cats[c].totals || [])[k] || ''))}</td>`; }).join('')}</tr>`;
    return `<div class="tbl-wrap"><table class="ro-bt"><thead><tr><th class="l">Year</th><th class="l">Team</th>${hdr}</tr></thead><tbody>${rows}${tot}</tbody></table></div>`;
  }
  function fitBoxes() { document.querySelectorAll('.ro-box').forEach(bx => { const w = bx.closest('.tbl-wrap');
    if (w) bx.style.maxWidth = Math.max(240, w.clientWidth - 14) + 'px'; }); }
  window.addEventListener('resize', () => requestAnimationFrame(fitBoxes));
  // his FBP points each week. Starts are in the colors of the FBP team he started for that week (a traded player shows
  // both teams), bench weeks are light, taxi or free-agent weeks gray. The chart stretches with the page.
  function weekBars(r, t) {
    const n = Math.max(R.through || 0, ...Object.keys(r.wsc || {}).map(Number));
    if (!n) return '';
    const byAbbr = {}; Object.entries((X && X.teams) || {}).forEach(([f, o]) => { if (o && o.abbr) byAbbr[o.abbr] = f; });
    const W = Array.from({ length: n }, (_, i) => { const w = i + 1, v = (r.wsc || {})[String(w)], k = r.wks[String(w)];
      return { w, v, cls: v == null ? 'none' : k ? (k[1] ? 'st' : 'bn') : 'fa', who: k ? k[2] : '', f: k ? byAbbr[k[2]] || '' : '' }; });
    const col = f => { const o = ((X && X.teams) || {})[f] || {}; return { fill: o.primary || '#4d6a85', line: o.secondary || o.primary || '#4d6a85' }; };
    const top = Math.max(10, Math.ceil(Math.max(...W.map(d => d.v || 0)) / 10) * 10), w = 640, h = 190, pl = 32, pb = 24, pt = 8;
    const cw = (w - pl - 6) / n, bw = Math.min(34, cw * .6), y = v => pt + (h - pt - pb) * (1 - v / top), x = i => pl + cw * i + cw / 2;
    const grid = [0, top / 2, top].map(v => `<line x1="${pl}" x2="${w - 6}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${pl - 5}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`).join('');
    const bar = (d, i) => { const c = d.cls === 'st' ? col(d.f) : null;
      return `<rect x="${x(i) - bw / 2}" y="${y(d.v)}" width="${bw}" height="${Math.max(1, y(0) - y(d.v))}" rx="3" class="pb ${d.cls}"${c ? ` style="fill:${c.fill};stroke:${c.line}"` : ''}/>`; };
    const bars = W.map((d, i) => `<g><title>Week ${d.w}: ${d.w === r.bye && d.v == null ? 'bye' : d.v == null ? 'no game' : d.v.toFixed(1) + (d.cls === 'st' ? ' · started for ' + d.who : d.cls === 'bn' ? ' · bench for ' + d.who : ' · not on an FBP lineup')}</title>${d.w === r.bye && d.v == null ? `<text x="${x(i)}" y="${y(0) - 6}" class="ax" text-anchor="middle">bye</text>` : d.v != null ? bar(d, i) : `<text x="${x(i)}" y="${y(0) - 4}" class="ax" text-anchor="middle">–</text>`}<text x="${x(i)}" y="${h - 7}" class="ax" text-anchor="middle">${d.w}</text></g>`).join('');
    const avg = r.gp ? r.pts / r.gp : 0;
    // one key entry per FBP team he started for, in the order he played for them
    const sf = []; W.forEach(d => { if (d.cls === 'st' && !sf.includes(d.f)) sf.push(d.f); });
    const keySt = sf.map(f => { const c = col(f), o = ((X && X.teams) || {})[f] || {};
      return `<span><i class="pk" style="background:${c.fill};box-shadow:inset 0 0 0 1.5px ${c.line}"></i>Started${sf.length > 1 || f !== t.fid ? ' for ' + (o.abbr || f) : ''}</span>`; }).join('');
    return `<svg class="ro-wk pp-wk" viewBox="0 0 ${w} ${h}" role="img" aria-label="FBP points by week">${grid}${avg ? `<line x1="${pl}" x2="${w - 6}" y1="${y(avg)}" y2="${y(avg)}" class="pp-avg"/>` : ''}${bars}</svg>
      <div class="ro-key">${keySt}${W.some(d => d.cls === 'bn') ? '<span><i class="pk bn"></i>Bench</span>' : ''}${W.some(d => d.cls === 'fa') ? '<span><i class="pk fa"></i>Taxi or free agent</span>' : ''}<span><i class="pk av"></i>His average, ${avg.toFixed(1)}</span></div>`;
  }
  // his NFL team's depth chart at his position (ESPN's live depth chart; names from data/espn/athletes.json).
  // Everyone at the position in ESPN's order, him highlighted, with the FBP team that rosters each one.
  const DCK = { QB: 'qb', RB: 'rb', WR: 'wr', TE: 'te' };
  function depthChart(r, ctx) {
    const k = DCK[r.pos]; if (!k || !r.nfl || !r.espn) return '';
    const T = espn('ETM', 'data/espn/teams.json'); if (!T) return '<p class="ro-wait">Loading…</p>';
    const code = (NFL_ESPN[r.nfl] || r.nfl || '').toUpperCase(), tid = !T.failed && T[code] && T[code].id;
    if (!tid) return '';
    const D = espn('DC' + tid, `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${R.season}/teams/${tid}/depthcharts`);
    const A = espn('ATH', 'data/espn/athletes.json');
    if (!D || !A) return '<p class="ro-wait">Loading the depth chart from ESPN…</p>';
    if (D.failed) return '<p class="ro-wait">ESPN’s depth chart didn’t load. Try again in a minute.</p>';
    // the offensive chart that lists his position; ESPN ranks every player at the position across its slots
    const ch = (D.items || []).find(c => c.positions && c.positions[k]);
    if (!ch) return '<p class="ro-wait">ESPN has no depth chart for his position right now.</p>';
    const L = [], seen = new Set();
    (ch.positions[k].athletes || []).slice().sort((a, b) => (a.rank || 99) - (b.rank || 99)).forEach(x => {
      const m = /athletes\/(\d+)/.exec((x.athlete && x.athlete.$ref) || ''); if (m && !seen.has(m[1])) { seen.add(m[1]); L.push(m[1]); } });
    const at = L.indexOf(String(r.espn));
    // who rosters each of them in FBP
    const own = {}; Object.entries(R.teams || {}).forEach(([f, t]) => (t.rows || []).forEach(x => { if (x.espn) own[x.espn] = [f, x.id]; }));
    const esc = ctx.esc, tmName = (T[code] || {}).short || r.nfl;
    const head = at >= 0 ? `<p class="pp-dch"><b>${r.pos}${at + 1}</b> on the ${esc(tmName)} depth chart${at === 0 ? '' : ` · ${at} ahead of him`}</p>`
      : `<p class="pp-dch">Not on the ${esc(tmName)} ${r.pos} depth chart right now.</p>`;
    const rows = L.slice(0, Math.max(5, at + 1)).map((id, i) => { const a = A.failed ? {} : A[id] || {}, o = own[id], me = id === String(r.espn);
      const tl = o && ctx.teams[o[0]] ? `<img class="pp-dcl" src="${ctx.teams[o[0]].logo || ''}" alt="${esc(ctx.teams[o[0]].abbr || '')}" title="${esc(ctx.teams[o[0]].abbr || '')}">` : '<span class="pp-dcfa">FA</span>';
      const nm = esc(a.name || 'Unknown'), link = o && !me ? `<a href="#now/team/${o[0]}/${o[1]}">${nm}</a>` : nm;
      return `<li class="${me ? 'me' : ''}"><span class="pp-dcn">${r.pos}${i + 1}</span><span class="pp-dcp" style="background-image:url(${FBPU.headshot(id)})"></span><span class="pp-dcm">${link}${a.injury ? ` <small>${esc(a.injury)}</small>` : ''}</span>${tl}</li>`; }).join('');
    return `${head}<ol class="pp-dc">${rows}</ol><p class="ro-why">ESPN’s current depth chart. The logo shows who has each player in FBP.</p>`;
  }
  // where he sits among FBP-rostered peers: salary and points on side-by-side scales from 0 to the league's top
  let peerPos = '', peerPg = false;
  function peers(r, ctx) {
    if (!R || !R.teams || r.pos === 'DEF') return '';
    const esc = ctx.esc, pos = peerPos || r.pos, all = [];
    Object.entries(R.teams).forEach(([f, t]) => (t.rows || []).forEach(x => { if (x.pos !== 'DEF' && (pos === 'ALL' || x.pos === pos)) all.push(Object.assign({ f }, x)); }));
    if (!all.some(x => x.id === r.id) && !r.fa) all.push(Object.assign({ f: '' }, r));
    const ptsOf = x => peerPg ? (x.gp >= 3 ? x.pts / x.gp : null) : x.gp ? x.pts : 0;
    const me = all.find(x => x.id === r.id) || Object.assign({ f: '' }, r);
    const scale = (key, val, fmt, label) => {
      const L = all.map(x => [x, val(x)]).filter(z => z[1] != null), v = val(me);
      const top = L.reduce((a, z) => z[1] > a[1] ? z : a, [null, 0]), max = top[1] || 1;
      const rank = v == null ? null : L.filter(z => z[1] > v).length + 1;
      const h = 230, pt = 30, pb = 22, y = q => pt + (h - pt - pb) * (1 - q / max), cx = 46;
      const ticks = L.map(([x, q]) => `<line x1="${cx - 9}" x2="${cx + 9}" y1="${y(q)}" y2="${y(q)}" class="pe-t"><title>${esc(x.name)}: ${fmt(q)}</title></line>`).join('');
      const c = ((ctx.teams[me.f] || {}).primary) || 'var(--accent)';
      const mk = v == null ? '' : `<line x1="${cx - 16}" x2="${cx + 16}" y1="${y(v)}" y2="${y(v)}" class="pe-me" style="stroke:${c}"/><text x="${cx + 22}" y="${y(v) + 4}" class="pe-v">${fmt(v)}</text>`;
      return `<div class="pe-col"><h3>${label}</h3><svg viewBox="0 0 150 ${h}" class="pe-svg" role="img" aria-label="${label}">
        <line x1="${cx}" x2="${cx}" y1="${y(max)}" y2="${y(0)}" class="pe-ax"/>
        <text x="${cx}" y="${pt - 16}" class="pe-l" text-anchor="middle">${fmt(max)}</text><text x="${cx}" y="${h - 6}" class="pe-l" text-anchor="middle">${fmt(0)}</text>
        ${ticks}${mk}</svg>
        <p class="pe-rk">${rank ? `<b>${FBPU.ord(rank)}</b> of ${L.length}` : '—'}</p>
        <p class="pe-top">Top: ${esc(top[0] ? top[0].name : '—')}</p></div>`; };
    const posBtns = ['QB', 'RB', 'WR', 'TE', 'ALL'].map(p => `<button type="button" data-pe-pos="${p}"${pos === p ? ' aria-pressed="true"' : ''}>${p === 'ALL' ? 'All' : p}</button>`).join('');
    const modeBtns = [[false, 'Season total'], [true, 'Per game']].map(([pg, l]) => `<button type="button" data-pe-pg="${pg ? 1 : 0}"${peerPg === pg ? ' aria-pressed="true"' : ''}>${l}</button>`).join('');
    const who = pos === 'ALL' ? 'rostered player' : `rostered ${pos}`;
    return `<div class="pe-ctl"><div class="seg">${posBtns}</div><div class="seg">${modeBtns}</div></div>
      <div class="pe-wrap">${me.fa || me.sal == null ? '' : scale('sal', x => x.sal == null ? null : +x.sal, q => '$' + Math.round(q), 'Salary')}${scale('pts', ptsOf, q => q.toFixed(peerPg ? 1 : 0), peerPg ? 'Points a game' : `${R.season} points`)}</div>
      <p class="ro-why">Every ${who} on an FBP team, from 0 up to the league’s top. ${esc(r.name)} is the long ${(ctx.teams[me.f] || {}).abbr ? (ctx.teams[me.f].abbr + '-colored') : ''} mark; each short mark is another player (hover for who).${peerPg ? ' Per game counts players with 3+ games.' : ''}</p>`;
  }
  function fbpCareer(r, ctx) {
    const esc = ctx.esc, j = espn('PR', 'data/player-records.json');
    if (!j) return '<p class="ro-wait">Loading…</p>';
    if (j.failed) return '<p class="ro-wait">Career records didn’t load.</p>';
    const a = (j.players || []).find(p => p[0] === r.id);
    if (!a) return '<p class="ro-wait">He hasn’t started an FBP game yet.</p>';
    const P = {}; j.fields.forEach((k, i) => P[k] = a[i]);
    const T = P.teams.map(b => { const o = {}; j.team_fields.forEach((k, i) => o[k] = b[i]); return o; });
    const n = P.w + P.l + P.t, rec = (w, l, tt) => `${w}-${l}${tt ? '-' + tt : ''}`, pn = P.pw + P.pl + P.pt;
    const yrs = a2 => a2.length === 1 ? String(a2[0]) : `${a2[0]}–${String(a2[a2.length - 1]).slice(2)}`;
    return `<div class="ro-g">
        <div><small>Starts</small><b>${n}</b><span>${j.first}–${j.last}</span></div>
        <div><small>Record as a starter</small><b>${rec(P.w, P.l, P.t)}</b><span>${n ? ((P.w + P.t / 2) / n).toFixed(3).replace(/^0/, '') : '—'} win pct</span></div>
        <div><small>Points as a starter</small><b>${P.pts.toFixed(1)}</b><span>${n ? (P.pts / n).toFixed(1) : '—'} a start</span></div>
        <div><small>Playoffs</small><b>${pn ? rec(P.pw, P.pl, P.pt) : '—'}</b><span>${pn ? P.popts.toFixed(1) + ' playoff points' : 'no playoff starts'}</span></div>
        ${(j.titles || {})[r.id] ? `<div><small>FBP titles</small><b>${j.titles[r.id].length}</b><span>${j.titles[r.id].map(([y, f]) => `${y} ${esc((ctx.teams[f] || {}).abbr || f)}`).join(' · ')}</span></div>` : ''}
      </div>
      <div class="tbl-wrap"><table class="ro-bt pp-ct"><thead><tr><th class="l">FBP team</th><th class="l">Seasons</th><th>Starts</th><th>Record</th><th>Playoffs</th></tr></thead><tbody>
        ${T.sort((x, z) => (z.w + z.l + z.t) - (x.w + x.l + x.t)).map(o => { const tt = ctx.teams[o.franchise] || {};
          return `<tr><td class="l ro-op">${tt.logo ? `<img class="pp-fl" src="${tt.logo}" alt="">` : ''}${esc(tt.abbr || o.franchise)}</td><td class="l">${yrs(o.years)}</td><td>${o.w + o.l + o.t}</td><td>${rec(o.w, o.l, o.t)}</td><td>${o.pw + o.pl + o.pt ? rec(o.pw, o.pl, o.pt) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
      <p class="ro-bnote">Records count the weeks he was in the starting lineup, from ${j.first}.</p>`;
  }
  function honors(r, ctx) {
    const esc = ctx.esc, af = espn('AF', 'data/awards/all-fbp.json'), hf = espn('HOF', 'data/reference/hall-of-fame.json');
    if (!af || !hf || !espn('PR', 'data/player-records.json')) return '<p class="ro-wait">Loading…</p>';
    const items = [];
    honOf(r).forEach(h => items.push([R.season, `<span class="ro-chip ${h[1]}">${esc(h[0])}</span>`, esc(h[2]) + ' (so far this season)']));
    Object.entries((af && af.franchises) || {}).forEach(([f, list]) => (list || []).filter(p => p.id === r.id).forEach(p => (p.years || []).forEach(yy => {
      const tt = ctx.teams[f] || {}, team = esc(tt.abbr || f);
      items.push(yy.tier === 3 ? [+yy.year, '<span class="ro-chip rook">Rookie Team</span>', `All-FBP Rookie Team with ${team} · ${(+yy.pts).toFixed(1)} pts${yy.pick ? ' · ' + (yy.pick === 'Undrafted' ? 'undrafted' : 'drafted ' + yy.pick) : ''}`]
        : [+yy.year, `<span class="ro-chip ${yy.tier === 1 ? 'gold' : 'silver'}">${yy.tier === 1 ? '1st Team' : '2nd Team'}</span>`, `All-FBP ${yy.tier === 1 ? 'first' : 'second'} team with ${team} · ${(+yy.pts).toFixed(1)} pts in ${yy.starts} starts`]);
      if (yy.mvp) items.push([+yy.year, '<span class="ro-chip gold">MVP</span>', `FBP Most Valuable Player with ${team}`]);
      if (yy.crown) items.push([+yy.year, '<span class="ro-chip crown">Triple Crown</span>', `MVP, All-FBP and FBP champion with ${team}, all in one season`]);
      })));
    // titles: everyone on the champion's roster at the end of the season (data/player-records.json, titles)
    const pr = espn('PR', 'data/player-records.json');
    ((pr && pr.titles && pr.titles[r.id]) || []).forEach(([y, f]) => { const tt = ctx.teams[f] || {};
      items.push([+y, '<span class="ro-chip good">Champ</span>', `FBP champion with ${esc(tt.abbr || f)}`]); });
    const hof = ((hf && hf.inductees) || []).filter(x => x.player_id === r.id);
    const list = items.sort((a, b) => b[0] - a[0]).map(([y, chip, what]) => `<li><span class="ro-jd">${y}</span>${chip}<span>${what}</span></li>`).join('');
    return (hof.length ? hof.map(x => `<div class="pp-hof"><b>Hall of Fame · class of ${esc(String(x.class))}</b>${x.stat ? `<small>${esc(x.stat)}</small>` : ''}${x.blurb ? `<p>${esc(x.blurb)}</p>` : ''}</div>`).join('') : '')
      + (list ? `<ol class="pp-hon">${list}</ol>` : hof.length ? '' : '<p class="ro-wait">No FBP awards yet. All-FBP teams go back to 2021, Rookie Teams to 2019.</p>');
  }
  // the FBP OVR (data/ovr.json, scripts/ovr.py): his rating now and after each week of the season
  const ovrTier = o => o >= 90 ? 'holo' : o >= 80 ? 'gold' : o >= 70 ? 'silver' : 'bronze';
  const ovrCell = r => { const o = ovrOf(r.id); return `<td class="c">${o && o.o != null ? `<span class="rk-ovr ${ovrTier(o.o)}" title="FBP OVR">${o.o}</span>` : '—'}</td>`; };
  function ovrOf(id) { const O = espn('OV', 'data/ovr.json'); return O && O.players ? O.players[id] || null : null; }
  function ovrChart(r) {
    const O = espn('OV', 'data/ovr.json');
    if (!O) return '<p class="ro-wait">Loading…</p>';
    const v = (O.players || {})[r.id], W = O.weeks || [];
    if (!v || !v.h || !v.h.some(x => x != null)) return '';
    const pts = W.map((w, i) => [w, v.h[i]]).filter(p => p[1] != null);
    const vals = pts.map(p => p[1]), lo = Math.max(40, Math.min(...vals) - 3), hi = Math.min(100, Math.max(...vals) + 2);
    const w = 520, h = 150, pl = 30, pr = 14, pt = 14, pb = 24;
    const x = wk => pl + (w - pl - pr) * (W.length > 1 ? (W.indexOf(wk)) / (W.length - 1) : 0.5), y = o => pt + (h - pt - pb) * (1 - (o - lo) / Math.max(1, hi - lo));
    const grid = [lo, Math.round((lo + hi) / 2), hi].map(g => `<line x1="${pl}" x2="${w - pr}" y1="${y(g)}" y2="${y(g)}" class="vl-g"/><text x="${pl - 6}" y="${y(g) + 3}" class="vl-ax" text-anchor="end">${Math.round(g)}</text>`).join('');
    const line = `<polyline points="${pts.map(([wk, o]) => `${x(wk)},${y(o)}`).join(' ')}" fill="none" stroke="var(--fg)" stroke-width="2" stroke-linejoin="round"/>`;
    const dots = pts.map(([wk, o], i) => { const ch = i ? o - pts[i - 1][1] : 0;
      return `<circle cx="${x(wk)}" cy="${y(o)}" r="5" class="pp-od ${ovrTier(o)}"><title>After week ${wk}: ${o}${ch ? ` (${ch > 0 ? '+' : ''}${ch})` : ''}</title></circle>`; }).join('');
    const labs = W.map(wk => `<text x="${x(wk)}" y="${h - 6}" class="vl-ax" text-anchor="middle">${wk}</text>`).join('');
    const first = pts[0][1], now = v.o, d = now - first;
    return `<div class="pp-ovr"><div class="pp-ovrn"><span class="rk-ovr ${ovrTier(now)}">${now}</span><small>${d ? `${d > 0 ? '▲ +' : '▼ '}${d} since week ${pts[0][0]}` : `steady since week ${pts[0][0]}`}</small></div>
      <svg class="pp-ovrg" viewBox="0 0 ${w} ${h}" role="img" aria-label="OVR by week">${grid}${line}${dots}${labs}</svg></div>
      <p class="tf-sub">OVR after each week: Madden’s ratings weighted for fantasy, the dynasty consensus and his FBP production so far. Hover a dot for the change.</p>`;
  }
  // where FBP's rookie draft took him (data/journeys.json), whoever has him now: "2025 · 1.10 by MAIL"
  function fbpDraft(r) {
    const J = espn('JR', 'data/journeys.json'), p = J && J.players && J.players[r.id];
    const d = p && (p.st || []).find(x => x[2] === 'D'); if (!d) return '';
    const m = /(\d+\.\d+)(?: in the (\d{4}))?/.exec(d[3] || ''), yr = (m && m[2]) || new Date(d[1] * 1000).getFullYear();
    return `${yr} · ${m ? m[1] : 'rookie draft'} by ${(X.teams[d[0]] || {}).abbr || d[0]}`;
  }
  function playerPage(r, t, ctx) {
    const esc = ctx.esc, tm = ctx.teams[t.fid] || {}, def = r.pos === 'DEF';
    const code = NFL_ESPN[r.nfl] || (r.nfl || '').toLowerCase();
    const a = r.espn && !def ? espn('a' + r.espn, EAPI + r.espn) : null, at = (a && a.athlete) || {};
    const photo = def && code ? `<span class="pp-ph pp-def" style="background-image:url(https://a.espncdn.com/i/teamlogos/nfl/500/${code}.png)"></span>`
      : `<span class="pp-ph${!medalOf(r) && r.espn && FBPU.tc(t.fid) ? ' tcr' : ''}${!medalOf(r) && r.espn ? FBPU.ovc(r.id) : ''}"${medalOf(r) ? ` data-med="${medalOf(r)}"` : ''}${r.espn ? ` style="background-image:url(${FBPU.headshot(r.espn)}),var(--med,var(--ovg,var(--ov0)));${medalOf(r) ? '' : FBPU.tc(t.fid)}"` : ''}></span>`;
    // FBP IR slot chip, unless his NFL injury chip already says IR
    const nflIR = r.espn && (injMap()[r.espn] || {}).status === 'Injured Reserve';
    const chip = r.st === 'TAXI_SQUAD' ? '<span class="ro-chip t">TAXI</span>' : r.st === 'INJURED_RESERVE' && !nflIR ? '<span class="ro-chip i" title="In an FBP IR slot">IR</span>' : '';
    const aw = honOf(r).map(h => `<span class="ro-chip ${h[1]}" title="${esc(h[2])}">${esc(h[0])}</span>`).join('');
    const bio = [['Age', r.age || at.age], ['Size', [at.displayHeight, at.displayWeight].filter(Boolean).join(', ')], ['College', (at.college || {}).name, (at.college || {}).id ? `<img class="dh-sch" src="https://a.espncdn.com/i/teamlogos/ncaa/500/${encodeURIComponent(at.college.id)}.png" alt="" loading="lazy" onerror="this.remove()">` : ''],
      ['Drafted', at.displayDraft], ['FBP draft', fbpDraft(r)], ['Experience', at.displayExperience], ['From', at.displayBirthPlace]].filter(x => x[1]);
    const n = r.gp || 0;
    const tile = (l, v, sub) => `<div class="ro-tile"><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
    const sec = (title, body, cls) => body ? `<section class="card ro-card pp-sec${cls ? ' ' + cls : ''}"><h2>${title}</h2>${body}</section>` : '';
    // sections that fold away (remembered across players)
    const fsec = (k, title, body) => body ? `<section class="card ro-card pp-sec ro-fold${ppShut[k] ? ' shut' : ''}"><button type="button" class="ro-tog" data-pp-fold="${k}" aria-expanded="${!ppShut[k]}"><span class="ro-car" aria-hidden="true"></span><h2>${title}</h2></button><div class="ro-fb">${body}</div></section>` : '';
    return `<div class="pp">
      <div class="pp-backs">${ppBack(t)}</div>
      <div class="pp-hero" style="--tc:${tm.primary || 'var(--line)'}">${photo}
        ${(() => { const o = ovrOf(r.id); return o && o.o != null ? `<span class="pp-ovrb rk-ovr ${ovrTier(o.o)}" title="FBP OVR">${o.o}<small>OVR</small></span>` : ''; })()}
        <div class="pp-id"><h2>${esc(r.name)}${injChip(r)}${chip}${aw}</h2>
          <p>${r.pos}${r.nfl ? ` · ${nflLogo(code)}${esc(r.nfl)}` : ' · NFL free agent'}${at.jersey ? ' · #' + esc(at.jersey) : ''}</p>
          <p class="pp-fbp">${tm.logo ? `<img src="${tm.logo}" alt="${esc(t.name || '')}" title="${esc(t.name || '')}">` : ''}${t.fid ? (tm.logo ? '' : esc(t.name)) : 'FBP free agent'}${r.st === 'TAXI_SQUAD' ? `${t.fid && tm.logo ? '' : ' · '}taxi squad` : r.st === 'INJURED_RESERVE' ? `${t.fid && tm.logo ? '' : ' · '}injured reserve` : ''}</p></div></div>
      ${bio.length ? `<dl class="pp-bio">${bio.map(([k, v, pre]) => `<div><dt>${k}</dt><dd>${pre || ''}${esc(String(v))}</dd></div>`).join('')}</dl>` : ''}
      ${profile(r)}
      <div class="ro-tiles pp-tiles">
        ${tile(`${R.season} points`, r.gp ? r.pts.toFixed(1) : '—', r.rk ? `${r.pos}${r.rk} at his position` : 'no games yet')}
        ${tile('Per game', n ? (r.pts / n).toFixed(1) : '—', `${n} game${n === 1 ? '' : 's'}`)}
        ${tile('Rest of season', r.ecrPos ? r.pos + r.ecrPos : '—', r.ecr ? `FantasyPros #${r.ecr} overall` : 'FantasyPros consensus')}
        ${tile(`Week ${R.projWeek}`, fx(r.proj, 1), `MFL projection${r.bye ? ' · bye week ' + r.bye : ''}`)}
        ${r.fa ? tile('Salary', '—', 'FBP free agent') : tile('Salary', $(r.sal), `${r.cy ? 'contract year ' + r.cy : 'no contract year'}${r.fut && r.fut.length ? ' · ' + $(r.fut[0]) + ' next year' : ''}`)}
      </div>
      ${group('Right now', [
        ['news', 'Latest news', def ? '' : part(r, t, ctx, 'news', true)],
        ['sched', 'Schedule', part(r, t, ctx, 'sched')],
        ['dc', 'Depth chart', def ? '' : depthChart(r, ctx)],
        ['heat', 'Heat Check', heatStrip(r) || '<p class="ro-wait">Loading…</p>', 'pp-heat'],
      ])}
      ${group('This season', [
        ['wk', `${R.season} FBP points by week`, weekBars(r, t)],
        ['log', `${R.season} game log`, def ? '' : part(r, t, ctx, 'log')],
        ['ovr', `${R.season} OVR by week`, def ? '' : ovrChart(r)],
        ['an', 'Season analytics', part(r, t, ctx, 'an')],
      ])}
      ${group('Value', [
        ['sal', 'Contract', part(r, t, ctx, 'sal')],
        ['peer', 'Salary and points among his peers', def ? '' : peers(r, ctx)],
      ])}
      ${group('History', [
        ['honors', 'Awards and honors', honors(r, ctx)],
        ['career', 'FBP career', fbpCareer(r, ctx)],
        ['jour', 'FBP journey', part(r, t, ctx, 'jour')],
        ['nfl', 'NFL career stats', def || !r.espn || !CAREER[r.pos] ? '' : careerStats(r, esc)],
      ])}
      <p class="rf-foot">Through week ${R.through}. NFL stats, bio, news and schedules come from ESPN; points are FBP scoring.</p>
    </div>`;
  }

  // points by week, against the league average, low and high
  // this season's schedule and results (data/league-now.json games, upcoming and homeWeeks), folded by default
  function schedule(fid, ctx, tm) {
    const N = ctx.now, esc = ctx.esc;
    if (!N || !N.games) return '';
    const home = new Set((N.homeWeeks || {})[fid] || []), rows = [], rc = (w, l, t) => `${w}-${l}${t ? '-' + t : ''}`;
    let w = 0, l = 0, t = 0;
    N.games.forEach(([wk, a, sa, b, sb]) => {
      if (a !== fid && b !== fid) return;
      const me = a === fid ? sa : sb, them = a === fid ? sb : sa, r = me > them ? 'W' : me < them ? 'L' : 'T';
      if (r === 'W') w++; else if (r === 'L') l++; else t++;
      rows.push({ wk, opp: a === fid ? b : a, r, me, them, rec: rc(w, l, t) });
    });
    (N.upcoming || []).forEach(([wk, a, b]) => { if ((a === fid || b === fid) && !rows.some(x => x.wk === wk)) rows.push({ wk, opp: a === fid ? b : a }); });
    if (!rows.length) return '';
    rows.sort((x, y) => x.wk - y.wk);
    const left = rows.filter(x => !x.r).length;
    const tr = x => { const o = tm(x.opp); return `<tr class="ro-sr${x.r ? ' ' + x.r.toLowerCase() : ' up'}"><td>${x.wk}</td><td class="l"><span class="ro-ha">${home.has(x.wk) ? 'vs' : '@'}</span><a href="#now/team/${x.opp}">${o.logo ? `<img src="${o.logo}" alt="" loading="lazy">` : ''}${esc(((ctx.teams || {})[x.opp] || {}).name || o.abbr || x.opp)}</a></td>
      ${x.r ? `<td class="c"><b class="ro-wl">${x.r}</b></td><td class="ro-sc">${x.me.toFixed(1)}<i>–</i>${x.them.toFixed(1)}</td><td>${x.rec}</td>` : '<td></td><td class="ro-sc ro-mu">—</td><td></td>'}</tr>`; };
    return `<section class="card ro-card ro-fold${schedShut ? ' shut' : ''}"><button type="button" class="ro-tog" data-ro-fold="sched" aria-expanded="${!schedShut}"><span class="ro-car" aria-hidden="true"></span><h2>Schedule <small>${rc(w, l, t)}${left ? ` · ${left} to play` : ''}</small></h2></button>
      <div class="ro-fb"><div class="tbl-wrap"><table class="ro-sch"><thead><tr><th>Wk</th><th class="l">Opponent</th><th class="c" colspan="2">Result</th><th>Rec</th></tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>
      <p class="ro-why">Regular season. Home and away as MFL lists them.</p></div></section>`;
  }
  function weekly(t, esc, tm) {
    const W = t.weeks || [], n = W.length;
    if (!n) return '';
    const top = Math.ceil(Math.max(...W.map(x => x.hi)) / 20) * 20, w = 600, h = 220, padL = 40, padB = 26, padT = 10;
    const cw = (w - padL - 8) / n, bw = Math.min(34, cw * .5), y = v => padT + (h - padT - padB) * (1 - v / top), x = i => padL + cw * i + cw / 2;
    const grid = [0, top / 2, top].map(v => `<line x1="${padL}" x2="${w - 8}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${padL - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`).join('');
    const marks = W.map((d, i) => `<g><title>Week ${d.w}: ${d.pts.toFixed(1)} (${d.res || ''}${d.opp ? ' vs ' + (tm(d.opp).abbr || '') : ''}) · league avg ${d.avg.toFixed(1)}, low ${d.lo.toFixed(1)}, high ${d.hi.toFixed(1)}</title>
        <line x1="${x(i)}" x2="${x(i)}" y1="${y(d.hi)}" y2="${y(d.lo)}" class="rng"/>
        <rect x="${x(i) - bw / 2}" y="${y(d.pts)}" width="${bw}" height="${Math.max(0, y(0) - y(d.pts))}" rx="3" class="bar ${d.res === 'W' ? 'w' : 'l'}"/>
        <text x="${x(i)}" y="${h - 8}" class="ax" text-anchor="middle">${d.w}</text></g>`).join('');
    const avg = `<polyline class="avg" points="${W.map((d, i) => `${x(i)},${y(d.avg)}`).join(' ')}"/>` + W.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.avg)}" r="3.5" class="avgd"/>`).join('');
    const pa = d => d.pts - d.avg, mx = Math.max(...W.map(d => Math.abs(pa(d))), 5);
    const losses = W.filter(d => d.res === 'L'), wins = W.filter(d => d.res === 'W');
    const tough = losses.slice().sort((a, b) => pa(b) - pa(a))[0], lucky = wins.slice().sort((a, b) => pa(a) - pa(b))[0];
    const up = W.filter(d => pa(d) >= 0), dn = W.filter(d => pa(d) < 0), rec = L => `${L.filter(d => d.res === 'W').length}-${L.filter(d => d.res === 'L').length}`;
    const vs = d => `${d.pts.toFixed(1)} vs ${esc(tm(d.opp).abbr || '')} ${d.oppPts != null ? d.oppPts.toFixed(1) : ''}`;
    return `<section class="card ro-card ro-fold${wkShut ? ' shut' : ''}"><button type="button" class="ro-tog" data-ro-wk aria-expanded="${!wkShut}"><span class="ro-car" aria-hidden="true"></span><h2>Points by week</h2></button><div class="ro-fb"><p class="ro-why">Bars are ${esc(t.name)}’s score each week, dark for a win and light for a loss. The dots are the league average; the thin line behind each bar runs from that week’s lowest score to its highest.</p>
      <svg class="ro-wk" viewBox="0 0 ${w} ${h}" role="img" aria-label="Points by week">${grid}${marks}${avg}</svg>
      <div class="ro-key"><span><i class="kw"></i>Win</span><span><i class="kl"></i>Loss</span><span><i class="kd"></i>League average</span><span><i class="kr"></i>League low to high</span></div>
      <h3>Against the league average</h3><p class="ro-why">Points above or below the average team each week. A big week in a low-scoring week counts for more than the raw score shows.</p>
      <div class="tbl-wrap"><table class="ro-pa"><thead><tr><th class="l">Week</th>${W.map(d => `<th>${d.w}</th>`).join('')}<th>Season</th></tr></thead><tbody>
        <tr><td class="l">Points</td>${W.map(d => `<td>${d.pts.toFixed(1)}</td>`).join('')}<td><b>${t.pf.toFixed(1)}</b></td></tr>
        <tr><td class="l">League avg</td>${W.map(d => `<td class="ro-mu">${d.avg.toFixed(1)}</td>`).join('')}<td class="ro-mu">${(W.reduce((s, d) => s + d.avg, 0) / n).toFixed(1)}</td></tr>
        <tr><td class="l">vs avg</td>${W.map(d => { const v = pa(d); return `<td class="ro-hs ${v >= 0 ? 'up' : 'dn'}" style="--a:${Math.min(1, Math.abs(v) / mx).toFixed(2)}">${sg(v)}</td>`; }).join('')}<td><b>${sg(t.paa)}</b></td></tr>
        <tr><td class="l">Result</td>${W.map(d => `<td class="ro-res">${d.res || '—'}${d.opp ? `<small>${esc(tm(d.opp).abbr || '')}</small>` : ''}</td>`).join('')}<td>${t.rec[0]}-${t.rec[1]}${t.rec[2] ? '-' + t.rec[2] : ''}</td></tr>
      </tbody></table></div>
      <div class="ro-ins">${tough ? `<div><small>Toughest loss</small><b>Week ${tough.w}: ${sg(pa(tough))}</b><span>${vs(tough)}</span></div>` : ''}
        ${lucky ? `<div><small>Luckiest win</small><b>Week ${lucky.w}: ${sg(pa(lucky))}</b><span>${vs(lucky)}</span></div>` : ''}
        <div><small>Above-average weeks</small><b>${up.length} of ${n}</b><span>record ${rec(up)} in those weeks, ${rec(dn)} in the rest</span></div></div>
    </div></section>`;
  }

  // the team's frame: logo, name, owner and where they stand now
  const OUTC = { 'Contending': 'tf-con', 'In the mix': 'tf-mix', 'Building': 'tf-bld' };
  const tfOf = f => { const D = espn('TF', 'data/trading-floor.json'); return D && !D.failed ? (D.teams || {})[f] || null : null; };
  const standOf = (ctx, f) => ((ctx.now && ctx.now.standings) || []).find(x => x.id === f) || null;
  function teamHead(t, f, ctx) {
    const esc = ctx.esc, tm = ctx.teams[f] || {}, st = standOf(ctx, f), tf = tfOf(f), n = (t.weeks || []).length;
    const all = (ctx.now && ctx.now.standings) || [], pfRk = st ? all.filter(x => x.pf > st.pf).length + 1 : 0;
    const stat = (v, l) => `<div class="ro-hs1"><b>${v}</b><small>${l}</small></div>`;
    const ch = window.FBP && FBP.champ && FBP.champ(), isCh = ch && ch.f === f;   // last season's champion: a banner and the chip
    return `${isCh ? `<div class="ro-banner" role="note">🏆 <b>${ch.year} FBP Champions</b><span>Defending the title in ${ch.year + 1}</span></div>` : ''}<div class="ro-th${isCh ? ' champ' : ''}" style="--tc:${tm.primary || 'var(--line)'}"><div class="ro-thl">${tm.logo ? `<img class="ro-tl" src="${tm.logo}" alt="">` : ''}
      <div class="ro-thm"><h2>${esc(t.name)}${window.FBP && FBP.champChip ? FBP.champChip(f) : ''}</h2><p>${esc(t.owner)}${tf && tf.outlook ? ` <span class="tf-out ${OUTC[tf.outlook]}" title="${tf.playoff}% playoff odds">${tf.outlook}</span>` : ''}</p>${tm.city ? `<p class="ro-loc">📍 ${esc(tm.city)}, ${esc(tm.st)}</p>` : ''}</div>
      <div class="ro-hstats">${stat(`${t.rec[0]}-${t.rec[1]}${t.rec[2] ? '-' + t.rec[2] : ''}`, st ? `${ord(st.divisionRank)} ${esc(st.divisionName)}` : 'record')}
        ${st ? stat(st.seed ? '#' + st.seed : '—', st.seed ? 'playoff seed' : 'out of a seed') : ''}
        ${stat(t.pf.toFixed(1), pfRk ? `points · ${ord(pfRk)}` : 'points')}
        ${stat(sg(n ? t.paa / n : 0), `vs avg a week · ${ord(t.paaRank)}`)}
        ${tf && tf.playoff != null ? stat(Math.round(tf.playoff) + '%', 'playoff odds') : ''}</div></div>${homeMap(tm, esc)}</div>`;
  }
  // home town map (data/teams.json city and coordinates): an OpenStreetMap view with a pin, beside the header on wide screens and under it on phones; tap opens the full map
  function homeMap(tm, esc) {
    if (tm.lat == null || tm.lon == null) return '';
    const dx = 0.11, dy = 0.08, bb = [tm.lon - dx, tm.lat - dy, tm.lon + dx, tm.lat + dy].map(v => v.toFixed(4)).join('%2C');
    const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bb}&layer=mapnik&marker=${tm.lat}%2C${tm.lon}`;
    const href = `https://www.openstreetmap.org/?mlat=${tm.lat}&mlon=${tm.lon}#map=11/${tm.lat}/${tm.lon}`;
    return `<a class="ro-map" href="${href}" target="_blank" rel="noopener" aria-label="${esc(tm.city)}, ${esc(tm.st)} on a map"><iframe src="${src}" title="Map of ${esc(tm.city)}, ${esc(tm.st)}" loading="lazy" tabindex="-1" aria-hidden="true"></iframe><span class="ro-mapc">📍 ${esc(tm.city)}, ${esc(tm.st)} · Home</span></a>`;
  }
  // Face of the Franchise: his photo, team, icons and every FBP honor he's won here
  const HONK = { '1st Team': 'gold', '2nd Team': 'silver', 'Rookie Team': 'rook', 'MVP': 'gold', 'RoY': 'good', 'ToY': 'good' };
  function faceCard(t, ctx) {
    const F = t.face, esc = ctx.esc; if (!F) return '';
    const r = t.rows.find(x => String(x.id) === String(F.id)) || {};
    const hons = Object.entries(F.honors || {}).map(([k, v]) => `<span class="ro-chip ${HONK[k] || 'good'}">${v > 1 ? v + '× ' : ''}${esc(k)}</span>`).join('');
    const now = honOf(r).filter(h => !/^(1st|2nd) Team$/.test(h[0])).map(h => `<span class="ro-chip ${h[1]}" title="${esc(h[2])}">${esc(h[0])}</span>`).join('');
    const rings = F.titles ? `<span class="ro-ring" title="${F.titles} FBP championship${F.titles > 1 ? 's' : ''} with this team">🏆${F.titles > 1 ? '×' + F.titles : ''}</span>` : '';
    const img = F.espn ? `${medalOf(r) ? '' : `class="tcr${FBPU.ovc(r.id)}" `}style="background-image:url(${FBPU.headshot(F.espn)}),var(--ovg,var(--ov0));${medalOf(r) ? '' : FBPU.tc(t.fid)}"` : '';
    const rec = F.w != null ? `${F.w}-${F.l}${F.t ? '-' + F.t : ''} in his starts` : '';
    return `<section class="card ro-card ro-face2"><a class="ro-f2ph" href="#now/team/${t.fid}/${F.id}" aria-label="${esc(F.name)} Player Page"><span ${img}${medalOf(r) ? ` data-med="${medalOf(r)}"` : ''}></span></a>
      <div class="ro-f2m"><small>Face of the Franchise</small>
        <h3><a href="#now/team/${t.fid}/${F.id}">${esc(F.name)}</a>${r.id ? injChip(r) : ''}${rings}</h3>
        <p>${esc(F.pos)}${r.nfl ? ` · ${nflLogo(NFL_ESPN[r.nfl] || r.nfl)}` : ''}${r.age ? ' · age ' + r.age : ''}${r.id ? archIcons(r) : ''}</p>
        <p class="ro-f2l">${F.seasons} season${F.seasons === 1 ? '' : 's'}${F.first ? ' since ' + F.first : ''} · ${F.starts} starts${rec ? ' · ' + rec : ''}${F.pps != null ? ` · <b title="FBP career, every team, regular season and playoffs">${F.pps.toFixed(1)} a start</b> career` : ''}${r.gp ? ` · ${(r.pts / r.gp).toFixed(1)} a game this year` : ''}</p>
        ${hons || now ? `<div class="ro-f2c">${hons}${now}</div>` : ''}</div></section>`;
  }
  // 2027 auction budget: the default plus auction cash moved in trades and any adjustments (data/budgets.json)
  function budLine(f) {
    const B = espn('BUD', 'data/budgets.json'); if (!B || B.failed) return '';
    const base = B.default || 200, adj = [];
    (B.adjustments || []).filter(x => x.team === f).forEach(x => adj.push({ amt: Number(x.amount || 0), note: x.note || '' }));
    (B.trades || []).forEach(tr => { if (tr.cash && f in tr.cash) adj.push({ amt: Number(tr.cash[f]), note: (tr.terms || []).join('; ') }); });
    const na = (B.adjustments || []).filter(x => x.team === f).length, nt = adj.length - na;
    const net = adj.reduce((s, x) => s + x.amt, 0), m = n => (n < 0 ? '−$' : '+$') + Math.abs(n);
    const tip = adj.map(x => `${m(x.amt)}: ${x.note}`).join('\n\n');
    return `<li${tip ? ` title="${X.esc(tip)}"` : ''}><b>${B.season || 2027} auction budget</b> $${base + net}${adj.length ? ` <small>(${m(net)} ${nt ? `from ${nt} trade${nt > 1 ? 's' : ''}` : ''}${nt && na ? ' and ' : ''}${na ? 'adjustments' : ''})</small>` : ` <small>(the standard $${base})</small>`}</li>`;
  }
  // State of the Team: where the trade deadline finds them (data/trading-floor.json)
  function outlook(f) {
    const D = espn('TF', 'data/trading-floor.json'), t = D && !D.failed ? (D.teams || {})[f] : null; if (!t || !t.outlook) return '';
    const esc = X.esc, list = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0];
    const why = { 'Contending': 'a real shot at the title: buy for this year', 'In the mix': 'on the playoff line: a move or two could swing it', 'Building': 'long playoff odds: next year’s cap room and picks count for more' }[t.outlook] || '';
    const rd = n => ['', '1st', '2nd', '3rd', '4th', '5th'][n] || n + 'th';
    const picks = {}; (t.picks || []).forEach(p => (picks[p.y] = picks[p.y] || []).push(rd(p.r) + (p.from !== f ? '*' : '')));
    const pk = Object.entries(picks).map(([y, a]) => `${y}: ${a.join(', ')}`).join(' · ');
    const dl = D.deadline ? new Date(D.deadline).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
    // after the deadline the buy/sell read is moot: just the roster, 2027 and pick lines
    const past = D.deadline && Date.parse(D.deadline) <= Date.now();
    return `<div class="ro-outl">${past ? '' : `<p><span class="tf-out ${OUTC[t.outlook]}">${esc(t.outlook)}</span> <b>${Math.round(t.playoff)}% playoff odds</b>: ${why}.${dl ? ` Trade deadline ${dl}.` : ''}</p>`}
      <ul>${t.deep && t.deep.length ? `<li><b>Deep</b> at ${list(t.deep)}${t.thin && t.thin.length ? `; <b>thin</b> at ${list(t.thin)}` : ''}</li>` : t.thin && t.thin.length ? `<li><b>Thin</b> at ${list(t.thin)}</li>` : ''}
        ${t.cap27 != null ? `<li><b>2027:</b> keeping its ${t.keepN} players rated 75+ would cost $${Math.round(t.keepCost)} against a $${t.cap27} budget (${t.room27 >= 0 ? '$' + Math.round(t.room27) + ' to spare' : '$' + Math.round(-t.room27) + ' over'})</li>` : ''}
        ${pk ? `<li><b>Picks</b> ${pk}${(t.picks || []).some(p => p.from !== f) ? ' <small>(* acquired)</small>' : ''}</li>` : ''}
        ${budLine(f)}</ul>
      <a class="ro-tfl" href="#now/transactions/${f}/trades">Trades ›</a></div>`;
  }

  // Transactions: this season's waiver claims, free-agent pickups, drops and trades (data/trading-floor.json, from MFL)
  let mvShut = false, mvAll = false;
  try { mvShut = localStorage.getItem('fbp-ro-mv') === 'shut'; } catch (e) {}
  function moves(f, ctx) {
    const D = espn('TF', 'data/trading-floor.json'); if (!D || D.failed || !D.moves) return '';
    const L = D.moves[f] || [], esc = ctx.esc, tm = g => ctx.teams[g] || {};
    const day = ts => new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
    const who = (p, cls) => `<a class="ro-mvp ${cls}" href="#now/team/${f}/${p.id}">${esc(p.t)}<small>${esc(p.pos || '')}</small></a>`;
    const it = x => x.k === 'p' ? `<span class="ro-mvp">${esc(x.t)}<small>${esc(x.pos || '')}</small></span>` : `<span class="ro-mvp ro-mvx">${esc(x.t)}</span>`;
    const row = m => {
      const kind = m.k === 'T' ? `<span class="ro-mvk t">Trade</span>` : m.k === 'W' ? `<span class="ro-mvk w">Waiver${m.bid ? ' $' + Math.round(m.bid) : ''}</span>` : m.add && m.add.length ? `<span class="ro-mvk f">Free agent</span>` : `<span class="ro-mvk d">Drop</span>`;
      const body = m.k === 'T'
        ? `<span class="ro-mvw">with ${tm(m.with).logo ? `<img src="${tm(m.with).logo}" alt="">` : ''}<b>${esc(tm(m.with).abbr || m.with)}</b></span><span class="ro-mvl"><i>Got</i>${m.got.map(it).join('') || '—'}</span><span class="ro-mvl"><i>Gave</i>${m.gave.map(it).join('') || '—'}</span>`
        : `${(m.add || []).map(p => `<span class="ro-mvl"><i class="add">+</i>${who(p, '')}</span>`).join('')}${(m.drop || []).map(p => `<span class="ro-mvl"><i class="drop">−</i><span class="ro-mvp">${esc(p.t)}<small>${esc(p.pos || '')}</small></span></span>`).join('')}`;
      return `<li><span class="ro-mvd">${day(m.ts)}</span>${kind}<span class="ro-mvb">${body}</span></li>`; };
    const shown = mvAll ? L : L.slice(0, 8);
    const n = { W: L.filter(m => m.k === 'W').length, F: L.filter(m => m.k === 'F').length, T: L.filter(m => m.k === 'T').length };
    return `<section class="card ro-card ro-fold${mvShut ? ' shut' : ''}"><button type="button" class="ro-tog" data-ro-mv aria-expanded="${!mvShut}"><span class="ro-car" aria-hidden="true"></span><h2>Transactions</h2><small class="ro-mvn">${n.W} waiver · ${n.F} free agent · ${n.T} trade${n.T === 1 ? '' : 's'}</small></button>
      <div class="ro-fb">${L.length ? `<ul class="ro-mv">${shown.map(row).join('')}</ul>${L.length > 8 ? `<button type="button" class="ro-howb" data-ro-mvall>${mvAll ? 'Show fewer' : `Show all ${L.length}`}</button>` : ''}` : '<p class="ro-why">No moves yet this season.</p>'}
      <p class="ro-why">This season’s moves from MFL: waiver claims (with the winning bid), free-agent pickups and drops, and trades. Taxi and IR moves aren’t listed.</p></div></section>`;
  }

  // came here from Rosters? then My Team and its Player Pages get a way back to the exact Rosters view (and its scroll)
  let lastH = location.hash, fromR = null, raY = 0, raBack = false;
  function track() {
    const h = location.hash; if (h === lastH) return;
    const old = lastH; lastH = h;
    const isR = x => /^#now\/rosters(\/(full|grid|contracts|value))?$/.test(x), isT = x => x.startsWith('#now/team');
    if (isT(h)) { if (isR(old)) { fromR = old; raY = window.__raY || 0; } else if (!isT(old)) fromR = null; }
    if (isR(h)) { raBack = isT(old) && !!fromR; if (!raBack) fromR = null; }
  }
  const backR = () => fromR ? `<a class="pp-back ro-backr" href="${fromR}"><span aria-hidden="true">←</span> Rosters</a>` : '';
  window.addEventListener('scroll', () => { if (/^#now\/rosters/.test(location.hash)) window.__raY = window.scrollY; }, { passive: true });

  // the Player Page's back arrow goes to the page you came from, and that page comes back where you were scrolled
  const isPP = h => /^#now\/(team\/\d{4}|player)\/[^/]+$/.test(h);
  let curH = location.hash, ppFrom = null, lastY = 0; const ys = {};
  window.addEventListener('scroll', () => { lastY = window.scrollY; }, { passive: true });
  window.addEventListener('hashchange', () => {   // runs before site.js redraws the page
    const old = curH, h = location.hash; curH = h; ys[old] = lastY;
    if (isPP(h)) { if (!isPP(old)) ppFrom = old; return; }
    pPid = '';
    if (isPP(old) && h === ppFrom && ys[h]) { const y = ys[h]; [0, 250, 700, 1500].forEach(t => setTimeout(() => { if (Math.abs(window.scrollY - y) > 40 && document.documentElement.scrollHeight > y + 100) window.scrollTo(0, y); }, t)); }
  });
  const LBL = { '': 'Standings', rosters: 'Rosters', rankings: 'Player Rankings', stats: 'Stats', matchups: 'Matchups', power: 'Power Rankings', playoffs: 'Playoff Picture', analytics: 'Analytics', trade: 'Trading Floor', news: 'Player News', transactions: 'Transactions', hospital: 'FBP General', docket: 'The Docket' };
  const TOPL = { scores: 'Matchup', game: 'Game Day', trade: 'Trading Floor', awards: 'Awards', draft: 'Rookie Draft', reference: 'Reference', offseason: 'Off-Season', press: 'Press Box', beta: 'Beta' };
  function ppBack(t) {
    const b = (h, l) => `<a class="pp-back" href="${h}"><span aria-hidden="true">←</span> ${X.esc(l)}</a>`;
    let from = '';
    if (ppFrom) { const p = ppFrom.slice(1).split('/');
      if (p[0] === 'now' && p[1] === 'team') { const f = p[2] || X.myTeam; if (f !== t.fid) from = b(ppFrom, R.teams[f] ? R.teams[f].name : 'My Team'); else return b(ppFrom, t.name); }
      else from = b(ppFrom, p[0] === 'now' || !p[0] ? LBL[p[1] || ''] || 'Back' : TOPL[p[0]] || 'Back'); }
    return from + (t.fid ? b(`#now/team/${t.fid}`, t.name) : '');
  }
  // any player, rostered or not: his roster row, or for an FBP free agent one built from the Stats and Rankings data
  const FA = {}, FAT = { fid: '', name: 'Free agent', abbr: '', rows: [], pf: 0 };
  function findRow(pid) {
    for (const f of Object.keys(R.teams)) { const t = R.teams[f], r = t.rows.find(x => x.id === pid);
      if (r) { t.fid = f; t.abbr = (X.teams[f] || {}).abbr || ''; return [r, t]; } }
    if (FA[pid]) return [FA[pid], FAT];
    const S = espn('ST', 'data/stats.json'), K = espn('RK', 'data/rankings.json');
    if (!S || !K) return null;
    const s = (S.rows || []).find(x => x.id === pid), k = (K.players || []).find(x => x.id === pid);
    if (!s && !k) return false;
    const wsc = {}, wks = {}, tot = x => (x.w || []).reduce((a, v) => a + (v || 0), 0);
    ((s && s.w) || []).forEach((v, i) => { if (v == null) return; wsc[i + 1] = v; if (s.s && s.s[i] === '1') wks[i + 1] = [v, 1, 'an FBP team']; });
    const vals = Object.values(wsc), pos = k ? k.pos : s.p, pts = vals.reduce((a, v) => a + v, 0);
    const rk = s && vals.length ? 1 + (S.rows || []).filter(x => x.p === pos && tot(x) > pts).length : null;
    FA[pid] = { id: pid, name: k ? k.n : s.n, pos, nfl: (k && k.nfl) || (s && s.t) || '', age: k && k.age != null ? Math.floor(k.age) : null,
      espn: (s && s.e) || (k && k.e) || '', st: '', sal: null, cy: '', fut: [], acq: '', pts, gp: vals.length, wsc, wks, rk,
      ecr: k && k.r ? k.r[0] : null, ecrPos: k && k.r ? k.r[1] : null, bye: s ? s.bye : null, proj: null, hon: (s && s.hon) || [], fa: true };
    return [FA[pid], FAT];
  }
  let pPid = '';
  function player(ctx, pid) {   // #now/player/<id>: the Player Page for anyone
    X = ctx; load();
    if (pid !== pPid) { pPid = pid; requestAnimationFrame(() => window.scrollTo(0, 0)); }
    if (failed) return '<p class="error">Rosters didn’t load. Refresh the page to try again.</p>';
    if (!R) return '<p class="loading">Loading…</p>';
    const f = findRow(pid);
    if (f === null) return '<p class="loading">Loading…</p>';
    if (!f) return pastPlayer(pid, ctx);
    return playerPage(f[0], f[1], ctx);
  }
  // a player who's no longer in the player pool (retired, out of the league): his FBP honors and career, from the awards history
  function pastPlayer(pid, ctx) {
    const af = espn('AF', 'data/awards/all-fbp.json');
    if (!af) return '<p class="loading">Loading…</p>';
    let r = null;
    Object.values(af.franchises || {}).some(list => (r = (list || []).find(p => p.id === pid)));
    if (!r) return '<p class="error">No player with that id.</p>';
    const esc = ctx.esc, code = NFL_ESPN[r.nfl] || (r.nfl || '').toLowerCase();
    const sec = (title, body) => body ? `<section class="card ro-card pp-sec"><h2>${title}</h2>${body}</section>` : '';
    return `<div class="pp">
      <div class="pp-backs">${ppBack({ fid: null, name: '' })}</div>
      <div class="pp-hero" style="--tc:var(--line)"><span class="pp-ph"${r.espn ? ` style="background-image:url(${FBPU.headshot(r.espn)}),var(--ov0)"` : ''}></span>
        <div class="pp-id"><h2>${esc(r.name)}</h2><p>${esc(r.pos || '')}${r.nfl ? ` · ${nflLogo(code)}${esc(r.nfl)}` : ''}</p>
          <p class="pp-fbp">No longer in the FBP player pool</p></div></div>
      ${sec('FBP honors', honors({ id: pid }, ctx))}
      ${sec('FBP career', fbpCareer({ id: pid }, ctx))}
    </div>`;
  }
  function boxFor(ctx, pid) {   // his box, for pages outside Rosters (League Now > Rankings)
    X = ctx; load();
    if (failed) return '<p class="ro-wait">Rosters didn’t load.</p>';
    const f = R ? findRow(pid) : null;
    if (f === null) return '<p class="ro-wait">Loading…</p>';
    if (!f) return '<p class="ro-wait">No data on this player yet.</p>';
    return box(f[0], f[1], ctx);
  }

  let lastPid = '', rosterY = 0;
  function render(ctx, sub, pid) {
    X = ctx; load(); track();
    if (R && pid !== lastPid) {   // the Player Page opens at the top; the back arrow returns to where you were on the roster
      if (pid && !lastPid) rosterY = window.scrollY;
      const y = pid ? 0 : rosterY; requestAnimationFrame(() => window.scrollTo(0, y)); lastPid = pid;
    }
    if (failed) return '<p class="error">Rosters didn’t load. Refresh the page to try again.</p>';
    if (!R) return '<p class="loading">Loading rosters…</p>';
    const esc = ctx.esc, tmx = f => ctx.teams[f] || {};
    const ids = Object.keys(R.teams).sort((a, b) => R.teams[a].name.localeCompare(R.teams[b].name));
    const pickd = (sub && R.teams[sub]) ? sub : (ctx.myTeam && R.teams[ctx.myTeam]) ? ctx.myTeam : ids[0];
    const t = R.teams[pickd]; t.abbr = tmx(pickd).abbr || ''; t.fid = pickd;
    if (pid) { const r = t.rows.find(x => x.id === pid); if (r) return playerPage(r, t, ctx); }
    const lg = (f, cls) => tmx(f).logo ? `<img class="${cls || ''}" src="${tmx(f).logo}" alt="" loading="lazy">` : '';
    const rows = t.rows, C = cols(), val = (r, k) => C.find(c => c[0] === k)[2](r);
    const act = rows.filter(r => r.st === 'ROSTER'), tx = rows.filter(r => r.st === 'TAXI_SQUAD'), ir = rows.filter(r => r.st === 'INJURED_RESERVE');
    const pay = rows.reduce((s, r) => s + r.sal, 0);
    const yr = k => rows.reduce((s, r) => s + (r.fut && r.fut[k] != null ? r.fut[k] : 0), 0);
    const sorted = list => list.slice().sort((a, b) => { const x = val(a, sort[0]), y = val(b, sort[0]);
      if (typeof x === 'string') return sort[1] * x.localeCompare(y);
      if (x == null && y == null) return b.sal - a.sal; if (x == null) return 1; if (y == null) return -1;
      return sort[1] * (x - y) || b.sal - a.sal; });
    const NC = C.length + 1;
    const row = r => {
      const yrs = [0, 1, 2, 3, 4].map(k => { const v = r.fut ? r.fut[k] : undefined;
        return `<td>${v != null ? $(v) : r.fut && k === r.fut.length ? '<span class="ro-fa">FA</span>' : ''}</td>`; }).join('');
      // the roster already groups him under Injured reserve, so his FBP IR slot gets no chip here; any NFL injury chip stays
      const chip = r.st === 'TAXI_SQUAD' ? '<span class="ro-chip t">TAXI</span>' : '';
      const aw = honOf(r).map(h => `<span class="ro-chip ${h[1]}" title="${esc(h[2])}">${esc(h[0])}</span>`).join('');
      const aws = aw ? `<span class="ro-aws">${aw}</span>` : '';   // award chips stack one above the other, beside the name
      // defenses get their NFL team's logo; players their ESPN headshot
      const img = r.pos === 'DEF' && r.nfl ? `class="ro-def" style="background-image:url(https://a.espncdn.com/i/teamlogos/nfl/500/${NFL_ESPN[r.nfl] || r.nfl.toLowerCase()}.png)"`
        : r.espn ? `${medalOf(r) ? '' : `class="tcr${FBPU.ovc(r.id)}" `}style="background-image:url(${FBPU.headshot(r.espn)}),var(--med,var(--ovg,var(--ov0)));${medalOf(r) ? '' : FBPU.tc(t.fid)}"` : '';
      const n = r.gp || 0, isOpen = open.has(r.id);
      return `<tr class="ro-p${r.st === 'TAXI_SQUAD' ? ' tx' : r.st === 'INJURED_RESERVE' ? ' ir' : ''}${isOpen ? ' on' : ''}" data-ro-p="${r.id}" aria-expanded="${isOpen}">
        <td class="ro-ph"><span ${img}${medalOf(r) ? ` data-med="${medalOf(r)}"` : ''}></span></td>
        <td class="l ro-nm"><span class="ro-nmw${honOf(r).length > 1 ? ' two' : ''}"><span class="ro-n1"><b>${esc(r.name)}</b>${injChip(r)}${chip}</span>${aws}<small class="ro-n2">${r.pos} · ${r.nfl ? `<span class="ro-nflt" title="${esc(r.nfl)}">${nflLogo(NFL_ESPN[r.nfl] || r.nfl)}</span>` : 'FA'}${r.age ? ' · age ' + r.age : ''}${archIcons(r)}</small></span></td>
        ${ovrCell(r)}${trendCell(r)}<td>${r.gp ? r.pts.toFixed(1) : '—'}</td><td>${n ? (r.pts / n).toFixed(1) : '—'}</td><td>${l3(r) != null ? l3(r).toFixed(1) : '—'}</td>${heatCell(r)}<td class="ro-m">${r.ecrPos ? r.pos + r.ecrPos : '—'}</td>
        <td class="ro-m">${r.rk ? r.pos + r.rk : ''}</td><td>${r.bye || '—'}</td><td class="c">${fx(r.proj, 1)}</td>${oppCell(r, R.projWeek)}${oppCell(r, R.projWeek + 1)}
        <td class="gap ro-s">${$(r.sal)}</td><td class="ro-m">${r.cy || '—'}</td>${yrs}</tr>
        ${isOpen ? `<tr class="ro-det"><td colspan="${NC}">${box(r, t, ctx)}</td></tr>` : ''}`;
    };
    const grp = (label, list) => list.length ? `<tr class="ro-grp"><td colspan="${NC}"><span>${label} · ${list.length} · ${$(list.reduce((s, r) => s + r.sal, 0))}</span></td></tr>` + sorted(list).map(row).join('') : '';
    const head = C.map(([k, l]) => { const on = sort[0] === k;
      return `<th class="ro-sort${k === 'name' ? ' l' : ''}${k === 'sal' ? ' gap' : ''}${k === 'proj' || k === 'o0' || k === 'o1' || k === 'tr' || k === 'heat' || k === 'ovr' ? ' c' : ''}" data-ro-sort="${k}" aria-sort="${on ? (sort[1] < 0 ? 'descending' : 'ascending') : 'none'}">${l}${on ? (sort[1] < 0 ? ' ▼' : ' ▲') : ''}</th>`; }).join('');
    const top = rows.slice().sort((a, b) => b.sal - a.sal)[0];
    const F = t.face, n = (t.weeks || []).length;
    const faceLine = F ? [`${F.seasons} season${F.seasons === 1 ? '' : 's'}${F.first ? ' since ' + F.first : ''}`, `${F.starts} starts`,
      ...Object.entries(F.honors || {}).map(([k, v]) => `${v > 1 ? v + '× ' : ''}${k}`), F.titles ? `${F.titles > 1 ? F.titles + '× ' : ''}champion` : ''].filter(Boolean).join(' · ') : '';
    // two award chips stack beside the name unless his second line runs under where the first chip sits
    requestAnimationFrame(() => document.querySelectorAll('.ro-nmw.two').forEach(w => { const a = w.querySelector('.ro-n1'), b = w.querySelector('.ro-n2');
      if (a && b) w.classList.toggle('inl', b.offsetWidth > a.offsetWidth + 4); }));
    // the open player's box is as wide as the part of the table you can see, not the whole (scrolling) table, so the
    // tabs, Player Card and Player Page button stay on screen at any window width
    requestAnimationFrame(fitBoxes);
    requestAnimationFrame(() => document.querySelectorAll('.ro-tabs').forEach(tl => { const on = tl.querySelector('[aria-selected="true"]');
      if (on && (on.offsetLeft + on.offsetWidth > tl.scrollLeft + tl.clientWidth || on.offsetLeft < tl.scrollLeft)) tl.scrollLeft = on.offsetLeft - 8; }));
    requestAnimationFrame(() => { const el = document.querySelector('.ro-pick'); if (!el) return;
      if (pickX != null) el.scrollLeft = pickX;
      else { const on = el.querySelector('[aria-selected="true"]'); if (on && on.offsetLeft + on.offsetWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2; } });
    return `<div class="ro-page">${backR()}${FBPU.divGrid(ids, f => `<a href="#now/team/${f}" role="tab" aria-selected="${f === pickd}" title="${esc(R.teams[f].name)}">${lg(f)}<b>${esc(tmx(f).abbr || '')}</b></a>`, { mine: ctx.myTeam, name: f => R.teams[f].name, cls: 'ro-pick' }).replace('<div class="', '<div role="tablist" aria-label="Teams" class="')}
      ${findBox(esc)}
      ${teamHead(t, pickd, ctx)}
      ${faceCard(t, ctx)}
      ${(t.note && t.note.body) || outlook(pickd) ? `<section class="card ro-card ro-note ro-fold${noteShut ? ' shut' : ''}"><button type="button" class="ro-tog" data-ro-fold="note" aria-expanded="${!noteShut}"><span class="ro-car" aria-hidden="true"></span><h2>State of the Team</h2></button>
        <div class="ro-fb">${outlook(pickd)}${t.note && t.note.body ? `<p>${esc(t.note.body)}</p>` : ''}${t.note && t.note.history ? `<p class="ro-hist"><b>History.</b> ${esc(t.note.history)}</p>` : ''}${t.note && (t.note.last || t.note.news) ? `<hr>${t.note.last ? `<p><b>Last week.</b> ${esc(t.note.last.replace(/^Week \d+: /, '').replace(/^./, c => c.toUpperCase()))}</p>` : ''}${t.note.news ? `<p><b>Team news.</b> ${esc(t.note.news)}</p>` : ''}` : ''}${t.note && t.note.next ? `<hr><p>${esc(t.note.next)}</p>` : ''}<small>${R.noteFinal ? `Final ${esc(String(R.season || ''))} regular season · from the standings, scores and league history since 2019` : `Through week ${R.through} · from the standings, scores and the playoff simulation`}</small></div></section>` : ''}
      ${schedule(pickd, ctx, tmx)}
      ${weekly(t, esc, tmx)}
      ${moves(pickd, ctx)}
      <section class="card ro-card"><div class="ro-rh"><h2>Roster</h2><button type="button" class="ro-howb" data-ro-how aria-expanded="${howOpen}">${howOpen ? 'Hide' : 'How to read this'}</button></div>${howOpen ? '<p class="ro-why">Tap a column to sort; players stay grouped by position. Tap a player to open his news, game log, schedule, analytics and salary. Slide the table for future salaries.</p>' : ''}
        <div class="tbl-wrap ro-wrap"><table class="ro-t"><thead><tr><th class="ro-ph"></th>${head}</tr></thead>
        <tbody>${POS.map(p => grp(GRP[p], act.filter(r => r.pos === p))).join('')}${grp('Taxi squad', tx)}${grp('Injured reserve', ir)}</tbody>
        <tfoot><tr><td class="ro-ph"></td><td class="l">Total</td><td></td><td></td><td>${rows.reduce((s, r) => s + r.pts, 0).toFixed(1)}</td>${'<td></td>'.repeat(9)}<td class="gap">${$(pay)}</td><td></td>${[0, 1, 2, 3, 4].map(k => `<td>${yr(k) ? $(yr(k)) : ''}</td>`).join('')}</tr></tfoot></table></div>
        <p class="ro-why ro-fn"${howOpen ? '' : ' hidden'}>ECR is FantasyPros’ rest-of-season consensus rank at the position${R.ecrUpdated ? ` (as of ${new Date(R.ecrUpdated + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })})` : ''}. Week ${R.projWeek} projections are MFL’s. Points are his whole season in league scoring, wherever he was (taxi and free-agent weeks included); Trend weighs his last three games against his season average, along with MFL’s projection for this week (⇈ surging, ↗ up, → steady, ↘ down, ⇊ sliding; a dot means too few points to read, under 6 a game; OUT means he's injured or hasn't played lately; tap it for the numbers); Heat is his Heat Check score (Nuclear +3, Hot +1, Cold −1, Bust −2, Witness Protection −3; tap a player for his weeks); Pts/wk is per game, L3 is his average over his last three games (his bye week skipped), and Rank is his season points among every player at the position. Future salaries use the by-law escalators; a player picked up off waivers or as a free agent this season is on a new 3-year veteran deal, and a rookie on taxi is shown on the 6-year path.</p></section>
      <p class="rf-foot">Through week ${R.through}. Face of the Franchise: the current player with the most history on this team, counting starts, seasons, All-FBP teams, MVPs, Rookie of the Year and championships, across every stint. Outlook comes from the playoff odds: Contending 75%+, In the mix 25–75%, Building under 25%.</p></div>`;
  }

  /* ---------- Rosters (#now/rosters, #now/rosters/full, #now/rosters/grid): all 12 teams at once ----------
     Full: every roster as a compact card, the four teams of each division together (two across on a computer);
     tap a player to open his box. Grid: one position at a time, each team's players at it side by side, best
     first, teams ranked by their starters there (the lineup minimum: QB 1, RB 2, WR 2, TE 1, DEF 1). */
  let raPos = 'QB', gSort = ['top', 1];   // Grid: sort by Top N points, or by a slot's OVR (index), and which way
  try { raPos = localStorage.getItem('fbp-ra-pos') || 'QB'; } catch (e) {}
  const NEED = { QB: 1, RB: 2, WR: 2, TE: 1, DEF: 1 };
  const ppg = r => r.gp ? r.pts / r.gp : null;
  const shortN = n => { const p = String(n).split(' '); return p.length > 1 && !/^(D\/ST|Defense)$/.test(p[p.length - 1]) ? p[0][0] + '. ' + p.slice(1).join(' ') : n; };
  function renderAll(ctx, fmt) {
    X = ctx; load(); track();
    if (raBack && R) { raBack = false; const y = raY; requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y))); }
    if (failed) return '<p class="error">Rosters didn’t load. Refresh the page to try again.</p>';
    if (!R) return '<p class="loading">Loading rosters…</p>';
    let F0 = fmt; if (!['full', 'grid', 'contracts', 'value'].includes(F0)) { try { F0 = localStorage.getItem('fbp-ra-fmt') || 'full'; } catch (e) { F0 = 'full'; } }
    try { localStorage.setItem('fbp-ra-fmt', F0); } catch (e) {}
    const esc = ctx.esc, tmx = f => ctx.teams[f] || {}, ST = (ctx.now && ctx.now.standings) || [];
    const divs = [];
    ST.slice().sort((a, b) => (a.division || '').localeCompare(b.division || '') || a.divisionRank - b.divisionRank).forEach(x => {
      if (!R.teams[x.id]) return; let d = divs.find(d => d.n === x.divisionName); if (!d) divs.push(d = { n: x.divisionName, ids: [] }); d.ids.push(x.id); });
    if (!divs.length) divs.push({ n: '', ids: Object.keys(R.teams) });
    Object.keys(R.teams).forEach(f => { R.teams[f].fid = f; R.teams[f].abbr = tmx(f).abbr || ''; });
    const nav = `<nav class="bt-sub ra-fmt" aria-label="Roster format">${[['full', 'Full'], ['grid', 'Grid'], ['contracts', 'Contracts'], ['value', 'Value']].map(([k, l]) => `<a href="#now/rosters/${k}"${k === F0 ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
    return `<div class="ro-page ra-page">${nav}${findBox(esc)}${F0 === 'value' ? (window.FBPValues ? FBPValues.league(ctx) : '') : F0 === 'grid' ? raGrid(ctx, divs) : F0 === 'contracts' ? raMoney(ctx, divs) : raFull(ctx, divs)}
      ${F0 === 'value' ? '' : `<p class="rf-foot">Through week ${R.through}. Points are each player’s whole season in FBP scoring, wherever he was; Pts/g is per game played. ${F0 === 'contracts' ? 'Payroll is this season’s salaries, every slot. 2027 under contract adds up next year’s salaries already set by the by-law escalators. Keep 75+ is what keeping every player rated 75+ OVR would cost against the team’s 2027 budget: the $200 cap adjusted for auction cash traded. Expiring: contracts in their last year. Tap a team to open its contracts; tap a column to sort.' : F0 === 'grid' ? 'Teams are ranked by their starters at the position (QB 1, RB 2, WR 2, TE 1, DEF 1), by points a game. Taxi and IR players are faded.' : 'Tap a player for his box; tap a team for its My Team page.'}</p>`}</div>`;
  }
  // Full: tap a column header to sort every team by it; Pos goes back to position order
  let raSort = ['pos', 1];
  function raFull(ctx, divs) {
    // with a default team set: its division first (West: West, Central, East; East: East, Central, West;
    // Central: Central, West, East) and the team itself first in it
    const me = ctx.myTeam, md = me && divs.find(d => d.ids.includes(me));
    if (md) {
      const ORDER = { West: ['West', 'Central', 'East'], East: ['East', 'Central', 'West'], Central: ['Central', 'West', 'East'] }[md.n];
      divs = divs.slice();
      if (ORDER) divs.sort((a, b) => (ORDER.indexOf(a.n) + 1 || 9) - (ORDER.indexOf(b.n) + 1 || 9));
      else divs = [md].concat(divs.filter(d => d !== md));
      divs = divs.map(d => d === md ? { n: d.n, ids: [me].concat(d.ids.filter(f => f !== me)) } : d);
    }
    const ovrN = r => { const o = ovrOf(r.id); return o && o.o != null ? o.o : -1; };
    const lastN = n => { const w = String(n).replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/, '').split(' '); return (w.length > 1 ? w.slice(1).join(' ') + ' ' : '') + w[0]; };
    const SK = { name: r => lastN(r.name), ovr: ovrN, ppg: r => ppg(r) == null ? -1 : ppg(r), pts: r => r.gp ? r.pts : -1, sal: r => r.sal };
    const posOrder = (a, b) => POS.indexOf(a.pos) - POS.indexOf(b.pos) || (ppg(b) || 0) - (ppg(a) || 0) || b.sal - a.sal;
    const sorter = (a, b) => { if (raSort[0] === 'pos' || !SK[raSort[0]]) return posOrder(a, b);
      const x = SK[raSort[0]](a), y = SK[raSort[0]](b);
      return (typeof x === 'string' ? raSort[1] * x.localeCompare(y) : raSort[1] * (y - x)) || posOrder(a, b); };
    const hd = (k, l, cls) => `<th class="ra-hs${cls ? ' ' + cls : ''}${raSort[0] === k ? ' cur' : ''}" data-ra-sort="${k}" aria-sort="${raSort[0] === k && k !== 'pos' ? (raSort[1] > 0 ? 'descending' : 'ascending') : 'none'}" title="${k === 'pos' ? 'Back to position order' : 'Sort by ' + l}">${l}${raSort[0] === k && k !== 'pos' ? (raSort[1] > 0 ? ' ▼' : ' ▲') : ''}</th>`;
    const esc = ctx.esc, tmx = f => ctx.teams[f] || {}, ST = (ctx.now && ctx.now.standings) || [];
    const card = f => {
      const t = R.teams[f], st = ST.find(x => x.id === f), tm = tmx(f);
      const act = t.rows.filter(r => r.st === 'ROSTER').sort(sorter);
      const row = r => { const on = open.has(r.id), v = ppg(r);
        return `<tr class="ra-p${r.st === 'TAXI_SQUAD' ? ' tx' : r.st === 'INJURED_RESERVE' ? ' ir' : ''}${on ? ' on' : ''}" data-ro-p="${r.id}" aria-expanded="${on}">
          <td class="ra-pos">${r.pos}</td><td class="l ra-n"><b>${esc(r.name)}</b>${(r.hon || []).filter(h => /^(1st|2nd) Team$/.test(h[0])).map(h => `<span class="ra-aw ${h[0][0] === '1' ? 'g' : 's'}" title="${esc(h[2] || h[0] + ' All-FBP')}">${h[0].slice(0, 3)}</span>`).join('')}${injChip(r)}</td>${ovrCell(r)}<td>${v != null ? v.toFixed(1) : '—'}</td><td class="ra-pts">${r.gp ? r.pts.toFixed(1) : '—'}</td><td class="ra-sal">${$(r.sal)}</td></tr>
          ${on ? `<tr class="ro-det"><td colspan="6">${box(r, t, ctx)}</td></tr>` : ''}`; };
      const grp = (l, L) => L.length ? `<tr class="ra-g"><td colspan="6">${l}</td></tr>` + L.map(row).join('') : '';
      const tx = t.rows.filter(r => r.st === 'TAXI_SQUAD').sort(sorter), ir = t.rows.filter(r => r.st === 'INJURED_RESERVE').sort(sorter);
      return `<section class="card ra-card" style="--tc:${tm.primary && tm.primary.toUpperCase() !== '#FFFFFF' ? tm.primary : tm.secondary || 'var(--line)'}">
        <a class="ra-h" href="#now/team/${f}">${tm.logo ? `<img src="${tm.logo}" alt="">` : ''}<span class="ra-hn"><b>${esc(t.name)}${window.FBP && FBP.champChip ? FBP.champChip(f) : ''}</b><small>${t.rec[0]}-${t.rec[1]}${t.rec[2] ? '-' + t.rec[2] : ''}${st ? ` · ${ord(st.divisionRank)} ${esc(st.divisionName)}${st.seed ? ` · <span class="ra-seed">#${st.seed} seed</span>` : ''}` : ''} · ${t.pf.toFixed(1)} pts</small></span></a>
        <table class="ra-t"><thead><tr>${hd('pos', 'Pos', 'l')}${hd('name', 'Player', 'l')}${hd('ovr', 'OVR', 'c')}${hd('ppg', 'Pts/g')}${hd('pts', 'Pts', 'ra-pts')}${hd('sal', '$', 'ra-sal')}</tr></thead>
        <tbody>${act.map(row).join('')}${grp('Taxi squad', tx)}${grp('Injured reserve', ir)}</tbody></table></section>`;
    };
    return divs.map(d => `<section class="ra-div">${d.n ? `<h2 class="sec">${esc(d.n)}</h2>` : ''}<div class="ra-grid">${d.ids.map(card).join('')}</div></section>`).join('');
  }
  // Contracts: every team's money side by side; tap a team for its contracts by year
  let cSort = ['room', 1]; const cOpen = new Set();
  function raMoney(ctx, divs) {
    const esc = ctx.esc, tmx = f => ctx.teams[f] || {}, D = espn('TF', 'data/trading-floor.json'), TF = D && !D.failed ? D.teams || {} : {};
    const rows = divs.flatMap(d => d.ids).map(f => { const t = R.teams[f], tf = TF[f] || {};
      const pay = t.rows.reduce((s, r) => s + r.sal, 0), n27 = t.rows.filter(r => r.fut && r.fut.length).length;
      const c27 = t.rows.reduce((s, r) => s + (r.fut && r.fut[0] != null ? r.fut[0] : 0), 0);
      const exp = t.rows.filter(r => r.cy && r.cy.split('/')[0] === r.cy.split('/')[1]);
      const top = t.rows.slice().sort((a, b) => b.sal - a.sal)[0];
      return { f, t, tf, pay, c27, n27, exp, top, room: tf.room27 != null ? tf.room27 : null, picks: (tf.picks || []).filter(p => p.y === (R.season || 2026) + 1).length }; });
    const K = { team: x => tmx(x.f).abbr || '', pay: x => x.pay, c27: x => x.c27, room: x => x.room == null ? -1e9 : x.room, exp: x => x.exp.length, top: x => x.top ? x.top.sal : 0, picks: x => x.picks };
    rows.sort((a, b) => { const x = K[cSort[0]](a), y = K[cSort[0]](b); return typeof x === 'string' ? cSort[1] * x.localeCompare(y) : cSort[1] * (y - x); });
    const capMax = Math.max(200, ...rows.map(x => x.pay));
    const th = (k, l, cls) => `<th class="ra-ms${cls ? ' ' + cls : ''}" data-ra-csort="${k}" aria-sort="${cSort[0] === k ? (cSort[1] > 0 ? 'descending' : 'ascending') : 'none'}">${l}${cSort[0] === k ? (cSort[1] > 0 ? ' ▼' : ' ▲') : ''}</th>`;
    const yrs = [0, 1, 2, 3].map(k => (R.season || 2026) + 1 + k);
    const detail = x => { const L = x.t.rows.slice().sort((a, b) => b.sal - a.sal);
      return `<tr class="ra-mdet"><td colspan="8"><table class="ra-mt"><thead><tr><th class="l">Player</th><th>Contract</th><th>${R.season || 2026}</th>${yrs.map(y => `<th>${y}</th>`).join('')}</tr></thead><tbody>${L.map(r =>
        `<tr${r.st !== 'ROSTER' ? ' class="off"' : ''}><td class="l"><a href="#now/team/${x.f}/${r.id}">${esc(r.name)}</a>${FBPU.tbChip(r.id)} <small>${r.pos}${r.st === 'TAXI_SQUAD' ? ' · taxi' : r.st === 'INJURED_RESERVE' ? ' · IR' : ''}</small></td><td>${r.cy || '—'}</td><td><b>${$(r.sal)}</b></td>${[0, 1, 2, 3].map(k => `<td>${r.fut && r.fut[k] != null ? $(r.fut[k]) : r.fut && k === r.fut.length ? '<span class="ro-fa">FA</span>' : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></td></tr>`; };
    return `<div class="tbl-wrap ra-gw"><table class="ra-money"><thead><tr>${th('team', 'Team', 'l')}${th('pay', `${R.season || 2026} payroll`, 'ra-mpay')}${th('top', 'Top contract', 'l hide-sm')}${th('c27', `${(R.season || 2026) + 1} under contract`)}${th('room', 'Keep 75+ vs budget')}${th('exp', 'Expiring')}${th('picks', `${(R.season || 2026) + 1} picks`, 'hide-sm')}<th></th></tr></thead><tbody>${rows.map(x => { const on = cOpen.has(x.f);
      return `<tr class="ra-mr${on ? ' on' : ''}" data-ra-copen="${x.f}" aria-expanded="${on}"><td class="l ra-gtm"><span class="ra-mtm">${tmx(x.f).logo ? `<img src="${tmx(x.f).logo}" alt="">` : ''}<b>${esc(tmx(x.f).abbr || '')}</b></span></td>
        <td class="ra-mpay"><b>${$(x.pay)}</b><span class="ra-bar"><i style="width:${(100 * x.pay / capMax).toFixed(1)}%"></i></span></td>
        <td class="l hide-sm">${x.top ? `${esc(x.top.name)} <small>${$(x.top.sal)}</small>` : '—'}</td>
        <td><b>${$(x.c27)}</b><small>${x.n27} player${x.n27 === 1 ? '' : 's'}</small></td>
        <td>${x.room == null ? '—' : `<b class="${x.room < 0 ? 'ra-neg' : 'ra-pos'}">${x.room < 0 ? '−' : '+'}${$(Math.abs(x.room))}</b><small>${$(x.tf.keepCost)} for ${x.tf.keepN} vs ${$(x.tf.cap27)}</small>`}</td>
        <td title="${esc(x.exp.map(r => r.name).join(', '))}"><b>${x.exp.length}</b>${x.exp.length ? `<small>${esc(x.exp.slice(0, 2).map(r => shortN(r.name)).join(', '))}${x.exp.length > 2 ? '…' : ''}</small>` : ''}</td>
        <td class="hide-sm"><b>${x.picks}</b></td><td class="ra-car">${on ? '▴' : '▾'}</td></tr>${on ? detail(x) : ''}`; }).join('')}</tbody></table></div>`;
  }
  function raGrid(ctx, divs) {
    const esc = ctx.esc, tmx = f => ctx.teams[f] || {}, P = POS.includes(raPos) ? raPos : 'QB', need = NEED[P];
    const T = divs.flatMap(d => d.ids).map(f => { const t = R.teams[f];
      const L = t.rows.filter(r => r.pos === P), act = L.filter(r => r.st === 'ROSTER').sort((a, b) => (ppg(b) || 0) - (ppg(a) || 0) || b.sal - a.sal);
      const rest = L.filter(r => r.st !== 'ROSTER').sort((a, b) => (ppg(b) || 0) - (ppg(a) || 0));
      const top = act.slice(0, need), sc = top.reduce((s, r) => s + (ppg(r) || 0), 0);
      return { f, t, list: act.concat(rest), sc: top.length === need ? sc : sc }; }).sort((a, b) => b.sc - a.sc);
    // tap a column header to sort the teams by that slot's OVR (who has the best RB2, WR3...); tap Top N for points
    const ovO = r => { const o = r && ovrOf(r.id); return o && o.o != null ? o.o : -1; };
    T.forEach((x, k) => { x.rk = k; });
    if (gSort[0] !== 'top') { const i = +gSort[0]; T.sort((a, b) => gSort[1] * (ovO(b.list[i]) - ovO(a.list[i])) || a.rk - b.rk); }
    else if (gSort[1] < 0) T.reverse();
    const gh = (k, label, cls, title) => `<th${cls ? ` class="${cls}"` : ''} data-ra-gsort="${k}" tabindex="0" role="button"${title ? ` title="${title}"` : ''} aria-sort="${String(gSort[0]) === String(k) ? (gSort[1] > 0 ? 'descending' : 'ascending') : 'none'}">${label}${String(gSort[0]) === String(k) ? (gSort[1] > 0 ? ' ▾' : ' ▴') : ''}</th>`;
    const W = Math.max(...T.map(x => x.list.length), 1);
    const cell = (x, r, i) => { if (!r) return '<td class="ra-e"></td>'; const v = ppg(r);
      return `<td class="ra-c${r.st !== 'ROSTER' ? ' off' : ''}${i < need && r.st === 'ROSTER' ? ' st' : ''}"><a href="#now/team/${x.f}/${r.id}"><b>${esc(shortN(r.name))}</b>${(o => o && o.o != null ? `<span class="rk-ovr ra-go ${ovrTier(o.o)}" title="FBP OVR">${o.o}</span>` : '')(ovrOf(r.id))}${injChip(r)}<small>${v != null ? v.toFixed(1) : '—'}/g · ${$(r.sal)}${r.st === 'TAXI_SQUAD' ? ' · taxi' : r.st === 'INJURED_RESERVE' ? ' · IR' : ''}</small></a></td>`; };
    const seg = `<div class="seg ra-pos-seg" role="group" aria-label="Position">${POS.map(p => `<button type="button" data-ra-pos="${p}" aria-pressed="${p === P}">${p}</button>`).join('')}</div>`;
    return `${seg}<div class="tbl-wrap ra-gw"><table class="ra-gt"><thead><tr><th class="ra-gtm">Team</th>${gh('top', 'Top ' + need, 'ra-gs', 'Starters at ' + P + ': points a game')}${Array.from({ length: W }, (_, i) => gh(i, P + (i + 1), '', 'Sort by the OVR of each team’s ' + P + (i + 1))).join('')}</tr></thead>
      <tbody>${T.map((x, k) => `<tr><td class="ra-gtm"><a href="#now/team/${x.f}">${tmx(x.f).logo ? `<img src="${tmx(x.f).logo}" alt="">` : ''}<b>${esc(tmx(x.f).abbr || '')}</b></a></td><td class="ra-gs"><b>${x.sc.toFixed(1)}</b><small>${ord(x.rk + 1)}</small></td>${Array.from({ length: W }, (_, i) => cell(x, x.list[i], i)).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  document.addEventListener('click', e => {
    const t = e.target.closest ? e.target : null; if (!t || !document.querySelector('.ro-t, .ro-pick, .ra-page, .rk-page, .pp')) return;
    const pf = t.closest('[data-pp-fold]'); if (pf && justDragged) return; if (pf) { const k = pf.dataset.ppFold; ppShut[k] = !ppShut[k]; try { localStorage.setItem('fbp-pp-fold', JSON.stringify(ppShut)); } catch (err) {}
      pf.closest('.ro-fold').classList.toggle('shut', !!ppShut[k]); pf.setAttribute('aria-expanded', String(!ppShut[k])); return; }
    const pp2 = t.closest('[data-pe-pos],[data-pe-pg]'); if (pp2) { if (pp2.dataset.pePos) peerPos = pp2.dataset.pePos; else peerPg = pp2.dataset.pePg === '1'; return redraw(); }
    const rs = t.closest('[data-ra-sort]'); if (rs) { const k = rs.dataset.raSort; raSort = k === 'pos' ? ['pos', 1] : raSort[0] === k ? [k, -raSort[1]] : [k, 1]; return redraw(); }
    const cs = t.closest('[data-ra-csort]'); if (cs) { const k = cs.dataset.raCsort; cSort = cSort[0] === k ? [k, -cSort[1]] : [k, 1]; return redraw(); }
    if (t.closest('.ra-mdet a')) return;
    const co = t.closest('[data-ra-copen]'); if (co) { const f = co.dataset.raCopen; cOpen.has(f) ? cOpen.delete(f) : cOpen.add(f); return redraw(); }
    const gs = t.closest('[data-ra-gsort]'); if (gs) { const k = gs.dataset.raGsort; gSort = String(gSort[0]) === k ? [gSort[0], -gSort[1]] : [k, 1]; return redraw(); }
    const rp = t.closest('[data-ra-pos]'); if (rp) { gSort = ['top', 1]; raPos = rp.dataset.raPos; try { localStorage.setItem('fbp-ra-pos', raPos); } catch (err) {} return redraw(); }
    const pk = t.closest('.ro-pick'); if (pk) { pickX = pk.scrollLeft; return; }
    if (t.closest('[data-ro-hit]')) { findQ = ''; return; }
    if (t.closest('[data-ro-how]')) { howOpen = !howOpen; return redraw(); }
    if (t.closest('[data-ro-mvall]')) { mvAll = !mvAll; return redraw(); }
    const mv = t.closest('[data-ro-mv]'); if (mv) { mvShut = !mvShut; try { localStorage.setItem('fbp-ro-mv', mvShut ? 'shut' : 'open'); } catch (err) {}
      mv.closest('.ro-fold').classList.toggle('shut', mvShut); mv.setAttribute('aria-expanded', String(!mvShut)); return; }
    const sc = t.closest('[data-ro-fold="sched"]'); if (sc) { schedShut = !schedShut; try { localStorage.setItem('fbp-ro-sched', schedShut ? 'shut' : 'open'); } catch (err) {}
      sc.closest('.ro-fold').classList.toggle('shut', schedShut); sc.setAttribute('aria-expanded', String(!schedShut)); return; }
    const nt = t.closest('[data-ro-fold="note"]'); if (nt) { noteShut = !noteShut; try { localStorage.setItem('fbp-ro-note', noteShut ? 'shut' : 'open'); } catch (err) {}
      nt.closest('.ro-fold').classList.toggle('shut', noteShut); nt.setAttribute('aria-expanded', String(!noteShut)); return; }
    const wt = t.closest('[data-ro-wk]'); if (wt) { wkShut = !wkShut; try { localStorage.setItem('fbp-ro-wk', wkShut ? 'shut' : 'open'); } catch (err) {}
      wt.closest('.ro-fold').classList.toggle('shut', wkShut); wt.setAttribute('aria-expanded', String(!wkShut)); return; }
    const tb = t.closest('[data-ro-tab]'); if (tb) { const [id, k] = tb.dataset.roTab.split('|'); tabOf[id] = k; return redraw(); }
    if (t.closest('.ro-box')) return;
    const h = t.closest('[data-ro-sort]'); if (h) { const k = h.dataset.roSort; sort = sort[0] === k ? [k, -sort[1]] : [k, k === 'name' ? 1 : -1]; return redraw(); }
    if (t.closest('.ro-arch i, .ro-trd, .ro-ht .hc-v')) return;   // these show their explanation (site.js tip) instead of opening the player
    const p = t.closest('[data-ro-p]'); if (p) { const id = p.dataset.roP; open.has(id) ? open.delete(id) : open.add(id); return redraw(); }
  });
  return { render, renderAll, player, boxFor };
})();
