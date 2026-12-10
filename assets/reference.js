/* Reference tab: the FBP Reference almanac (franchises, seasons, records), folded into the hub.
   Data: data/reference.json, rebuilt each week by scripts/build_reference.py from the frozen
   history (data/reference/history.json) plus the current season from the MFL refresh.
   Routes: #reference, #reference/franchises, #reference/f-0001, #reference/seasons,
           #reference/s-2025[/draft|auction|results[/wk]], #reference/records[/<board>] (players = Player careers; #reference/players goes there too)          */
window.FBPRef = (() => {
  let D = null, loading = null, failed = false;
  const load = rerender => {
    if (D || loading) return;
    loading = FBPU.json('data/reference.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { D = d; rerender(); }).catch(() => { failed = true; rerender(); });
  };

  // All-FBP players by franchise (data/awards/all-fbp.json, built by scripts/awards.py); loads with the first franchise page
  let AF = null, afLoading = false;
  const loadAF = rerender => {
    if (AF || afLoading) return; afLoading = true;
    FBPU.json('data/awards/all-fbp.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { AF = d; rerender(); }).catch(() => { AF = { franchises: {}, failed: true }; rerender(); });
  };

  // every auction's bidding (data/auction-bids.json, pulled from MFL's auction log); loads with the first auction page
  // per season, ';'-separated auctions "player:nominator:winner:price:bids:last six bids (team-amount, oldest first)"
  let AB = null, abLoading = false;
  const loadAB = rerender => {
    if (AB || abLoading) return; abLoading = true;
    FBPU.json('data/auction-bids.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { AB = d; rerender(); }).catch(() => { AB = {}; rerender(); });
  };
  const fr4 = n => String(n).padStart(4, '0');
  function bidsFor(y) {
    const map = {};
    (AB[y] || '').split(';').filter(Boolean).forEach(a => {
      const [p, nom, win, price, n, last] = a.split(':');
      const o = { nom: fr4(nom), n: +n, bids: last.split(',').map(b => { const [f, v] = b.split('-'); return { fr: fr4(f), v: +v }; }) };
      map[`${p}|${fr4(win)}|${price}`] = o; if (!map[p]) map[p] = o;
    });
    return map;
  }
  // twirl-downs on the auction table open and close in place (no re-render)
  document.addEventListener('click', e => {
    const r = e.target.closest('tr[data-ab]'); if (!r) return;
    const open = r.getAttribute('aria-expanded') !== 'true';
    r.setAttribute('aria-expanded', open); r.classList.toggle('open', open);
    const d = r.nextElementSibling; if (d && d.classList.contains('ab-det')) d.hidden = !open;
  });
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-ab]')) { e.preventDefault(); e.target.click(); } });
  // sortable tables: tap a header with data-sort to sort by it (tap again to flip). Cells may carry data-v
  // with the value to sort on; blanks always go last. Sorts the rows in place, no re-render.
  document.addEventListener('click', e => {
    const th = e.target.closest('table.sortable th[data-sort]'); if (!th) return;
    const table = th.closest('table'), tb = table.tBodies[0], idx = [...th.parentNode.children].indexOf(th);
    const num = th.dataset.sort === 'num';
    const asc = th.getAttribute('aria-sort') ? th.getAttribute('aria-sort') !== 'ascending' : th.dataset.first !== 'desc';
    table.querySelectorAll('th[aria-sort]').forEach(h => h.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
    const val = tr => { const td = tr.children[idx]; if (!td) return null; const v = td.dataset.v != null ? td.dataset.v : td.textContent.trim();
      if (v === '' || v === '—') return null; return num ? parseFloat(v) : v.toLowerCase(); };
    const rows = [...tb.rows];
    rows.sort((x, y) => { const a = val(x), b = val(y); if (a === null && b === null) return 0; if (a === null) return 1; if (b === null) return -1;
      const c = num ? a - b : a.localeCompare(b); return asc ? c : -c; });
    rows.forEach(r => tb.appendChild(r));
  });
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('table.sortable th[data-sort]')) { e.preventDefault(); e.target.click(); } });

  let X;   // context from site.js: teams, chip, esc
  const esc = s => X.esc(s == null ? '' : s);
  const n1 = v => v == null || v === '' ? '—' : Number(v).toFixed(1);
  const n0 = v => v == null ? '—' : Math.round(Number(v)).toLocaleString();
  const rec = (w, l, t) => t ? `${w}-${l}-${t}` : `${w}-${l}`;
  const pct = v => (v * 100).toFixed(1) + '%';
  const nm = (fr, y) => { const s = y && (D.franchise_seasons[fr] || []).find(x => x.year === y); return s ? s.name : D.franchises[fr] || fr; };
  const person = n => { n = (n || '').trim(); const i = n.indexOf(','); return i > 0 ? `${n.slice(i + 1).trim()} ${n.slice(0, i).trim()}` : n; };
  // a team's logo; with a season (yr), it's that season's logo: the gold champion outline goes on it only if the team won
  // the title that year (site.js champMark)
  const logo = (fr, yr) => { const t = X.teams[fr]; return t && t.logo ? `<img src="${t.logo}" alt="" loading="lazy"${yr ? ` data-fr="${fr}" data-yr="${yr}"` : ''}>` : ''; };
  // a team, linked to its franchise page, under the name it used that season
  const tl = (fr, y, label) => `<a class="rf-tm" href="#reference/f-${fr}">${X.chip(fr, { name: label || nm(fr, y) })}</a>`;
  // a stat tile's team: its logo, big and pushed off the bottom-right corner so only the top-left quarter shows
  // per-logo tweaks [size, how far off the corner]: wide logos with lots of empty space need more showing
  const TILE_FIT = { '0009': [1, 0.2, 0.4], '0008': [1, 0.25, 0.3] };   // [size, off the right edge, off the bottom edge]
  const tileLogo = (fr, yr) => { const t = fr && X.teams[fr], f = TILE_FIT[fr]; return t && t.logo ? `<img class="rf-tlogo" src="${t.logo}" alt="" loading="lazy"${yr ? ` data-fr="${fr}" data-yr="${yr}"` : ''}${f ? ` style="--tl:${f[0]};--tlx:${f[1]};--tly:${f[2]}"` : ''}>` : ''; };
  // the tile in the team's colors (same rule as the franchise banner: very light primaries swap with the secondary)
  const tileStyle = fr => {
    const t = fr && X.teams[fr]; if (!t || !t.primary) return '';
    let bg = t.primary, ac = t.secondary || '#fff';
    if (lum(bg) > 0.85) [bg, ac] = [ac, bg];
    const fg = lum(bg) > 0.6 ? '#121519' : '#ffffff';
    const num = Math.abs(lum(ac) - lum(bg)) > 0.35 ? ac : fg;
    return ` style="--tile-bg:${bg};--tile-fg:${fg};--tile-num:${num}"`;
  };
  const frByName = n => Object.keys(D.franchises).find(f => D.franchises[f] === n);
  const lgCell = (fr, yr) => `<td class="lg">${logo(fr, yr)}</td>`;
  const nameCell = (fr, y, label) => `<td class="t"><a class="rf-nm" href="#reference/f-${fr}">${esc(label || nm(fr, y))}</a></td>`;
  const champOf = y => D.championships[y] || D.championships[String(y)];
  const badge = (fr, y) => { const c = champOf(y); return c && c.champion === fr ? '<span class="rf-badge gold" title="Champion">🏆</span>' : c && c.runnerup === fr ? '<span class="rf-badge">2nd</span>' : ''; };
  const ord = FBPU.ord;
  const isChamp = (fr, y) => { const c = champOf(y); return !!c && c.champion === fr; };
  // how a season ended in the playoffs, from the bracket
  function playoffOut(fr, y) {
    const c = champOf(y), b = D.playoff_brackets[y] || D.playoff_brackets[String(y)];
    if (c && c.champion === fr) return '<span class="rf-po champ">Champion</span>';
    if (c && c.runnerup === fr) return '<span class="rf-po final">Lost final</span>';
    if (b) {
      const lost = games => (games || []).some(g => (g.franchiseA === fr && g.resultA === 'L') || (g.franchiseB === fr && g.resultB === 'L'));
      if (lost(b.semifinal_games)) {
        // the two semifinal losers play for 3rd in the title-game week
        const other = b.semifinal_games.map(g => g.resultA === 'L' ? g.franchiseA : g.franchiseB).find(f => f !== fr);
        const g = (D.schedules_by_year[y] || D.schedules_by_year[String(y)] || []).find(g => +g.week === +b.championship_week &&
          ((g.franchiseA === fr && g.franchiseB === other) || (g.franchiseB === fr && g.franchiseA === other)));
        if (g) {
          const won = (g.franchiseA === fr ? +g.scoreA > +g.scoreB : +g.scoreB > +g.scoreA);
          return `<span class="rf-po${won ? ' third' : ''}" title="Lost in the semifinals, then ${won ? 'won' : 'lost'} the 3rd-place game">${won ? '3rd place' : '4th place'}</span>`;
        }
        return '<span class="rf-po">Lost semis</span>';
      }
      if (lost(b.round1_games)) return '<span class="rf-po">Lost round 1</span>';
    }
    return '<span class="rf-po out">Missed</span>';
  }
  const lastDone = () => Math.max(...Object.keys(D.championships).map(Number));
  const years = () => D.meta.years_covered.slice().sort((a, b) => a - b);
  const sub = (items, cur, seg, cls) => `<nav class="rf-sub${seg ? ' seg' : ''}${cls ? ' ' + cls : ''}">${items.map(([h, l]) => `<a href="${h}"${h === cur ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  const lum = h => { h = (h || '#888').replace('#', ''); const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };

  /* P-PPR (Settings): adds the pre-2019, non-PPR seasons. Only finishes exist for those years so far,
     so records and all-time stats stay 2019 on; titles and finishes count them. */
  let PPR = false;
  const PRE = () => (PPR && D.pre2019 ? D.pre2019.seasons : []);
  const NP = '<span class="rf-np" title="Non-PPR season, before the league moved to MFL">non-PPR</span>';
  const preName = t => t.franchise ? `<a class="rf-nm" href="#reference/f-${t.franchise}">${esc(t.name)}</a>` : esc(t.name);
  const preRec = fr => { const r = { w: 0, l: 0, t: 0 }; PRE().forEach(x => (x.standings || []).forEach(s => { if (s.franchise === fr) { r.w += s.w; r.l += s.l; r.t += s.t; } })); return r; };
  const preYears = () => PRE().map(x => x.year);
  const preSeason = y => PRE().find(x => x.year === y);
  const preTeam = t => `${t.franchise ? logo(t.franchise) : ''}${t.franchise ? `<a class="rf-nm" href="#reference/f-${t.franchise}">${esc(t.name)}</a>` : esc(t.name)}`;
  const preFin = (fr, k) => PRE().filter(x => x[k].franchise === fr).map(x => x.year);
  const titlesOf = fr => preFin(fr, 'champion').concat(D.franchise_alltime[fr].championships).sort((a, b) => a - b);
  const secondsOf = fr => preFin(fr, 'runnerup').concat(D.franchise_alltime[fr].runnerups).sort((a, b) => a - b);
  const firstYear = () => (PRE().length ? Math.min(...PRE().map(x => x.year)) : 2019);

  function nav(top) {
    return sub([['#reference', 'Home'], ['#reference/franchises', 'Franchises'], ['#reference/seasons', 'Seasons'], ['#reference/records', 'Records'], ['#reference/payroll', 'Payroll'], ['#reference/hof', 'HOF']], top, true, 'pg-nav');
  }
  function head(title, extra = '') {
    const m = D.meta;
    // P-PPR toggle (saved per device; the click is handled in site.js by data-ppr)
    const tog = `<div class="rf-ppr" title="Pre-PPR: add the 2011–2018 non-PPR seasons"><span>P-PPR</span><div class="seg" role="group" aria-label="P-PPR">${['off', 'on'].map(v => `<button type="button" data-ppr="${v}" aria-pressed="${PPR === (v === 'on')}">${v === 'on' ? 'On' : 'Off'}</button>`).join('')}</div></div>`;
    return `<div class="pagehead rf-head"><h1>${title}</h1>${tog}<span class="asof">FBP history ${firstYear()}–${m.current_year}${m.current_week ? ` · ${m.current_year} through week ${m.current_week}` : ''}</span></div>${extra}`;
  }

  /* ---------- home ---------- */
  function pageHome(ppr) {
    const at = Object.entries(D.franchise_alltime);
    // overall regular-season records for the period shown: 2019 on, plus 2011-16 when P-PPR is on
    const rows = at.map(([fr, a]) => { const p = preRec(fr), w = a.w + p.w, l = a.l + p.l, t = a.t + p.t, g = w + l + t;
      return { fr, w, l, t, pct: g ? w / g : 0, titles: titlesOf(fr).length, seconds: secondsOf(fr).length }; })
      .sort((a, b) => b.pct - a.pct || b.titles - a.titles);
    // titles by franchise, plus pre-2019 champions whose team didn't carry into the MFL era (by name)
    const tc = {}; at.forEach(([fr]) => { tc[D.franchises[fr]] = titlesOf(fr).length; });
    PRE().forEach(x => { if (!x.champion.franchise) tc[x.champion.name] = (tc[x.champion.name] || 0) + 1; });
    const titles = Object.entries(tc).sort((a, b) => b[1] - a[1]);
    const most = titles.filter(t => t[1] === titles[0][1]);
    const best = rows[0];
    const hi = D.leaderboards.top_single_game_scores[0];
    const champs = Object.keys(D.championships).sort((a, b) => b - a);
    const ids = Object.keys(D.franchises).sort((a, b) => D.franchises[a].localeCompare(D.franchises[b]));
    return head('Reference') + nav('#reference') +
      (PRE().length ? `<p class="rf-note">P-PPR is on: seasons, titles and finishes include ${firstYear()}–2018 (non-PPR). Game scores and records stay 2019 on; see the blind spots at the bottom.</p>` : '') +
      `<section class="rf-tiles">
        <div class="card rf-tile"><span>Seasons</span><b>${years().length + PRE().length}</b><small>${firstYear()}–${D.meta.current_year}</small></div>
        <div class="card rf-tile${most.length === 1 ? ' lg tm' : ''}"${most.length === 1 ? tileStyle(frByName(most[0][0])) : ''}>${most.length === 1 ? tileLogo(frByName(most[0][0])) : ''}<span>Most titles</span><b>${titles[0][1]}</b><small>${most.map(t => esc(t[0])).join(', ')}</small></div>
        <div class="card rf-tile lg tm"${tileStyle(best.fr)}>${tileLogo(best.fr)}<span>Best all-time win%</span><b>${pct(best.pct)}</b><small>${esc(D.franchises[best.fr])}</small></div>
        <div class="card rf-tile lg tm"${tileStyle(hi.franchise)}>${tileLogo(hi.franchise, hi.year)}<span>Highest score</span><b>${n1(hi.score)}</b><small>${esc(hi.name)}, ${hi.year} wk ${hi.week}</small></div>
      </section>
      <div class="grid2">
        <section><h2 class="sec">Overall records <small>${firstYear()}–${D.meta.current_year}, regular season</small></h2>
          <div class="card tbl-wrap"><table class="tbl rf-t"><thead><tr><th class="lg"><span class="sr">Logo</span></th><th class="t">Team</th><th>W-L-T</th><th>Win%</th><th>Titles</th><th>2nd</th></tr></thead><tbody>
          ${rows.map(r => `<tr>${lgCell(r.fr)}${nameCell(r.fr)}<td>${rec(r.w, r.l, r.t)}</td><td>${pct(r.pct)}</td><td>${r.titles ? '🏆 ' + r.titles : '—'}</td><td>${r.seconds || '—'}</td></tr>`).join('')}
          </tbody></table></div>${PRE().length ? '<p class="rf-foot">Records skip 2017–2018 (not on record). Titles and 2nds count every year.</p>' : ''}</section>
        <section><h2 class="sec">Champions</h2><div class="card rf-champs">
          ${champs.map(cy => { const c = D.championships[cy]; return `<a class="rf-champ" href="#reference/s-${cy}"><span class="yr">${cy}</span>${logo(c.champion, cy) || '<i></i>'}<span class="who"><b>${esc(nm(c.champion, +cy))}</b><small>def. ${esc(nm(c.runnerup, +cy))} · ${esc(c.score)}</small></span></a>`; }).join('')}
          ${PRE().map(x => `<div class="rf-champ"><a class="yr" href="#reference/s-${x.year}">${x.year}</a>${x.champion.franchise ? logo(x.champion.franchise, x.year) : '<i></i>'}<span class="who"><b>${x.champion.franchise ? `<a class="rf-nm" href="#reference/f-${x.champion.franchise}">${esc(x.champion.name)}</a>` : esc(x.champion.name)} ${NP}</b><small>${x.title_game ? `def. ${esc(x.runnerup.name)} · ${esc(x.title_game.score)}` : `2nd ${esc(x.runnerup.name)} · 3rd ${esc(x.third.name)}`}</small></span></div>`).join('')}
        </div></section>
      </div>
      <section><h2 class="sec">Franchises</h2><div class="rf-teams">
        ${ids.map(fr => { const a = D.franchise_alltime[fr]; return `<a class="card rf-team" href="#reference/f-${fr}">${logo(fr)}<span><b>${esc(D.franchises[fr])}</b><small>${rec(a.w, a.l, a.t)}${titlesOf(fr).length ? ` · 🏆 ${titlesOf(fr).length}` : ''}</small></span></a>`; }).join('')}
      </div></section>
      ${blindSpots()}`;
  }

  // what the pre-2019 (P-PPR) history is missing
  function blindSpots() {
    return `<section><h2 class="sec">P-PPR blind spots <small>what we don’t have for 2011–2018</small></h2><div class="card rf-blind"><ul>
      <li><b>2017 and 2018 standings.</b> Only the top three are known; records and finishes for everyone else are missing.</li>
      <li><b>The 2018 title game.</b> No score or lineups.</li>
      <li><b>Points for and against.</b> No season totals for any pre-2019 year, so no PPG, all-play or points tiebreaks.</li>
      <li><b>Weekly games.</b> No regular-season or playoff scores, so no brackets, head-to-head, or single-game and blowout records before 2019.</li>
      <li><b>Auctions and rosters.</b> No player-by-player auction results or rosters before 2019 (rookie drafts started in 2021).</li>
      <li><b>Owners who left.</b> Teams run by owners no longer in the league show by name only, not under a current franchise.</li>
      <li><b>Different scoring.</b> Those seasons were non-PPR with kickers and defenses, so their scores don’t compare with today’s.</li>
    </ul><p class="rf-foot">Have any of this? Send it over and it goes in.</p></div></section>`;
  }

  /* ---------- franchises ---------- */
  // team buttons; pick one to open its page
  const teamSwitch = cur => FBPU.divGrid(Object.keys(D.franchises), id => `<a href="#reference/f-${id}" title="${esc(D.franchises[id])}"${id === cur ? ' aria-current="page"' : ''}>${logo(id) || esc((X.teams[id] || {}).abbr || id)}</a>`,
    { mine: X.myTeam, name: id => D.franchises[id], cls: 'rf-switch' }).replace('<div class="', '<nav aria-label="Franchise" class="').replace(/<\/div>$/, '</nav>');
  function pageFranchises() {
    return head('Franchises') + nav('#reference/franchises') + teamSwitch('') +
      '<p class="rf-note">Pick a team to see its year-by-year history, head-to-head and draft picks. Overall records are on the <a href="#reference">Reference home</a>.</p>';
  }

  function pageFranchise(fr) {
    if (!D.franchises[fr]) return pageFranchises();
    const a = D.franchise_alltime[fr], tm = X.teams[fr] || {};
    let bg = tm.primary || '#555', ac = tm.secondary || '#fff';
    if (lum(bg) > 0.85) [bg, ac] = [ac, bg];
    const fg = lum(bg) > 0.6 ? '#121519' : '#ffffff';
    const seasons = (D.franchise_seasons[fr] || []).slice().sort((x, y) => y.year - x.year);
    const names = [...new Set(seasons.map(s => s.name))].filter(n => n !== D.franchises[fr]);
    const h2h = Object.entries(D.head_to_head[fr] || {}).sort((x, y) => D.franchises[x[0]].localeCompare(D.franchises[y[0]]));
    const ids = Object.keys(D.franchises).sort((x, y) => D.franchises[x].localeCompare(D.franchises[y]));
    return head('Franchises') + nav('#reference/franchises') +
      teamSwitch(fr) + `
      <section class="rf-band" style="background:${bg};color:${fg};border-bottom-color:${ac}">
        ${tm.logo ? `<img src="${tm.logo}" alt="">` : ''}
        <div><h2>${esc(D.franchises[fr])}</h2>
        <p>${(() => { const p = preRec(fr), w = a.w + p.w, l = a.l + p.l, t = a.t + p.t, g = w + l + t; return `${rec(w, l, t)} since ${firstYear()} (${pct(g ? w / g : 0)})`; })()} · ${titlesOf(fr).length ? `🏆 ${titlesOf(fr).join(', ')}` : 'No titles yet'}${secondsOf(fr).length ? ` · 2nd ${secondsOf(fr).join(', ')}` : ''}</p>
        ${moyLine(fr)}
        ${preNote(fr)}
        ${names.length ? `<p class="aka">Also played as ${names.map(esc).join(', ')}</p>` : ''}</div>
      </section>
      <section><h2 class="sec">Year by year</h2>
      <div class="card tbl-wrap"><table class="tbl rf-t"><thead><tr><th>Year</th><th class="t">Team name</th><th title="Place in the regular-season standings">Reg. finish</th><th class="t">Playoffs</th><th>W-L-T</th><th>PF</th><th>PA</th><th>All-play</th></tr></thead><tbody>
      ${seasons.map(s => { const live = s.year === D.meta.current_year && !champOf(s.year); return `<tr><td><a class="rf-nm" href="#reference/s-${s.year}">${s.year}</a></td><td class="t">${esc(s.name)}${isChamp(fr, s.year) ? ' <span class="rf-cup" title="Champion">🏆</span>' : ''}</td><td>${s.rank ? ord(s.rank) + (live ? '*' : '') : '—'}</td><td class="t">${live ? '<span class="rf-po">In progress</span>' : playoffOut(fr, s.year)}</td><td>${rec(s.w, s.l, s.t)}</td><td>${n1(s.pf)}</td><td>${n1(s.pa)}</td><td>${esc(s.all_play || '—')}</td></tr>`; }).join('')}
      ${preRows(fr)}
      </tbody></table></div>${seasons.some(s => s.year === D.meta.current_year && !champOf(s.year)) ? `<p class="rf-foot">* ${D.meta.current_year} is in progress; that’s the current standing.</p>` : ''}
      ${rankChart(fr, seasons)}</section>
      ${allFbp(fr)}
      <section><h2 class="sec">Head-to-head <small>every game, playoffs included</small></h2>
      <div class="card rf-h2h">${h2h.map(([o, r]) => { const g = r.w + r.l + r.t, p = g ? (r.w + r.t / 2) / g : 0; return `<a href="#reference/f-${o}" class="rf-h2hrow">${X.chip(o, { name: D.franchises[o] })}<span class="bar"><i style="width:${(p * 100).toFixed(0)}%"></i></span><b>${rec(r.w, r.l, r.t)}</b></a>`; }).join('')}</div></section>
      ${historyBlock(fr)}`;
  }

  // franchise page: rookie draft or auction history, one at a time, filtered by position and season (headers sort)
  const HX = { tab: 'draft', pos: '', yr: '' };
  try { Object.assign(HX, JSON.parse(localStorage.getItem('fbp-rf-hx') || '{}'), { yr: '' }); } catch (e) {}
  const posOf = p => { const v = String(p.player_pos || '').toUpperCase(); return v === 'DEF' || v === 'DST' ? 'DEF' : v; };
  function historyBlock(fr) {
    const draft = HX.tab !== 'auction';
    const all = draft ? (D.franchise_draft_picks[fr] || []) : ((D.franchise_auction_buys || {})[fr] || []);
    const yrs = [...new Set(all.map(p => +p.year))].sort((a, b) => b - a);
    const poss = ['QB', 'RB', 'WR', 'TE', 'DEF'].filter(k => all.some(p => posOf(p) === k));
    const list = all.filter(p => (!HX.pos || posOf(p) === HX.pos) && (!HX.yr || +p.year === +HX.yr));
    const btn = (k, v, l, on) => `<button type="button" data-rf-hx="${k}:${v}" aria-pressed="${on}">${l}</button>`;
    const ctl = `<div class="rf-hx">
      <div class="seg" role="group" aria-label="Which history">${btn('tab', 'draft', 'Rookie draft', draft)}${btn('tab', 'auction', 'Auction', !draft)}</div>
      <div class="seg rf-hxpos" role="group" aria-label="Position">${btn('pos', '', 'All', !HX.pos)}${poss.map(k => btn('pos', k, k, HX.pos === k)).join('')}</div>
      <select class="rf-hxyr" aria-label="Season"><option value="">All seasons</option>${yrs.map(y => `<option value="${y}"${+HX.yr === y ? ' selected' : ''}>${y}</option>`).join('')}</select></div>`;
    const body = all.length && !list.length ? '<p class="rf-note">Nothing matches.</p>' : draft ? picksTable(list, false) : buysTable(list);
    const n = list.length, spent = list.reduce((a, p) => a + (+(draft ? p.drafted_price : p.price) || 0), 0);
    return `<section><h2 class="sec">${draft ? 'Rookie draft history' : 'Auction history'} <small>${n} ${draft ? (n === 1 ? 'pick' : 'picks') : (n === 1 ? 'player won' : 'players won')}${!draft && n ? ` · $${spent} spent` : ''} · tap a header to sort</small></h2>${ctl}${body}</section>`;
  }
  // auction buys: price, then what each one scored for this team, season by season, until he was gone
  function buysTable(buys) {
    if (!buys.length) return '<p class="rf-note">No auction buys on record.</p>';
    const ys = [...new Set(buys.flatMap(b => (b.team_points_by_season || []).map(x => x.year)))].sort();
    const cell = (b, y) => { if (y < b.year) return '<td></td>'; const s = (b.team_points_by_season || []).find(x => x.year === y);
      return s ? `<td data-v="${s.points}" title="${s.starts} start${s.starts === 1 ? '' : 's'}">${n1(s.points)}</td>` : '<td class="rf-gone" data-v="" title="No longer scoring for this team"></td>'; };
    return `<div class="card tbl-wrap"><table class="tbl rf-t sortable"><thead><tr><th data-sort="num" tabindex="0" data-first="desc">Year</th><th class="t" data-sort="txt" tabindex="0">Player</th><th data-sort="txt" tabindex="0">Pos</th><th data-sort="num" tabindex="0" data-first="desc">$</th>${ys.map(y => `<th data-sort="num" tabindex="0" data-first="desc">${y}</th>`).join('')}<th data-sort="num" tabindex="0" data-first="desc">Starts</th><th data-sort="num" tabindex="0" data-first="desc">Total</th><th data-sort="num" tabindex="0" data-first="desc">Avg</th></tr></thead><tbody>
      ${buys.map(b => { const ss = b.team_points_by_season || [], avg = ss.length ? b.team_total / ss.length : null;
        return `<tr><td>${b.year}</td><td class="t" data-v="${esc(person(b.player_name) || '')}">${esc(person(b.player_name) || 'Player #' + b.player_id)}${b.on_team_now ? '<span class="rf-now">On the roster</span>' : ''}</td><td>${esc(posOf(b))}</td><td data-v="${b.price}">$${b.price}</td>${ys.map(y => cell(b, y)).join('')}<td data-v="${b.starts}">${b.starts}</td><td data-v="${b.team_total}">${n1(b.team_total)}</td><td data-v="${avg == null ? '' : avg}">${n1(avg)}</td></tr>`; }).join('')}
      </tbody></table></div>
      <p class="rf-foot">What each auction buy gave this team: regular-season points for the team in the season he was bought and every season in a row after it that he still scored for the team, until he was let go or bought again (bench and taxi included from 2021; 2019 and 2020 have starters only). Hover a season for his starts.</p>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-rf-hx]'); if (!b) return;
    const [k, v] = b.dataset.rfHx.split(':'); HX[k] = v; if (k === 'tab') { HX.pos = ''; HX.yr = ''; }
    try { localStorage.setItem('fbp-rf-hx', JSON.stringify({ tab: HX.tab, pos: HX.pos })); } catch (err) {}
    const y = window.scrollY; X.rerender(); window.scrollTo(0, y);
  });
  document.addEventListener('change', e => {
    if (!(e.target.matches && e.target.matches('.rf-hxyr'))) return;
    HX.yr = e.target.value; const y = window.scrollY; X.rerender(); window.scrollTo(0, y);
  });

  // Manager of the Year seasons (data/awards/all-fbp.json managers), under the franchise's record and titles
  function moyLine(fr) {
    if (!AF) { loadAF(X.rerender); return ''; }
    const L = (AF.managers || {})[fr] || [];
    return L.length ? `<p class="rf-moy">Manager of the Year ${L.map(m => `${esc(m.year)} <small>(${esc(m.rec)})</small>`).join(', ')}</p>` : '';
  }
  // All-FBP players who earned it with this team: most 1st Teams first, then 2nd Teams, then points
  function allFbp(fr) {
    const head = `<h2 class="sec">All-FBP players <small>starter points for this team in their All-FBP seasons</small></h2>`;
    if (!AF) { loadAF(X.rerender); return `<section>${head}<p class="loading">Loading…</p></section>`; }
    if (AF.failed) return '';
    const rows = AF.franchises[fr] || [];
    const span = AF.seasons && AF.seasons.length ? `${AF.seasons[0]}–${AF.seasons[AF.seasons.length - 1]}` : '';
    if (!rows.length) return `<section>${head}<p class="rf-note">No All-FBP players with this team${span ? ' in ' + span : ''} yet.</p></section>`;
    const m = window.FBP && FBP.media;
    const ph = r => {
      const src = r.pos === 'DEF' ? (m ? m.nflLogo(r.nfl) : '') : (r.espn && m ? m.headshot(r.espn) : '');
      const fb = (X.teams[fr] || {}).logo || '';
      const ring = r.pos !== 'DEF' && src ? FBPU.tc(fr) : '';
      return `<span class="aw-ph sm${r.pos === 'DEF' ? ' def' : ''}${ring ? ' tcr' : ''}${r.pos !== 'DEF' && src ? FBPU.ovc(r.id) : ''}"${ring ? ` style="${ring.trim()}"` : ''}>${src ? `<img src="${src}" alt="" loading="lazy" onerror="this.onerror=null;${fb ? `this.src='${fb}';this.parentNode.classList.add('fb')` : 'this.remove()'}">` : (fb ? `<img src="${fb}" alt="" class="fbimg">` : '')}${r.champs ? `<span class="aw-trophy" role="img" aria-label="Champion" title="Won the title with this team in an All-FBP season">🏆</span>` : ''}</span>`;
    };
    const yr = y => `<span class="rf-afy t${y.tier}"${y.tier === 3 ? ` title="All-FBP Rookie Team · ${n1(y.pts)} pts${y.pick ? ' · ' + (y.pick === 'Undrafted' ? 'undrafted' : 'drafted ' + y.pick) : ''}"` : y.champ || y.mvp ? ` title="${[y.mvp ? 'FBP MVP' : '', y.champ ? 'won the title' : ''].filter(Boolean).join(', ')} that season"` : ''}>${y.year} · ${y.tier === 1 ? '1st' : y.tier === 2 ? '2nd' : 'Rookie'}${y.mvp ? ' · MVP' : ''}${y.champ ? ' 🏆' : ''}</span>`;
    const tally = r => [r.mvps ? `${r.mvps}× MVP` : '', r.first ? `${r.first}× 1st Team` : '', r.second ? `${r.second}× 2nd Team` : '', r.rookie ? 'Rookie Team' : ''].filter(Boolean).map(t => `<span>${t}</span>`).join('');
    return `<section>${head}<div class="card rf-af">${rows.map(r => `<div class="rf-afrow">${ph(r)}
      <div class="rf-afmain"><span class="rf-afnm"><b>${esc(r.name)}</b> <span class="pos ${r.pos}">${esc(r.pos)}</span></span><span class="rf-aftally">${tally(r)}</span>
        <span class="rf-afyears">${r.years.map(yr).join('')}</span></div>
      <div class="rf-afnum">${r.starts ? `<span><b>${n1(r.pts)}</b>pts</span><span><b>${n1(r.ppg)}</b>per start</span>` : ''}</div></div>`).join('')}</div>
      <p class="rf-foot">All-FBP teams start with ${esc(AF.seasons ? AF.seasons[0] : '')}. A player is listed with the team he scored the most starter points for that season. 🏆 = won the title with this team that season. MVP = FBP MVP that season. Rookie = All-FBP Rookie Team (every point counts), back to 2019.</p></section>`;
  }

  // regular-season finish by year: 1st at the top, the playoff cut marked, title years ringed in gold.
  // With P-PPR on, 2011-16 are added, ranked by win-loss record (ties keep the old final order).
  function preFinishes(fr) {
    return PRE().filter(x => x.standings && x.standings.some(r => r.franchise === fr)).map(x => {
      const pc = r => { const g = r.w + r.l + r.t; return g ? (r.w + r.t / 2) / g : 0; };
      const order = x.standings.slice().sort((a, b) => pc(b) - pc(a) || a.place - b.place);
      const me = order.find(r => r.franchise === fr);
      return { year: x.year, rank: order.indexOf(me) + 1, w: me.w, l: me.l, t: me.t, pre: true, champ: x.champion.franchise === fr, teams: order.length };
    }).sort((a, b) => a.year - b.year);
  }
  function rankChart(fr, seasons) {
    const pre = preFinishes(fr);
    const pts = pre.concat(seasons.filter(s => s.rank).map(s => ({ year: s.year, rank: s.rank, w: s.w, l: s.l, t: s.t, champ: isChamp(fr, s.year) })))
      .sort((a, b) => a.year - b.year);
    if (pts.length < 2) return '';
    const n = Math.max(12, ...pts.map(s => s.rank));
    const W = window.innerWidth > 900 ? 900 : 480, H = 210, L = 36, R = 10, T = 18, B = 26;   // wider drawing on desktop keeps text the same size
    const y0 = pts[0].year, y1 = pts[pts.length - 1].year;
    const x = yr => L + (W - L - R) * (y1 === y0 ? 0.5 : (yr - y0) / (y1 - y0));   // by year, so missing seasons leave a gap
    const y = r => T + (H - T - B) * (r - 1) / (n - 1);
    const b = D.playoff_brackets[String(D.meta.current_year - 1)] || Object.values(D.playoff_brackets).slice(-1)[0] || {};
    const cut = ((b.byes || []).length + 2 * (b.round1_games || []).length) || 6;   // teams that make the playoffs now
    // line color: the team color that reads on the page (darker one on light, lighter one on dark)
    const tm = X.teams[fr] || {}, cs = [tm.primary, tm.secondary].filter(Boolean);
    const dark = cs.slice().sort((a, b) => lum(a) - lum(b))[0] || '#555', light = cs.slice().sort((a, b) => lum(b) - lum(a))[0] || '#ccc';
    const onLight = lum(dark) < 0.55 ? dark : '#3b4654', onDark = lum(light) > 0.35 ? light : '#c9d2dc';
    const live = s => s.year === D.meta.current_year && !champOf(s.year);
    const xy = s => `${x(s.year).toFixed(1)},${y(s.rank).toFixed(1)}`;
    // line pieces: consecutive years only; non-PPR and in-progress pieces drawn dashed
    const segs = [];
    pts.forEach((s, i) => { const p = pts[i - 1]; if (p && s.year - p.year === 1) segs.push(`<line class="ln${s.pre ? ' pre' : ''}${live(s) ? ' live' : ''}" x1="${x(p.year)}" y1="${y(p.rank)}" x2="${x(s.year)}" y2="${y(s.rank)}"/>`); });
    const grid = [1, cut, n].map(r => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}"/><text class="ax" x="${L - 8}" y="${y(r) + 4}" text-anchor="end">${ord(r)}</text>`).join('');
    const cutY = (y(cut) + y(cut + 1)) / 2;
    const short = pts.length > 8 || (y1 - y0) > 8;
    const dots = pts.map(s => {
      const tip = `${s.year}: ${ord(s.rank)}${s.pre ? ' by record' : ''}${live(s) ? ' so far' : ''} · ${rec(s.w, s.l, s.t)}${s.champ ? ' · Champion' : ''}${s.pre ? ' · non-PPR' : ''}`;
      const tw = Math.max(164, tip.length * 6.6), tx = Math.min(Math.max(x(s.year), L + tw / 2), W - R - tw / 2), ty = y(s.rank) < T + 40 ? y(s.rank) + 30 : y(s.rank) - 16;
      return `<g class="pt${live(s) ? ' live' : ''}${s.pre ? ' pre' : ''}" tabindex="0" aria-label="${esc(tip)}">
        <circle class="hit" cx="${x(s.year)}" cy="${y(s.rank)}" r="16"/>${s.champ ? `<circle class="ring" cx="${x(s.year)}" cy="${y(s.rank)}" r="9"/>` : ''}
        <circle class="dot" cx="${x(s.year)}" cy="${y(s.rank)}" r="5.5"/>
        <text class="yr" x="${x(s.year)}" y="${H - 8}" text-anchor="middle">${short ? "'" + String(s.year).slice(2) : s.year}</text>
        <g class="tip"><rect x="${tx - tw / 2}" y="${ty - 15}" width="${tw}" height="22" rx="5"/><text x="${tx}" y="${ty}" text-anchor="middle">${esc(tip)}</text></g></g>`;
    }).join('');
    return `<figure class="card rf-rank" style="--rk-l:${onLight};--rk-d:${onDark}" aria-label="Regular-season finish by year">
      <figcaption>Regular-season finish <small>1st at the top · dashed line = playoff cut · gold ring = champion · tap a point for the record</small></figcaption>
      <svg viewBox="0 0 ${W} ${H}">
        ${grid}
        <line class="cut" x1="${L}" x2="${W - R}" y1="${cutY}" y2="${cutY}"/>
        ${segs.join('')}
        ${dots}
      </svg>
      ${pre.length ? `<p class="rf-rknote">P-PPR years (${pre[0].year}–${pre[pre.length - 1].year}, gray) are estimates: ranked by win-loss record from final standings that included the playoffs, so ties may be off. No standings exist for 2017–18.</p>` : ''}
    </figure>`;
  }

  function preRows(fr) {
    return PRE().map(x => {
      const s = (x.standings || []).find(r => r.franchise === fr);
      const k = ['champion', 'runnerup', 'third'].find(k => x[k].franchise === fr);
      if (!s && !k) return '';
      const po = k === 'champion' ? '<span class="rf-po champ">Champion</span>' : k === 'runnerup' ? '<span class="rf-po final">Lost final</span>' : k === 'third' ? '<span class="rf-po">3rd place</span>' : '—';
      return `<tr class="rf-pre"><td><a class="rf-nm" href="#reference/s-${x.year}">${x.year}</a></td><td class="t">${esc((s || x[k]).name)}${k === 'champion' ? ' <span class="rf-cup" title="Champion">🏆</span>' : ''} ${NP}</td><td>—</td><td class="t">${po}</td><td>${s ? rec(s.w, s.l, s.t) : '—'}</td><td>—</td><td>—</td><td>—</td></tr>`;
    }).join('');
  }
  function preNote(fr) {
    const f = PRE().flatMap(x => ['champion', 'runnerup', 'third'].filter(k => x[k].franchise === fr).map(k => `${x.year} ${k === 'champion' ? 'champion' : k === 'runnerup' ? '2nd' : '3rd'}${x[k].name !== D.franchises[fr] ? ` (as ${esc(x[k].name)})` : ''}`));
    return f.length ? `<p class="aka">Before 2019 (non-PPR): ${f.join(', ')}</p>` : '';
  }

  /* rookie picks with fantasy points by season */
  function picksTable(picks, byFranchise, year) {
    if (!picks.length) return `<p class="rf-note">${byFranchise ? 'Round-based rookie drafts started in 2021; earlier rookies came through the startup auctions.' : 'No rookie picks on record.'}</p>`;
    const ys = [...new Set(picks.flatMap(p => (p.points_by_season || []).map(x => x.year)))].sort();
    // franchise pages: only what the pick gave the team that drafted him (scripts/pick_tenure.py);
    // season draft classes: the player's whole career
    const mine = !byFranchise && picks.some(p => p.team_points_by_season);
    const moved = !mine && picks.some(p => p.kept_by_drafting_team === false);
    const cur = D.meta.current_year;
    const teamSeason = (p, y) => (p.team_points_by_season || []).find(x => x.year === y);
    const HOW = { 'traded': s => `Traded · ${s.year} wk ${s.week}`, 'cut-in-season': s => `Cut in-season · ${s.year} wk ${s.week}`,
      'cut-offseason': s => `Cut before the ${s.year} season`, 'cut-keeper': s => `Cut on keeper day · ${s.year}`,
      'contract-ended': s => `Rookie deal ended · ${s.year - 1}` };
    const leftTag = p => {
      if (!mine || !p.stint) return '';
      const s = p.stint, f = HOW[s.reason];
      return `<span class="rf-left rf-${s.reason}" title="Left the team that drafted him">${f ? f(s) : 'Left'}</span>`;
    };
    const cell = (p, y, yr) => {
      if (y < yr) return '<td></td>';
      if (mine) {
        const s = teamSeason(p, y);
        if (!s) return '<td class="rf-gone" data-v="" title="Gone: no longer on his rookie deal with this team"></td>';
        return `<td data-v="${s.points}"${s.status === 'left' ? ' class="rf-part" title="Left during this season; points before he left"' : ''}>${n1(s.points)}</td>`;
      }
      const s = (p.points_by_season || []).find(x => x.year === y);
      return `<td data-v="${s && s.points != null ? s.points : ''}">${s && s.points != null ? n1(s.points) : '—'}</td>`;
    };
    const totals = p => {
      if (!mine) return [p.total_points, p.avg_points_per_season];
      const ss = (p.team_points_by_season || []).filter(x => ys.includes(x.year));
      if (!ss.length) return [null, null];
      const t = ss.reduce((a, x) => a + x.points, 0);
      return [t, t / ss.length];
    };
    return `<div class="card tbl-wrap"><table class="tbl rf-t sortable"><thead><tr>${byFranchise ? '' : '<th data-sort="num" tabindex="0" data-first="desc">Year</th>'}<th data-sort="num" tabindex="0">Pick</th>${byFranchise ? '<th class="lg"><span class="sr">Logo</span></th>' : ''}<th class="t" data-sort="txt" tabindex="0">Player</th><th data-sort="txt" tabindex="0">Pos</th><th data-sort="num" tabindex="0" data-first="desc">$</th>${ys.map(y => `<th data-sort="num" tabindex="0" data-first="desc">${y}</th>`).join('')}${ys.length ? '<th data-sort="num" tabindex="0" data-first="desc">Total</th><th data-sort="num" tabindex="0" data-first="desc">Avg</th>' : ''}</tr></thead><tbody>
      ${picks.map(p => { const yr = p.year || year, [tot, avg] = totals(p); return `<tr>${byFranchise ? '' : `<td>${yr}</td>`}<td data-v="${+p.round * 100 + +p.pick}">${+p.round}.${String(+p.pick).padStart(2, '0')}</td>${byFranchise ? lgCell(p.franchise) : ''}<td class="t" data-v="${esc(person(p.player_name) || '')}">${esc(person(p.player_name) || 'Player #' + p.player_id)}${byFranchise ? `<small class="rf-by">${esc(nm(p.franchise, yr))}</small>` : ''}${leftTag(p)}</td><td>${esc(p.player_pos || '')}</td><td data-v="${p.drafted_price != null ? p.drafted_price : ''}">${p.drafted_price != null ? '$' + p.drafted_price + (moved && p.kept_by_drafting_team === false ? '†' : '') : '—'}</td>${ys.map(y => cell(p, y, yr)).join('')}${ys.length ? `<td data-v="${tot == null ? '' : tot}">${n1(tot)}</td><td data-v="${avg == null ? '' : avg}">${n1(avg)}</td>` : ''}</tr>`; }).join('')}
      </tbody></table></div>${!ys.length && picks.length ? '<p class="rf-foot">Points by season fill in once the season is done.</p>' : ''}${mine ? '<p class="rf-foot">What each pick gave this team on his rookie deal: every regular-season point while he was here (starting, bench or taxi squad), up to when he was traded, cut or not kept. A later return to the team doesn\'t count. Shaded = gone; <span class="rf-part">underlined</span> = left that season. Avg is per season on the team.</p>' : ''}${moved ? '<p class="rf-foot">† Left the drafting team before the end of his rookie season (traded or dropped), so later points may be for another team.</p>' : ''}`;
  }


  /* ---------- seasons ---------- */
  function pageSeasons() {
    return head('Seasons') + nav('#reference/seasons') + `<section class="rf-seasons">${years().reverse().map(y => {
      const c = champOf(y);
      return `<a class="card rf-season" href="#reference/s-${y}"><b>${y}</b>${c ? `${X.chip(c.champion, { name: nm(c.champion, y) })}<small>def. ${esc(nm(c.runnerup, y))} ${esc(c.score)}</small>` : `<small>In progress${y === D.meta.current_year && D.meta.current_week ? ` · through week ${D.meta.current_week}` : ''}</small>`}</a>`;
    }).join('')}${PRE().map(x => `<a class="card rf-season pre" href="#reference/s-${x.year}"><b>${x.year} ${NP}</b><span class="rf-pre1">🏆 ${x.champion.franchise ? logo(x.champion.franchise, x.year) : ''}${esc(x.champion.name)}</span><small>${x.title_game ? `def. ${esc(x.runnerup.name)} ${esc(x.title_game.score)}` : `2nd ${esc(x.runnerup.name)} · 3rd ${esc(x.third.name)}`}</small></a>`).join('')}</section>`;
  }

  function game(g, y, lbl) {
    const fin = g.scoreA != null && g.scoreA !== '';
    const aw = fin && +g.scoreA > +g.scoreB, bw = fin && +g.scoreB > +g.scoreA;
    const row = (fr, sc, w) => `<div class="row${w ? ' win' : ''}">${tl(fr, y)}<span class="meta">${fin ? n1(sc) : ''}</span></div>`;
    return `<div class="game">${lbl ? `<div class="lbl">${lbl}</div>` : ''}${row(g.franchiseA, g.scoreA, aw)}${row(g.franchiseB, g.scoreB, bw)}</div>`;
  }

  function yearNav(y, mid) {
    const ys = preYears().concat(years()).sort((a, b) => a - b), i = ys.indexOf(y);
    return `<div class="rf-yrnav">${i > 0 ? `<a href="#reference/s-${ys[i - 1]}">← ${ys[i - 1]}</a>` : '<span></span>'}<h2>${y}${mid}</h2>${i < ys.length - 1 ? `<a href="#reference/s-${ys[i + 1]}">${ys[i + 1]} →</a>` : '<span></span>'}</div>`;
  }
  // a non-PPR season: standings (2011-16), title-game box score (2011-17), or just the top three
  function pagePre(x) {
    const y = x.year, c = x.champion;
    const tm = (t, extra = '') => `${t.franchise ? `<a class="rf-nm" href="#reference/f-${t.franchise}">${esc(t.name)}</a>` : esc(t.name)}${extra}<small class="rf-by">${esc(t.owner)}</small>`;
    const side = (o, win) => `<div class="card rf-box${win ? ' win' : ''}"><div class="rf-boxh">${o.franchise ? logo(o.franchise, y) : ''}<span>${tm(o)}</span><b>${n1(o.score)}</b></div>
      <table class="tbl rf-t"><tbody>${o.lineup.map(p => `<tr><td class="rf-pos"><span class="pos ${esc(p.pos).replace('/', '')}">${esc(p.pos)}</span></td><td class="t">${esc(p.player)}<small class="rf-by">${esc(p.nfl)} ${esc(p.opp)} · ${esc(p.result)}</small></td><td>${n1(p.pts)}</td></tr>`).join('')}</tbody></table></div>`;
    const top3 = ['champion', 'runnerup', 'third'].map((k, i) => `<div class="rf-top3row"><span class="n">${i + 1}</span>${x[k].franchise ? logo(x[k].franchise, y) : '<i></i>'}<span>${tm(x[k])}</span></div>`).join('');
    return head('Seasons') + nav('#reference/seasons') +
      yearNav(y, `<span class="ch" title="${esc(c.name)}, champions">${c.franchise ? logo(c.franchise, y) : esc(c.name)}🏆</span>${NP}`) +
      (x.standings ? `<section><h2 class="sec">Final standings <small>non-PPR · finish includes the playoffs</small></h2>
        <div class="card tbl-wrap rf-pre-st"><table class="tbl rf-t"><thead><tr><th>#</th><th class="lg"><span class="sr">Logo</span></th><th class="t">Team</th><th>W-L-T</th></tr></thead><tbody>
        ${x.standings.map(s => `<tr><td>${s.place}</td><td class="lg">${s.franchise ? logo(s.franchise, y) : ''}</td><td class="t">${tm(s, s.place === 1 ? ' <span class="rf-badge gold">🏆</span>' : s.place === 2 ? '<span class="rf-badge">2nd</span>' : '')}</td><td>${rec(s.w, s.l, s.t)}</td></tr>`).join('')}
        </tbody></table></div></section>`
        : `<section><h2 class="sec">Top three</h2><div class="card rf-top3">${top3}</div><p class="rf-foot">Full standings for ${y} aren’t on record.</p></section>`) +
      (x.title_game ? `<section><h2 class="sec">Championship <small>${esc(x.title_game.score)}</small></h2><div class="rf-boxes">${side(x.title_game.winner, true)}${side(x.title_game.loser, false)}</div></section>`
        : `<section><h2 class="sec">Championship</h2><p class="rf-note">No score or lineups on record for the ${y} title game.</p></section>`);
  }

  function pageSeason(y, tab, wk) {
    if (preSeason(y)) return pagePre(preSeason(y));
    const ys = years(); if (!ys.includes(y)) return pageSeasons();
    const i = ys.indexOf(y), c = champOf(y), br = D.playoff_brackets[y] || D.playoff_brackets[String(y)];
    const rows = Object.keys(D.franchises).map(fr => { const s = (D.franchise_seasons[fr] || []).find(x => x.year === y); return s && Object.assign({ fr }, s); }).filter(Boolean).sort((a, b) => a.rank - b.rank);
    const live = y === D.meta.current_year && !c;
    tab = tab || 'results';
    const base = `#reference/s-${y}`;
    let body;
    if (tab === 'draft') body = picksTable((D.draft_classes[y] || D.draft_classes[String(y)] || []), true, y);
    else if (tab === 'auction') body = auctionTable(y);
    else body = resultsHtml(y, wk);
    return head('Seasons') + nav('#reference/seasons') +
      yearNav(y, c ? `<span class="ch" title="${esc(nm(c.champion, y))}, champions">${logo(c.champion, y) || esc(nm(c.champion, y))}🏆</span>` : live ? '<small>in progress</small>' : '') + `
      <section><h2 class="sec">${live ? 'Standings' : 'Final standings'}${live && D.meta.current_week ? ` <small>through week ${D.meta.current_week}</small>` : ''}</h2>
        <div class="card tbl-wrap"><table class="tbl rf-t"><thead><tr><th>#</th><th class="lg"><span class="sr">Logo</span></th><th class="t">Team</th><th>W-L-T</th><th>PF</th><th>PA</th><th>All-play</th></tr></thead><tbody>
        ${rows.map(s => `<tr><td>${s.rank || '—'}</td>${lgCell(s.fr, y)}<td class="t"><a class="rf-nm" href="#reference/f-${s.fr}">${esc(s.name)}</a>${badge(s.fr, y)}</td><td>${rec(s.w, s.l, s.t)}</td><td>${n1(s.pf)}</td><td>${n1(s.pa)}</td><td>${esc(s.all_play || '—')}</td></tr>`).join('')}
        </tbody></table></div></section>
      <section><h2 class="sec">Playoffs</h2>${br ? `<div class="card bracket rf-bracket">
        <div class="round"><h3>Round 1 · week ${br.round1_week}</h3>${br.round1_games.map(g => game(g, y)).join('')}<p class="rf-foot">Byes: ${br.byes.map(b => esc(nm(b, y))).join(', ')}</p></div>
        <div class="round"><h3>Semifinals · week ${br.semi_week}</h3>${br.semifinal_games.length ? br.semifinal_games.map(g => game(g, y)).join('') : '<p class="rf-foot">To be played.</p>'}</div>
        <div class="round"><h3>Championship · week ${br.championship_week}</h3>${br.championship_game ? game(br.championship_game, y) : '<p class="rf-foot">To be played.</p>'}</div>
      </div>` : `<div class="card rf-pad"><p class="rf-note">${live ? 'The bracket fills in here once the playoffs start. The live picture is on <a href="#now/playoffs">League Now · Playoff Picture</a>.' : 'No bracket on record for this season.'}</p></div>`}</section>
      <section>${sub([[base, 'Weekly results'], [base + '/draft', 'Rookie draft'], [base + '/auction', 'Auction']], tab === 'results' ? base : base + '/' + tab, true)}<div class="rf-body">${body}</div></section>`;
  }

  function resultsHtml(y, wk) {
    const gs = (D.schedules_by_year[y] || D.schedules_by_year[String(y)] || []);
    const weeks = [...new Set(gs.map(g => +g.week))].sort((a, b) => a - b);
    const played = weeks.filter(w => gs.some(g => +g.week === w && g.scoreA !== ''));
    if (!played.length) return '<p class="rf-note">No games played yet.</p>';
    const w = weeks.includes(wk) ? wk : played[played.length - 1];
    const po = (D.playoff_weeks_by_year[y] || D.playoff_weeks_by_year[String(y)] || [99])[0];
    const these = gs.filter(g => +g.week === w);
    return `<nav class="rf-weeks" aria-label="Week">${weeks.map(n => `<a href="#reference/s-${y}/results/${n}"${n === w ? ' aria-current="page"' : ''}${played.includes(n) ? '' : ' class="dim"'}>${n >= po ? 'P' + (n - po + 1) : n}</a>`).join('')}</nav>
      <h3 class="rf-wkh">Week ${w}${w >= po ? ' · playoffs and consolation' : ''}</h3>
      <div class="rf-games">${these.map(g => game(g, y)).join('')}</div>`;
  }

  function auctionTable(y) {
    const list = D.auction_results[y] || D.auction_results[String(y)] || [];
    if (!list.length) return '<p class="rf-note">No auction on record for this season.</p>';
    if (!AB) loadAB(X.rerender);
    const B = AB ? bidsFor(y) : null;
    const total = list.reduce((s, p) => s + (p.price || 0), 0);
    const team = fr => `<span class="ab-tm">${logo(fr, y)}<span>${esc(nm(fr, y))}</span></span>`;
    const detail = (p, b) => {
      if (!b) return `<p class="ab-note">${B ? 'No bid log for this player.' : 'Loading bids…'}</p>`;
      if (b.n <= 1) return `<p class="ab-note">Nominated by ${esc(nm(b.nom, y))} at $${b.bids[0].v}. Nobody else bid.</p>`;
      const rows = b.bids.slice().reverse();   // winning bid first, then the five before it
      return `<ol class="ab-bids">${rows.map((x, i) => `<li${i === 0 ? ' class="win"' : ''}><b>$${x.v}</b>${team(x.fr)}${i === 0 ? '<span class="ab-w">Won</span>' : ''}</li>`).join('')}</ol>
        <p class="ab-note">${b.n} bids · nominated by ${esc(nm(b.nom, y))}${b.n > 6 ? ` · showing the last ${rows.length}` : ''}</p>`;
    };
    return `<p class="rf-foot" style="margin:0 0 8px">${list.length} players won · $${total} spent · $${(total / list.length).toFixed(2)} average · tap a player for the bidding</p>
      <div class="card tbl-wrap"><table class="tbl rf-t ab-t"><thead><tr><th>#</th><th class="lg"><span class="sr">Logo</span></th><th class="t">Player</th><th>Pos</th><th>$</th></tr></thead><tbody>
      ${list.map((p, i) => { const b = B && (B[`${p.player_id}|${p.franchise}|${p.price}`] || B[p.player_id]);
        return `<tr data-ab tabindex="0" role="button" aria-expanded="false"><td>${i + 1}</td>${lgCell(p.franchise, y)}<td class="t">${esc(person(p.player_name) || 'Player #' + p.player_id)}<small class="rf-by">${esc(nm(p.franchise, y))}</small></td><td>${esc(p.player_pos || '')}</td><td class="ab-pr">$${p.price != null ? p.price : '—'}<i class="car" aria-hidden="true"></i></td></tr>
        <tr class="ab-det" hidden><td colspan="5">${detail(p, b)}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }

  /* ---------- records ---------- */
  const BOARDS = [['career', 'Career PPG'], ['season', 'Season PPG'], ['playoff', 'Playoff PPG'], ['games', 'Single games'], ['margins', 'Blowouts &amp; nail&#8209;biters'], ['stretch', 'Two&#8209;game stretches'], ['players', 'Player careers']];
  // player careers and best player games, starts only (data/career-records.json, built by scripts/career_records.py)
  let CR = null, crLoading = false;
  const loadCR = rerender => {
    if (CR || crLoading) return; crLoading = true;
    FBPU.json('data/career-records.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { CR = d; rerender(); }).catch(() => { CR = { failed: true }; rerender(); });
  };
  const crFace = p => { if (p.pos === 'DEF') return FBPU.defFace(p.name); const m = window.FBP && FBP.media, src = p.espn && m ? m.headshot(p.espn) : '';
    return src ? `<img class="py-face${FBPU.ovc(p.id)}" src="${src}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<i class="py-face"></i>'; };
  const crName = p => p.pos !== 'DEF' && p.id ? `<a class="rf-nm" href="#now/player/${p.id}">${esc(p.name)}</a>` : esc(p.name);
  const crWho = (p, sub2) => `<span class="py-who">${crFace(p)}<span><b>${crName(p)}</b><small>${sub2}</small></span></span>`;
  function crGames() {
    if (!CR) { loadCR(X.rerender); return '<p class="loading">Loading player games…</p>'; }
    if (CR.failed) return '<p class="error">Player games didn’t load.</p>';
    const yw = r => `<a class="rf-nm" href="#reference/s-${r.year}/results/${r.week}">${r.year} wk ${r.week}</a>${r.po ? ' <span class="rf-badge">playoffs</span>' : ''}`;
    const top = `<h2 class="sec">Best player games <small>most points by a starter, ${CR.first}–${CR.last}</small></h2>` + tbl(['#', '!Player', 'lg', 'Pts', '!When', ''],
      CR.games.map((r, i) => `<tr><td>${i + 1}</td><td class="t">${crWho(r, esc(r.pos))}</td>${lgCell(r.fr, r.year)}<td><b>${n1(r.pts)}</b></td><td class="t">${yw(r)}${r.opp ? `<small class="rf-by">vs ${esc(nm(r.opp, r.year))}</small>` : ''}</td><td>${r.r}</td></tr>`));
    const pos = `<h2 class="sec">Best by position</h2><div class="py-pos cr-pos">${Object.entries(CR.gamesByPos).map(([k, L2]) => `<div class="card"><h3>${k}</h3>${L2.map((r, i) =>
      `<div class="cr-pr"><span class="cr-rk">${i + 1}</span><span class="cr-pn">${crName(r)}<small>${r.year} wk ${r.week} · ${esc(nm(r.fr, r.year))}</small></span><b>${n1(r.pts)}</b></div>`).join('')}</div>`).join('')}</div>`;
    return top + '<div style="height:18px"></div>' + pos;
  }
  function crCareers() {
    if (!CR) { loadCR(X.rerender); return '<p class="loading">Loading player careers…</p>'; }
    if (CR.failed) return '<p class="error">Player careers didn’t load.</p>';
    const fmt = (b, v) => b.fmt === 'pct' ? v.toFixed(3).replace(/^0/, '') : b.fmt === 'f1' ? n1(v) : Number(v).toLocaleString();
    const card = b => `<div class="card cr-card"><h3>${esc(b.title)}${b.note ? ` <small>${esc(b.note)}</small>` : ''}</h3><ol class="cr-list">${b.rows.map((r, i) =>
      // photo; then name / position · years · starts (not on Most starts, where it's the number) / his FBP teams' logos
      `<li><span class="cr-rk">${i + 1}</span>${crFace(r)}<span class="cr-tx"><b>${crName(r)}</b><small>${esc(r.pos)} · ${r.yrs[0] === r.yrs[1] ? r.yrs[0] : r.yrs[0] + '–' + String(r.yrs[1]).slice(2)}${b.key === 'starts' ? '' : `<span class="cr-sep"> · </span><span class="cr-st">${r.n} start${r.n === 1 ? '' : 's'}${b.key === 'winpct' && r.rec ? ` · ${r.rec[0]}-${r.rec[1]}${r.rec[2] ? '-' + r.rec[2] : ''}` : ''}</span>`}</small><span class="cr-lgs">${r.teams.slice(0, 4).map(f => `<span class="py-lg" title="${esc(D.franchises[f] || '')}">${logo(f)}</span>`).join('')}</span></span><b class="cr-v">${fmt(b, r.v)}</b></li>`).join('')}</ol></div>`;
    const groups = [...new Set(CR.boards.map(b => b.group))];
    const P = playersBody(), pb = typeof P === 'string' ? { tiles: '', table: P, journey: '' } : P;
    return '<div class="py-page pr-page">' + pb.tiles + `<h2 class="sec">Career leaders <small>FBP starts, regular season, ${CR.first}–${CR.last}</small></h2>` + groups.map(g => `<h3 class="cr-g">${esc(g)}</h3><div class="cr-grid">${CR.boards.filter(b => b.group === g).map(card).join('')}</div>`).join('') +
      `<p class="rf-foot">A start is a week in an FBP starting lineup. Everything counts regular-season starts except Most playoff wins (round 1, semifinals and finals; consolation games don’t count). Wins are his FBP team’s result that week. Points are league scoring. Yards, touchdowns, receptions, interceptions and fumbles are his NFL box score in the weeks he started, from nflverse (CC-BY 4.0). Logos are the FBP teams he started for, most starts first. ${CR.last} counts finished weeks so far.</p>` +
      pb.table + pb.journey + '</div>';
  }
  function tbl(cols, rows) {
    return `<div class="card tbl-wrap"><table class="tbl rf-t"><thead><tr>${cols.map(c => c === 'lg' ? '<th class="lg"><span class="sr">Logo</span></th>' : c[0] === '!' ? `<th class="t">${c.slice(1)}</th>` : `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  function pageRecords(b) {
    const L = D.leaderboards;
    b = BOARDS.some(x => x[0] === b) ? b : 'career';
    const yw = r => `<a class="rf-nm" href="#reference/s-${r.year}/results/${r.week}">${r.year} wk ${r.week}</a>`;
    let body = '';
    if (b === 'career') body = `<h2 class="sec">Career points per game <small>regular season</small></h2>` + tbl(['#', 'lg', '!Franchise', 'PPG', 'GP', 'Points', 'W-L-T'],
      L.career_ppg.map((r, i) => `<tr><td>${i + 1}</td>${lgCell(r.franchise)}${nameCell(r.franchise, null, r.name)}<td><b>${r.ppg.toFixed(2)}</b></td><td>${r.games}</td><td>${n0(r.total_points)}</td><td>${esc(r.record)}</td></tr>`));
    else if (b === 'season') {
      // every team-season, best PPG first; tap a header to sort. This season counts as it goes (marked in progress).
      const rows = L.season_ppg || L.season_ppg_top25 || [];
      const rec = r => r.w == null ? '' : `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
      const pct = r => r.games ? ((r.w + 0.5 * (r.t || 0)) / r.games).toFixed(4) : '';
      body = `<h2 class="sec">Seasons by points per game <small>regular season, every team, ${esc(String(rows.length))} seasons · tap a header to sort</small></h2>
        <div class="card tbl-wrap"><table class="tbl rf-t sortable"><thead><tr>
          <th data-sort="num" tabindex="0">#</th><th class="lg"><span class="sr">Logo</span></th><th class="t" data-sort="txt" tabindex="0">Team</th>
          <th data-sort="num" tabindex="0" data-first="desc">Year</th><th data-sort="num" tabindex="0" data-first="desc" aria-sort="descending">PPG</th>
          <th data-sort="num" tabindex="0" data-first="desc" title="Sorts by win percentage">Record</th><th data-sort="num" tabindex="0" data-first="desc">GP</th><th data-sort="num" tabindex="0" data-first="desc">Points</th>
        </tr></thead><tbody>${rows.map(r => `<tr${r.in_progress ? ' class="rf-live"' : ''}><td>${r.rank}</td>${lgCell(r.franchise, r.year)}<td class="t" data-v="${esc(r.team)}">${r.franchise ? `<a class="rf-nm" href="#reference/f-${r.franchise}">${esc(r.team)}</a>` : esc(r.team)}${r.champion ? ' <span class="rf-badge gold">🏆</span>' : ''}${r.in_progress ? ' <span class="rf-badge">in progress</span>' : ''}</td>
          <td><a class="rf-nm" href="#reference/s-${r.year}">${r.year}</a></td><td><b>${r.ppg.toFixed(2)}</b></td><td data-v="${pct(r)}">${rec(r)}</td><td>${r.games != null ? r.games : parseInt(r.record)}</td><td>${n1(r.total_pts)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    else if (b === 'playoff') body = `<h2 class="sec">Best playoff runs <small>points per game, two playoff games or more</small></h2>` + tbl(['#', 'lg', '!Team', 'Year', 'PPG', 'W-L', 'Points'],
      L.playoff_ppg_top15.map(r => `<tr><td>${r.rank}</td>${lgCell(r.franchise, r.year)}<td class="t">${r.franchise ? `<a class="rf-nm" href="#reference/f-${r.franchise}">${esc(r.team)}</a>` : esc(r.team)}${r.champion ? ' <span class="rf-badge gold">🏆</span>' : ''}</td><td><a class="rf-nm" href="#reference/s-${r.year}">${r.year}</a></td><td><b>${r.ppg.toFixed(2)}</b></td><td>${esc(r.record)}</td><td>${n1(r.total_pts)}</td></tr>`));
    else if (b === 'games') {
      const g = (title, list) => `<h2 class="sec">${title}</h2>` + tbl(['#', 'lg', '!Team', 'Score', 'When', '!Opponent', ''],
        list.map((r, i) => `<tr><td>${i + 1}</td>${lgCell(r.franchise, r.year)}${nameCell(r.franchise, null, r.name)}<td><b>${n1(r.score)}</b></td><td>${yw(r)}</td><td class="t">${esc(r.opp_name)}</td><td>${r.result}</td></tr>`));
      body = g('Highest scores', L.top_single_game_scores) + '<div style="height:18px"></div>' + g('Lowest scores', L.low_single_game_scores) + '<div style="height:18px"></div>' + crGames();
    } else if (b === 'margins') {
      const m = (title, list) => `<h2 class="sec">${title}</h2>` + tbl(['#', 'lg', '!Winner', 'Margin', 'Score', '!Loser', 'When'],
        list.map((r, i) => `<tr><td>${i + 1}</td>${lgCell(r.winner, r.year)}${nameCell(r.winner, null, r.winner_name)}<td><b>${n1(r.margin)}</b></td><td>${n1(r.winner_score)}–${n1(r.loser_score)}</td><td class="t">${esc(r.loser_name)}</td><td>${yw(r)}</td></tr>`));
      body = m('Biggest blowouts', L.biggest_blowouts) + '<div style="height:18px"></div>' + m('Closest finishes', L.closest_games);
    } else if (b === 'players') body = crCareers();
    else body = `<h2 class="sec">Best two-game stretches <small>back-to-back games, any week</small></h2>` + tbl(['#', 'lg', '!Team', 'Total', 'Year', 'Games'],
      L.top_two_game_stretches.map((r, i) => `<tr><td>${i + 1}</td>${lgCell(r.franchise, r.year)}${nameCell(r.franchise, null, r.name)}<td><b>${n1(r.total)}</b></td><td><a class="rf-nm" href="#reference/s-${r.year}">${r.year}</a></td><td>wk ${r.week_a} ${n1(r.score_a)} + wk ${r.week_b} ${n1(r.score_b)}</td></tr>`));
    return head('Records') + nav('#reference/records') + (PRE().length ? '<p class="rf-note">P-PPR is on, but there are no game scores before 2019, so records cover 2019 on. See the blind spots on the Reference home.</p>' : '') + sub(BOARDS.map(([k, l]) => [`#reference/records/${k}`, l]), `#reference/records/${b}`, false, 'rf-grid') + `<section>${body}</section>`;
  }

  /* ---------- payroll (data/payroll.json, built by scripts/payroll.py) ---------- */
  let PAY = null, payLoading = false;
  const loadPay = rerender => {
    if (PAY || payLoading) return; payLoading = true;
    FBPU.json('data/payroll.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { PAY = d; rerender(); }).catch(() => { PAY = { failed: true }; rerender(); });
  };
  function pagePayroll(yr) {
    const top = head('Payroll') + nav('#reference/payroll');
    if (!PAY) { loadPay(X.rerender); return top + '<p class="loading">Loading payroll…</p>'; }
    if (PAY.failed) return top + '<p class="error">Payroll didn’t load.</p>';
    const m = window.FBP && FBP.media;
    const face = p => { if (p.pos === 'DEF') return FBPU.defFace(p.name); const src = p.espn && m ? m.headshot(p.espn) : ''; return src ? `<img class="py-face${FBPU.ovc(p.id)}" src="${src}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<i class="py-face"></i>'; };
    const who = p => `<span class="py-who">${face(p)}<span><b>${esc(p.name)}</b><small>${esc(p.pos)}</small></span></span>`;
    const lg = fr => logo(fr) ? `<span class="py-lg" title="${esc(D.franchises[fr] || '')}">${logo(fr)}</span>` : '';
    const T = PAY.totals, S = PAY.seasons, cur = S[S.length - 1], first = S[0];
    const big = T.biggest;
    const tiles = `<section class="rf-tiles">
      <div class="card rf-tile"><span>Paid to players</span><b>$${T.paid.toLocaleString()}</b><small>${T.contracts.toLocaleString()} contracts since ${PAY.first}</small></div>
      <div class="card rf-tile"><span>Top career earner</span><b>$${PAY.career[0].total}</b><small>${esc(PAY.career[0].name)}, ${PAY.career[0].teams.length} teams</small></div>
      <div class="card rf-tile"><span>Biggest contract</span><b>$${big.sal}</b><small>${esc(big.name)}, ${big.year}</small></div>
      <div class="card rf-tile"><span>Top-12 auction avg</span><b>$${cur.auctionTop12}</b><small>${cur.year} · was $${first.auctionTop12} in ${first.year}</small></div></section>`;
    const career = `<section><h2 class="sec">Career earnings <small>every season's salary added up, ${PAY.first}–${PAY.current}</small></h2>
      <div class="card tbl-wrap"><table class="tbl rf-t py-t"><thead><tr><th>#</th><th class="t">Player</th><th>Earned</th><th class="hide-sm">Seasons</th><th class="t hide-sm">Paid by</th><th class="hide-sm">Peak</th><th title="Starter points per salary dollar, 2021 on">Pts/$</th></tr></thead><tbody>
      ${PAY.career.slice(0, 25).map((p, i) => `<tr><td>${i + 1}</td><td class="t">${who(p)}<span class="py-lgs py-sm">${p.teams.map(lg).join('')}</span></td><td><b>$${p.total}</b></td><td class="hide-sm">${p.seasons}<small class="py-yrs">${p.first}–${String(p.last).slice(2)}</small></td><td class="t hide-sm"><span class="py-lgs">${p.teams.map(lg).join('')}</span></td><td class="hide-sm">$${p.peak}<small class="py-yrs">${p.peakYear}</small></td><td>${p.ptsPerDollar != null ? p.ptsPerDollar.toFixed(1) : '—'}</td></tr>`).join('')}
      </tbody></table></div><p class="rf-foot">Pts/$ = starter points per salary dollar, 2021–${PAY.current - 1} (weekly lineups start in 2021). League average is about 7.8.</p></section>`;
    const P5 = ['RB', 'WR', 'QB', 'TE', 'DEF'];
    const shares = `<section><h2 class="sec">Where the money goes <small>share of all player pay by position</small></h2><div class="card py-share">
      ${S.map(s => `<div class="py-sr"><span class="py-y">${s.year}</span><span class="py-bar">${P5.map(k => s.share[k] ? `<i class="pos-${k}" style="width:${s.share[k]}%" title="${k} ${s.share[k]}%">${s.share[k] >= 9 ? Math.round(s.share[k]) + '%' : ''}</i>` : '').join('')}</span></div>`).join('')}
      <div class="py-key">${P5.map(k => `<span><i class="pos-${k}"></i>${k}</span>`).join('')}</div></div></section>`;
    const Y = S.find(s => s.year === yr) || cur;
    const years = `<nav class="rf-weeks py-years" aria-label="Season">${S.map(s => `<a href="#reference/payroll/${s.year}"${s.year === Y.year ? ' aria-current="page"' : ''}>${s.year}</a>`).join('')}</nav>`;
    const contracts = `<section><h2 class="sec">Biggest contracts <small>${Y.year} · $${Y.total.toLocaleString()} paid · ${Y.over40} deals of $40+</small></h2>${years}
      <div class="card tbl-wrap"><table class="tbl rf-t py-t"><thead><tr><th>#</th><th class="t">Player</th><th class="lg"><span class="sr">Team</span></th><th>Salary</th><th class="t hide-sm">How</th><th>${Y.year >= 2021 ? 'Pts' : ''}</th></tr></thead><tbody>
      ${Y.top.map((p, i) => `<tr><td>${i + 1}</td><td class="t">${who(p)}</td><td class="lg">${logo(p.fr, Y.year)}</td><td><b>$${p.sal}</b></td><td class="t hide-sm">${esc(p.how)}</td><td>${p.pts != null ? n1(p.pts) : '—'}</td></tr>`).join('')}
      </tbody></table></div>${Y.year === PAY.current ? '<p class="rf-foot">Season in progress: starter points so far.</p>' : ''}</section>`;
    const vlist = (title, sub2, list, good) => `<section><h2 class="sec">${title} <small>${sub2}</small></h2><div class="card py-v">
      ${list.slice(0, 8).map(p => `<div class="py-vr">${who(p)}<span class="py-vm"><b class="${good ? 'up' : 'dn'}">${p.per.toFixed(1)}</b><small>pts per $</small></span><span class="py-vd">$${p.sal} · ${n1(p.pts)} pts<small>${p.year} ${lg(p.fr)}</small></span></div>`).join('')}</div></section>`;
    const value = `<div class="py-two">${vlist('Bargains', '$20+ contracts, most starter points per dollar, 2021–' + (PAY.current - 1), PAY.bargains, true)}${vlist('Busts', '$30+ contracts, fewest points per dollar', PAY.busts, false)}</div>`;
    const travel = `<section><h2 class="sec">Most teams paid <small>same player, different paychecks</small></h2><div class="card py-v">
      ${PAY.travelers.map(p => `<div class="py-vr py-tv"><div>${who(p)}<div class="py-tlg">${p.teams.map(lg).join('')}</div></div><span class="py-vd">$${p.total}<small>${p.seasons} seasons</small></span></div>`).join('')}</div></section>`;
    const bypos = `<section><h2 class="sec">Top earners by position</h2><div class="py-pos">${['QB', 'RB', 'WR', 'TE'].map(k => `<div class="card"><h3>${k}</h3>${PAY.byPosition[k].map((p, i) => `<div class="py-pr"><span>${i + 1}. ${esc(p.name)}</span><b>$${p.total}</b></div>`).join('')}</div>`).join('')}</div></section>`;
    const notes = `<p class="rf-foot">How it's counted: a player's pay for a season is his auction price, or the salary he carried (keeper, rookie deal, trade). Waiver claims count only if the contract was kept into the next season (${T.excludedWaivers} left out, worth $${T.excludedDollars.toLocaleString()}; the biggest was ${esc(PAY.biggestWaivers[0].name)} at $${PAY.biggestWaivers[0].sal} in ${PAY.biggestWaivers[0].year}). ${PAY.current} waiver claims wait until next season. Salaries come from season-end rosters, so a kept player cut mid-season isn't counted that year. Records start in ${PAY.first}.</p>`;
    return '<div class="py-page">' + top + tiles + career + shares + contracts + value + travel + bypos + notes + '</div>';
  }

  /* ---------- players (data/player-records.json, built by scripts/player_records.py) ----------
     each player's record as a starter: his team's result in the weeks he was in the starting lineup */
  let PR = null, prLoading = false;
  const loadPR = rerender => {
    if (PR || prLoading) return; prLoading = true;
    FBPU.json('data/player-records.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => {
        const F = d.fields, TF = d.team_fields;
        d.list = d.players.map(a => { const p = {}; F.forEach((k, i) => p[k] = a[i]);
          p.teams = p.teams.map(b => { const t = {}; TF.forEach((k, i) => t[k] = b[i]); t.n = t.w + t.l + t.t; return t; });
          p.n = p.w + p.l + p.t; p.pn = p.pw + p.pl + p.pt;
          p.pct = p.n ? (p.w + p.t / 2) / p.n : null; p.ppg = p.n ? p.pts / p.n : null; return p; });
        PR = d; rerender();
      }).catch(() => { PR = { failed: true }; rerender(); });
  };
  const PR_POS = ['All', 'QB', 'RB', 'WR', 'TE', 'DEF'], PR_MIN = [1, 10, 25, 50];
  let prMin = 25, prPos = 'All', prQ = '';
  const pct3 = v => v == null ? '—' : v.toFixed(3).replace(/^0/, '');
  const yrs = a => a.length === 1 ? String(a[0]) : `${a[0]}–${String(a[a.length - 1]).slice(2)}`;
  function prFilter(root) {
    root = root || document.querySelector('.pr-page'); if (!root) return;
    const q = prQ.trim().toLowerCase(); let shown = 0;
    root.querySelectorAll('tbody tr[data-n]').forEach(tr => {
      const ok = +tr.dataset.st >= (q ? 1 : prMin) && (prPos === 'All' || tr.dataset.pos === prPos) && (!q || tr.dataset.n.includes(q));
      tr.hidden = !ok; if (ok) shown++;
    });
    const c = root.querySelector('.pr-count'); if (c) c.textContent = `${shown} player${shown === 1 ? '' : 's'}`;
    root.querySelectorAll('[data-pr-pos]').forEach(b => b.setAttribute('aria-pressed', b.dataset.prPos === prPos));
    root.querySelectorAll('[data-pr-min]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.prMin === prMin));
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-pr-pos],[data-pr-min]'); if (!b) return;
    if (b.dataset.prPos) prPos = b.dataset.prPos; else prMin = +b.dataset.prMin;
    prFilter();
  });
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.pr-q')) { prQ = e.target.value; prFilter(); } });

  /* ---------- Player Journey: up to three players' paths through FBP, side by side (assets/journey.js) ---------- */
  let jyIds = [];
  try { jyIds = JSON.parse(localStorage.getItem('fbp-journey-ids') || '[]').slice(0, 3); } catch (_) { jyIds = []; }
  const jySave = () => { try { localStorage.setItem('fbp-journey-ids', JSON.stringify(jyIds)); } catch (_) {} };
  const jyFold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, '');
  function journeySec() {
    const J = window.FBPJourney; if (!J) return '';
    const ctx = { teams: X.teams, nameOf: X.nameOf, esc, rerender: X.rerender };
    if (!J.ready()) { J.load(X.rerender); return `<section><h2 class="sec">Player Journey</h2><p class="loading">Loading journeys…</p></section>`; }
    const L = J.list(), by = Object.fromEntries(L.map(p => [p.id, p]));
    jyIds = jyIds.filter(id => by[id]);
    const chips = jyIds.map(id => `<span class="jy-pick">${esc(by[id].n)} <small>${esc(by[id].p || '')}</small><button type="button" data-jy-rm="${id}" aria-label="Remove ${esc(by[id].n)}">✕</button></span>`).join('');
    return `<section class="jy-sec"><h2 class="sec">Player Journey <small>every stop in FBP · add up to three players to see them side by side</small></h2>
      <div class="jy-find">${jyIds.length < 3 ? `<input type="search" class="jy-q" placeholder="Add a player" aria-label="Add a player to the journey" autocomplete="off">` : ''}${chips}${jyIds.length >= 3 ? '<small class="jy-full">Three is the most. Remove one to add another.</small>' : ''}</div>
      ${jyIds.length ? `<div class="card jy-card">${J.html(jyIds, ctx)}</div>` : '<p class="rf-foot">Search for a player to see every team he’s been on, how he got there and how he left.</p>'}</section>`;
  }
  function jyResults(box) {
    const J = window.FBPJourney, q = jyFold(box.querySelector('.jy-q').value.trim());
    let r = box.querySelector('.jy-res'); if (r) r.remove();
    if (q.length < 2 || !J.ready()) return;
    const hits = J.list().filter(p => !jyIds.includes(p.id) && jyFold(p.n).includes(q))
      .sort((a, b) => (jyFold(a.n).startsWith(q) ? 0 : 1) - (jyFold(b.n).startsWith(q) ? 0 : 1) || (b.now ? 1 : 0) - (a.now ? 1 : 0) || a.n.localeCompare(b.n)).slice(0, 8);
    box.insertAdjacentHTML('beforeend', `<div class="jy-res" role="listbox">${hits.length ? hits.map((p, i) => `<button type="button" role="option" data-jy-add="${p.id}"${i === 0 ? ' class="on"' : ''}>${esc(p.n)} <small>${esc(p.p || '')}${p.now ? ' · ' + esc(X.nameOf ? X.nameOf(p.now) : p.now) : ''}</small></button>`).join('') : '<p class="ro-none">No FBP player matches.</p>'}</div>`);
  }
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.jy-q')) jyResults(e.target.closest('.jy-find')); });
  document.addEventListener('keydown', e => {
    if (!e.target.matches || !e.target.matches('.jy-q')) return;
    const box = e.target.closest('.jy-find'), B = [...box.querySelectorAll('[data-jy-add]')], i = B.findIndex(b => b.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!B.length) return; B.forEach(b => b.classList.remove('on')); B[(i + (e.key === 'ArrowDown' ? 1 : -1) + B.length) % B.length].classList.add('on'); }
    else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); B[i].click(); }
    else if (e.key === 'Escape') { const r = box.querySelector('.jy-res'); if (r) r.remove(); }
  });
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('[data-jy-add],[data-jy-rm]'); if (!a) return;
    if (a.dataset.jyAdd) { if (jyIds.length < 3 && !jyIds.includes(a.dataset.jyAdd)) jyIds.push(a.dataset.jyAdd); }
    else jyIds = jyIds.filter(id => id !== a.dataset.jyRm);
    jySave(); const y = window.scrollY; X.rerender(); window.scrollTo(0, y);
    if (a.dataset.jyAdd) setTimeout(() => { const q = document.querySelector('.jy-q'); if (q) q.focus({ preventScroll: true }); }, 0);
  });

  // the old Reference > Players page now lives in Records > Player careers
  function pagePlayers() { return pageRecords('players'); }
  // every player's record as a starter: tiles, the searchable table and Player Journey (Records > Player careers)
  function playersBody() {
    const top = '';
    if (!PR) { loadPR(X.rerender); return '<p class="loading">Loading player records…</p>'; }
    if (PR.failed) return '<p class="error">Player records didn’t load.</p>';
    const m = window.FBP && FBP.media;
    const face = p => { if (p.pos === 'DEF') return FBPU.defFace(p.name); const src = p.espn && m ? m.headshot(p.espn) : ''; return src ? `<img class="py-face${FBPU.ovc(p.id)}" src="${src}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<i class="py-face"></i>'; };
    const L = PR.list, span = `${PR.first}–${PR.last}`;
    // tiles: best and worst win rate with 40+ starts, most starts, most FBP teams
    const q40 = L.filter(p => p.n >= 40), byPct = q40.slice().sort((a, b) => b.pct - a.pct || b.n - a.n);
    const most = L.slice().sort((a, b) => b.n - a.n)[0], trav = L.filter(p => p.pos !== 'DEF').sort((a, b) => b.teams.length - a.teams.length || b.n - a.n)[0];
    const tile = (lbl, big, p, sub2) => `<div class="card rf-tile"><span>${lbl}</span><b>${big}</b><small>${esc(p.name)}, ${sub2}</small></div>`;
    const tiles = `<section class="rf-tiles">
      ${byPct[0] ? tile('Best win rate', pct3(byPct[0].pct), byPct[0], `${rec(byPct[0].w, byPct[0].l, byPct[0].t)} · 40+ starts`) : ''}
      ${byPct.length ? tile('Worst win rate', pct3(byPct[byPct.length - 1].pct), byPct[byPct.length - 1], `${rec(byPct[byPct.length - 1].w, byPct[byPct.length - 1].l, byPct[byPct.length - 1].t)} · 40+ starts`) : ''}
      ${tile('Most starts', most.n, most, rec(most.w, most.l, most.t))}
      ${tile('Most FBP teams', trav.teams.length, trav, `${trav.n} starts · not counting defenses`)}</section>`;
    const tline = t => `<div class="pr-tm">${logo(t.franchise)}<span class="pr-tn"><a class="rf-nm" href="#reference/f-${t.franchise}">${esc(nm(t.franchise, t.years[t.years.length - 1]))}</a><small>${yrs(t.years)} · ${t.n} start${t.n === 1 ? '' : 's'}</small></span><span class="pr-tr"><b>${t.n ? rec(t.w, t.l, t.t) : '—'}</b><small>${t.n ? pct3((t.w + t.t / 2) / t.n) : ''}${t.pw + t.pl + t.pt ? ` · playoffs ${rec(t.pw, t.pl, t.pt)}` : ''}</small></span></div>`;
    const rows = L.filter(p => p.n).sort((a, b) => b.pct - a.pct || b.n - a.n).map(p => `<tr data-n="${esc(p.name.toLowerCase())}" data-pos="${esc(p.pos)}" data-st="${p.n}">
      <td class="t" data-v="${esc(p.name)}"><details class="pr-d"><summary><span class="py-who">${face(p)}<span><b>${esc(p.name)}</b><small>${esc(p.pos)} · ${p.teams.length} team${p.teams.length === 1 ? '' : 's'}</small></span></span><span class="pr-lgs">${p.teams.map(t => `<span class="py-lg" title="${esc(D.franchises[t.franchise] || '')}">${logo(t.franchise)}</span>`).join('')}</span></summary>
        <div class="pr-tms">${p.teams.map(tline).join('')}</div></details></td>
      <td>${p.n}</td><td data-v="${p.pct.toFixed(4)}"><b>${pct3(p.pct)}</b><small class="pr-rsm">${rec(p.w, p.l, p.t)}</small></td><td class="hide-sm" data-v="${p.w}">${rec(p.w, p.l, p.t)}</td>
      <td class="hide-sm">${n1(p.ppg)}</td><td class="hide-sm" data-v="${p.pn ? ((p.pw + p.pt / 2) / p.pn).toFixed(4) : ''}">${p.pn ? rec(p.pw, p.pl, p.pt) : '—'}</td></tr>`).join('');
    const ctl = `<div class="pr-ctl"><input class="pr-q" type="search" placeholder="Find a player" aria-label="Find a player" value="${esc(prQ)}">
      <div class="lv-weeks pr-seg" role="group" aria-label="Position">${PR_POS.map(k => `<button type="button" data-pr-pos="${k}" aria-pressed="${k === prPos}">${k}</button>`).join('')}</div>
      <div class="lv-weeks pr-seg" role="group" aria-label="Minimum starts"><span class="pr-lbl">Starts</span>${PR_MIN.map(k => `<button type="button" data-pr-min="${k}" aria-pressed="${k === prMin}">${k}+</button>`).join('')}</div>
      <span class="pr-count"></span></div>`;
    const table = `<section><h2 class="sec">Record when starting <small>regular season, ${span} · tap a player for his teams · tap a header to sort</small></h2>${ctl}
      <div class="card tbl-wrap"><table class="tbl rf-t py-t pr-t sortable"><thead><tr>
        <th class="t" data-sort="txt" tabindex="0">Player</th><th data-sort="num" tabindex="0" data-first="desc">Starts</th>
        <th data-sort="num" tabindex="0" data-first="desc" aria-sort="descending">Win %</th><th class="hide-sm" data-sort="num" tabindex="0" data-first="desc" title="Sorts by wins">Record</th>
        <th class="hide-sm" data-sort="num" tabindex="0" data-first="desc">PPG</th><th class="hide-sm" data-sort="num" tabindex="0" data-first="desc" title="Playoff record when starting; sorts by playoff win %">Playoffs</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
      <p class="rf-foot">A start is a week in an FBP starting lineup, and the record is his team’s result that week. Playoffs (round 1, semifinals, final) are counted separately; consolation games aren’t counted. ${PR.last} counts finished weeks so far. PPG is his points per start. Searching ignores the starts filter.</p></section>`;
    setTimeout(() => prFilter(), 0);
    return { tiles, table, journey: journeySec() };
  }

  /* ---------- entry ---------- */
  /* ---------- Hall of Fame (data/reference/hall-of-fame.json, picked by the commissioner) ---------- */
  const HOF_CATS = [['player', 'Players', 'The greats who carried FBP rosters.'], ['team', 'Teams', 'Franchise seasons for the ages.'],
    ['game', 'Games', 'The matchups people still bring up.'], ['performance', 'Performances', 'Single-week explosions.'], ['other', 'Moments & more', 'Trades, draft picks, comebacks and lore.']];
  function pageHof() {
    const top = head('Hall of Fame') + nav('#reference/hof');
    const H = D.hall_of_fame || { inductees: [] }, all = H.inductees || [];
    const classes = [...new Set(all.map(x => x.class))].sort((a, b) => b - a);
    const frs = x => x.franchises || (x.franchise ? [x.franchise] : []);
    // a YouTube clip on the card: a thumbnail with a play button; the player (privacy-enhanced, no cookies until it
    // plays) only loads when tapped. A video whose owner blocks embedding still has the YouTube link.
    const vid = x => { const v = x.video && String(x.video.youtube || '').replace(/[^\w-]/g, ''); if (!v) return '';
      const st = +x.video.start || 0;
      return `<div class="hof-vid" data-yt="${v}" data-start="${st}"><button type="button" class="hof-play" aria-label="Play the clip"><img src="https://i.ytimg.com/vi/${v}/hqdefault.jpg" alt="" loading="lazy"><span class="hof-pbtn" aria-hidden="true"></span></button>
        <a class="hof-yt" href="https://youtu.be/${v}${st ? '?t=' + st : ''}" target="_blank" rel="noopener">Watch on YouTube</a></div>`; };
    const card = x => `<article class="card hof-card">${frs(x).length ? `<span class="hof-lg${frs(x).length > 1 ? ' two' : ''}">${frs(x).map(f => logo(f, x.year)).join('')}</span>` : ''}<div>
        <span class="hof-k">Class of ${esc(x.class)}</span>
        <b class="hof-t">${esc(x.title)}</b>${x.subtitle ? `<small class="hof-s">${x.franchise ? `<a href="#reference/f-${x.franchise}">${esc(x.subtitle)}</a>` : x.category === 'game' && x.year && x.week ? `<a href="#reference/s-${x.year}">${esc(x.subtitle)}</a>` : esc(x.subtitle)}</small>` : ''}
        ${x.stat ? `<span class="hof-stat">${esc(x.stat)}</span>` : ''}${x.blurb ? `<p class="hof-b">${esc(x.blurb)}</p>` : ''}${vid(x)}</div></article>`;
    const sections = HOF_CATS.map(([k, label, sub]) => {
      const xs = all.filter(x => (x.category || 'other') === k).sort((a, b) => b.class - a.class || (a.year || 0) - (b.year || 0));
      return `<section class="hof-sec"><h2 class="sec">${label} <small>${sub}</small></h2>${xs.length ? `<div class="hof-grid">${xs.map(card).join('')}</div>` : '<p class="rf-note hof-empty">No inductees yet.</p>'}</section>`;
    }).join('');
    // ideas for the committee, straight from the record book (nothing here is inducted)
    const L = D.leaderboards || {}, champs = Object.keys(D.championships).sort();
    const idea = (t, s) => `<li><b>${t}</b><small>${s}</small></li>`;
    const ideas = `<details class="card hof-ideas"><summary>Ideas for the committee <small>from the record book; nothing here is inducted</small></summary>
      <div class="hof-icols">
        <div><h4>Teams</h4><ul>${(L.season_ppg_top25 || []).slice(0, 5).map(r => idea(`${esc(r.team)} ${r.year}`, `${n1(r.ppg)} points a game${r.champion ? ' · champion' : ''}`)).join('')}</ul></div>
        <div><h4>Games</h4><ul>${champs.map(y => { const c = champOf(y); return c && c.margin != null && c.margin < 5 ? idea(`${y} title game`, `${esc(nm(c.champion, +y))} ${esc(c.score)} over ${esc(nm(c.runnerup, +y))}`) : ''; }).join('')}${(L.closest_games || []).slice(0, 3).map(g => idea(`${g.year} wk ${g.week}`, `${esc(g.winner_name)} ${n1(g.winner_score)}, ${esc(g.loser_name)} ${n1(g.loser_score)}`)).join('')}</ul></div>
        <div><h4>Performances</h4><ul>${(L.top_single_game_scores || []).slice(0, 5).map(g => idea(`${esc(g.name)}, ${n1(g.score)}`, `${g.year} wk ${g.week} vs ${esc(g.opp_name)}`)).join('')}</ul></div>
      </div></details>`;
    // the All-Time FBP team: best single seasons ever, in the All-FBP lineup (scripts/all_time_team.py)
    const AT = D.all_time_team, m = window.FBP && FBP.media;
    const atCard = e => {
      const src = e.pos === 'DEF' ? (m ? m.nflLogo(e.nfl) : '') : (e.espn && m ? m.headshot(e.espn) : '');
      const fb = (X.teams[e.team] || {}).logo || '';
      const nmx = e.pos === 'DEF' ? e.name.split(',').reverse().join(' ').trim() : person(e.name);
      const teams = e.teams && e.teams.length ? e.teams : [e.team];
      // every FBP team he started for that season, in order; a later team tucks slightly over the first
      // photo badges: the team he started the season with, then the team he finished with tucked over it
      const badges = teams.map((fr, i) => { const lg = (X.teams[fr] || {}).logo; return lg ? `<img class="aw-badge" src="${lg}" alt="" loading="lazy" title="${esc(nm(fr, e.year))}" style="right:${(teams.length - 1 - i) * 22 - 6}px;z-index:${i + 1}">` : ''; }).join('');
      const names = teams.length > 1 ? teams.map(fr => `<a href="#reference/f-${fr}">${esc(nm(fr, e.year))}</a>`).join(' → ') : `${logo(teams[0], e.year)}<a href="#reference/f-${teams[0]}">${esc(nm(teams[0], e.year))}</a>`;
      const tags = [e.champ ? `<span class="hof-tag champ" title="Won the ${e.year} FBP title${e.champTeam && teams.length > 1 ? ' with ' + esc(nm(e.champTeam, e.year)) : ''}">🏆 Champion</span>` : '',
        e.mvp ? `<span class="hof-tag mvp" title="Most starter points in ${e.year}">${e.year} MVP</span>` : '',
        e.live ? `<span class="hof-tag live" title="${e.year} is still being played: through week ${e.thruWeek}, and the total can still grow">In progress · thru wk ${e.thruWeek}</span>` : '',
        e.titleMvp ? `<span class="hof-tag tmvp" title="The champion's top scorer in the ${e.year} title game${e.titlePts != null ? ': ' + n1(e.titlePts) + ' points' : ''}">Title game MVP</span>` : ''].join('');
      return `<div class="card aw-card"><span class="aw-slot">${e.slot}</span>
        <span class="aw-ph lg m-diamond${e.pos === 'DEF' ? ' def' : ''}">${src ? `<img src="${src}" alt="" loading="lazy" onerror="this.onerror=null;${fb ? `this.src='${fb}';this.parentNode.classList.add('fb')` : 'this.remove()'}">` : (fb ? `<img src="${fb}" alt="" class="fbimg">` : '')}${badges}<span class="hof-badge" title="Hall of Fame season">HOF</span></span>
        <b class="aw-nm">${esc(nmx)}</b><span class="aw-sub"><span class="pos ${e.pos}">${e.pos}</span> ${esc(e.nfl || '')} · <b>${e.year}</b></span>
        <span class="aw-fbp hof-fbp">${names}</span>${tags ? `<span class="hof-tags">${tags}</span>` : ''}
        <span class="aw-stats"><span><b>${n1(e.pts)}</b>pts</span><span><b>${n1(e.ppg)}</b>per start</span><span><b>${e.starts}</b>starts</span></span></div>`;
    };
    const atTeam = AT && AT.team && AT.team.length ? `<section class="hof-sec hof-at"><h2 class="sec">All-Time FBP Team <small>Class of ${AT.inducted} · the best single seasons, ${AT.years.join('–')}</small></h2>
      <div class="aw-team">${AT.team.map(atCard).join('')}</div>
      <p class="rf-foot">Regular-season points scored in an FBP starting lineup, ${AT.minStarts}+ starts to qualify. Ranked by total points, then points per start. A player can hold more than one spot with different seasons. Lineup: QB, 2 RB, 2 WR, TE, FLEX (RB/WR/TE), DEF. 🏆 Champion: on the title team's roster for the title game. MVP: most starter points that season. Title game MVP: the champion's top scorer in the title game. In progress: a season still being played, counted through the latest week.</p></section>` : '';
    return top + `<section class="hof-intro"><p>The FBP Hall of Fame: players, teams, games, performances and moments, blessed by the commissioner as they come to him. Everything inducted in a season joins that year’s class.${(() => { const n = all.length + (AT && AT.team && AT.team.length ? 1 : 0), cs = new Set(classes.concat(AT && AT.team && AT.team.length ? [AT.inducted] : [])).size; return n ? ` ${n} inductee${n === 1 ? '' : 's'} across ${cs} class${cs === 1 ? '' : 'es'}.` : ''; })() || ''}</p></section>` + atTeam + sections + ideas;
  }

  function render(ctx, path) {
    X = ctx; PPR = !!ctx.ppr;
    if (failed) return '<p class="error">History didn’t load. Refresh the page to try again.</p>';
    if (!D) { load(ctx.rerender); return '<p class="loading">Loading league history…</p>'; }
    const [p, a, b] = path;
    if (!p) return pageHome(ctx.ppr);
    if (p === 'franchises') return X.myTeam && D.franchises[X.myTeam] ? pageFranchise(X.myTeam) : pageFranchises();
    if (p.startsWith('f-')) return pageFranchise(p.slice(2));
    if (p === 'seasons') return pageSeasons();
    if (p.startsWith('s-')) return pageSeason(+p.slice(2), a, b ? +b : null);
    if (p === 'records') return pageRecords(a);
    if (p === 'players') return pagePlayers();
    if (p === 'payroll') return pagePayroll(a ? +a : null);
    if (p === 'hof') return pageHof();
    return pageHome(ctx.ppr);
  }
  // which page a path is, so moving between sub-tabs keeps your place but a new page starts at the top
  const pageKey = path => path[0] || '';
  // Hall of Fame clips: tap the thumbnail to swap in the YouTube player
  document.addEventListener('click', e => {
    const b = e.target.closest('.hof-play'); if (!b) return;
    const w = b.closest('.hof-vid'), v = w.dataset.yt, st = +w.dataset.start || 0;
    b.outerHTML = `<iframe class="hof-frame" src="https://www.youtube-nocookie.com/embed/${v}?autoplay=1&playsinline=1&rel=0${st ? '&start=' + st : ''}" title="Hall of Fame clip" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  });
  return { render, pageKey };
})();
