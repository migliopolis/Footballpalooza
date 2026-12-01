/* Awards tab: All-FBP teams and season awards, from data/awards.json (scripts/awards.py).
   Points are starter points only (scored in an FBP starting lineup), rostered players only. */
window.FBPAwards = (() => {
  let A = null, MV = null, HOF = null, loading = false, failed = false, X, potw = null;   // MV: OVR movers (data/ovr.json)   // potw: week picked for Player of the Week
  let year = null;                                     // null = this season; else a past season's year
  // season awards start collapsed to a one-line preview; the ones you open stay open on this device
  const awOpen = new Set((() => { try { return JSON.parse(localStorage.getItem('fbp-aw-open') || '[]'); } catch (e) { return []; } })());
  const saveOpen = () => { try { localStorage.setItem('fbp-aw-open', JSON.stringify([...awOpen])); } catch (e) {} };
  const past = {}, pastLoading = {}, pastFailed = {};  // past seasons load on demand from data/awards/<year>.json
  const loadPast = (y, rerender) => {
    if (past[y] || pastLoading[y]) return; pastLoading[y] = true;
    FBPU.json(`data/awards/${y}.json`).then(j => { if (j == null) throw 0; return j; })
      .then(d => { past[y] = d; pastLoading[y] = false; rerender(); }).catch(() => { pastFailed[y] = true; pastLoading[y] = false; rerender(); });
  };
  const esc = s => X.esc(s == null ? '' : s);
  const load = rerender => {
    if (A || loading) return; loading = true;
    FBPU.json('data/awards.json').then(j => { if (j == null) throw 0; return j; })
      .then(d => { A = d; rerender(); }).catch(() => { failed = true; rerender(); });
    FBPU.json('data/ovr.json').then(d => { MV = d && d.movers; if (A) rerender(); }).catch(() => {});
    if (!HOF) FBPU.json('data/hof-seasons.json').then(d => { HOF = new Set(((d && d.seasons) || []).map(x => x.id + ':' + x.year)); if (A) rerender(); }).catch(() => {});
  };
  // a past season's logos are that season's: the gold champion outline only on that year's champion (site.js champMark)
  const yrAttr = id => S && S !== A && S.season ? ` data-fr="${id}" data-yr="${S.season}"` : '';
  const tlogo = (id, cls = '') => { const t = X.teams[id]; return t && t.logo ? `<img class="${cls}" src="${t.logo}" alt="" loading="lazy"${yrAttr(id)}>` : ''; };
  const tname = id => X.nameOf(id);
  const media = () => window.FBP && FBP.media;
  // player photo from ESPN; defenses use their NFL logo; anything missing falls back to the FBP team logo
  // the FBP team's color behind an All-FBP photo (a near-white primary swaps to the secondary)
  const lumOf = hex => { const h = (hex || '').replace('#', ''); if (h.length !== 6) return 1; const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const teamBg = id => { const t = X.teams[id] || {}; let c = t.primary; if (!c) return ''; if (lumOf(c) > 0.85 && t.secondary) c = t.secondary; return `background:${c}`; };
  function photo(p, size = 'lg', tint) {
    const m = media();
    const src = p.pos === 'DEF' ? (m ? m.nflLogo(p.nfl) : '') : (p.espn && m ? m.headshot(p.espn) : '');
    const fb = (X.teams[p.team] || {}).logo || '';
    const md = (((S || A) || {}).allFbp || {});
    let mc = (md.first || []).some(e => e.player && e.player.id === p.id) ? ' m-gold' : (md.second || []).some(e => e.player && e.player.id === p.id) ? ' m-silver' : (md.rookie || []).some(e => e.player && e.player.id === p.id) ? ' m-rook' : '';
    // a Hall of Fame season (the All-Time FBP Team) shows in diamond with its HOF badge instead of 1st Team gold
    const hof = mc === ' m-gold' && HOF && HOF.has(p.id + ':' + (S || A).season);
    if (hof) mc = ' m-diamond';
    const ring = !mc && p.pos !== 'DEF' && src ? FBPU.tc(p.team) : '';
    const ovb = !mc && !tint && p.pos !== 'DEF' && src ? FBPU.ovc(p.id) : '';
    const link = p.pos !== 'DEF' && p.id ? `#now/player/${p.id}` : '';   // tap a player's photo for his Player Page
    return `${link ? `<a class="aw-phl" href="${link}" aria-label="${esc(p.name || '')} Player Page">` : ''}<span class="aw-ph ${size}${p.pos === 'DEF' ? ' def' : ''}${mc}${ring ? ' tcr' : ''}${ovb}"${(tint && teamBg(p.team)) || ring ? ` style="${tint && teamBg(p.team) ? teamBg(p.team) + ';' : ''}${ring.trim()}"` : ''}>${src ? `<img src="${src}" alt="" loading="lazy" onerror="this.onerror=null;${fb ? `this.src='${fb}';this.parentNode.classList.add('fb')` : 'this.remove()'}">` : (fb ? `<img src="${fb}" alt="" class="fbimg">` : '')}${tlogo(p.team, 'aw-badge')}${p.champ ? trophy(p) : ''}${hof ? '<span class="hof-badge" title="Hall of Fame season">HOF</span>' : ''}</span>${link ? '</a>' : ''}`;
  }
  // won the title that season: trophy opposite the team badge
  const trophy = p => `<span class="aw-trophy" role="img" aria-label="Champion" title="Won the ${esc((S || A).season)} title${p.champTeam && p.champTeam !== p.team ? ' with ' + esc(tname(p.champTeam)) : ''}">🏆</span>`;
  const n1 = v => v == null ? '—' : Number(v).toFixed(1);
  const sal = p => p.salary != null ? `$${Math.round(p.salary)}` : '—';
  const pos = p => p.pos ? `<span class="pos ${p.pos === 'DEF' ? 'DEF' : p.pos}">${p.pos}</span>` : '';

  // All-FBP selections to date (that season and the ones before it, from the first season with data)
  function honors(p) {
    const h = p.honors; if (!h) return '';
    const n = h.first + h.second + (h.rookie || 0);
    const txt = n === 1 ? 'First All-FBP selection' : [h.first ? `<span>${h.first}× 1st Team</span>` : '', h.second ? `<span>${h.second}× 2nd Team</span>` : '', h.rookie ? '<span>Rookie Team</span>' : ''].filter(Boolean).join('');
    return `${mvpTag(p, true)}<span class="aw-hon${n === 1 ? ' new' : ''}" title="All-FBP selections since ${esc(A.honorsFrom || '')}">${txt}</span>`;
  }
  // FBP MVPs to date (finished seasons only)
  const mvpTag = (p, block) => p.mvps && p.mvps.length ? `<span class="aw-mvp${block ? ' blk' : ''}" title="FBP MVP ${esc(p.mvps.join(', '))}">${p.mvps.length > 1 ? p.mvps.length + '× ' : ''}MVP${p.mvps.length === 1 ? ' ' + esc(p.mvps[0]) : ''}</span>` : '';
  // the Triple Crown: MVP, All-FBP and the title in one season
  const crown = p => p.tripleCrown ? ' <span class="aw-crown" title="Triple Crown: MVP, All-FBP and FBP champion in one season">👑 Triple Crown</span>' : '';
  const cup = p => p.champ ? ' <span class="aw-cup" role="img" aria-label="Champion" title="Won the title that season">🏆</span>' : '';
  // this season: what changed on this spot since the last weekly update
  const change = p => p.change && !S.final ? `<span class="aw-chg ${p.change.dir}" title="Since week ${esc(p.change.since)}">${{ up: '▲', down: '▼', new: '●' }[p.change.dir] || ''} ${esc(p.change.text)}</span>` : '';
  // on pace to beat the best season ever at his position (1st Team, this season only)
  const paceTag = (p, second) => {
    if (second || !p.pace || !p.pace.record || S !== A || S.final) return '';
    const r = (A.records || {})[p.pos];
    return `<span class="aw-pace" title="On pace for ${n1(p.pace.proj)} points${r ? `; the ${p.pos} record is ${n1(r.pts)} (${esc(r.name)}, ${r.year})` : ''}"><span>🔥 Record pace</span><b>${n1(p.pace.proj)}</b></span>`;
  };
  // All-FBP Rookie Team: every point counts (starting lineup, bench or taxi squad), so the card leads with his total
  const RK_ST = { TAXI_SQUAD: 'Taxi squad', INJURED_RESERVE: 'IR', ROSTER: 'Active roster' };
  function rcard(slot, p) {
    return `<div class="card aw-card second rook"><span class="aw-slot">${slot}</span>${photo(p, 'md', true)}
      <b class="aw-nm">${esc(p.name)}</b><span class="aw-sub">${pos(p)} ${esc(p.nfl || '')}</span>${!S.final && p.status && RK_ST[p.status] ? `<span class="aw-sub aw-rst"><i>${RK_ST[p.status]}</i></span>` : ''}
      <span class="aw-fbp">${tlogo(p.team)}${esc(tname(p.team))}</span>${p.pick ? `<span class="aw-pick">${p.pick === 'Undrafted' ? 'Undrafted' : `Drafted ${esc(p.pick)}`}</span>` : ''}${change(p)}
      <span class="aw-stats"><span><b>${n1(p.allPts)}</b>total pts</span>${S.partial ? '' : `<span><b>${n1(p.pts)}</b>as a starter</span>`}${p.salary ? `<span><b>${sal(p)}</b>salary</span>` : ''}</span>
      ${S.partial ? '' : `<span class="aw-started">${p.starts ? `${p.starts} week${p.starts === 1 ? '' : 's'} started` : S.final ? 'Never started' : 'Hasn’t started yet'}</span>`}</div>`;
  }
  function card(slot, p, second) {
    return `<div class="card aw-card${second ? ' second' : ''}"><span class="aw-slot">${slot}</span>${photo(p, second ? 'md' : 'lg', true)}
      <b class="aw-nm">${esc(p.name)}</b><span class="aw-sub">${pos(p)} ${esc(p.nfl || '')}${p.rookie ? ' · <i>Rookie</i>' : ''}</span>
      <span class="aw-fbp">${tlogo(p.team)}${esc(tname(p.team))}</span>${honors(p)}${change(p)}${paceTag(p, second)}
      <span class="aw-stats"><span><b>${n1(p.pts)}</b>pts</span><span><b>${n1(p.ppg)}</b>per start</span><span><b>${sal(p)}</b>salary</span></span>
      ${p.starts != null ? `<span class="aw-started">${p.starts} week${p.starts === 1 ? '' : 's'} started</span>` : ''}</div>`;
  }
  // one award: the winner big, the next two below
  // MFL pick codes: FP_<team>_<year>_<round> is a future pick; DP_<round>_<pick> (zero-based) is this year's rookie draft
  const ord = FBPU.ord;
  function pickName(k) {
    let m = /^FP_(\d+)_(\d+)_(\d+)$/.exec(k);
    if (m) return `${m[2]} ${ord(+m[3])}-round pick (${(X.teams[m[1]] || {}).abbr || m[1]})`;
    m = /^DP_(\d+)_(\d+)$/.exec(k);
    if (m) return `${S.season} rookie pick ${+m[1] + 1}.${String(+m[2] + 1).padStart(2, '0')}`;
    return k;
  }
  function award(a) {
    let body = '', picker = '';
    if (a.weeks) {   // Player of the Week: buttons for every week, latest first
      const ws = Object.keys(a.weeks).map(Number).sort((x, y) => x - y);
      const w = ws.includes(potw) ? potw : a.week;
      a = Object.assign({}, a, { list: a.weeks[w], title: `Player of Week ${w}` });
      picker = `<div class="aw-weeks" role="group" aria-label="Week">${ws.map(n => `<button type="button" data-aw-week="${n}" aria-pressed="${n === w}">${n}</button>`).join('')}</div>`;
    }
    if (a.movers) {   // Biggest Riser / Faller: OVR now against week 1
      const [w, ...rest] = a.movers, ch = m => `${m.d > 0 ? '+' : '−'}${Math.abs(m.d)}`, tn = m => m.team ? `${tlogo(m.team, 'mini')}${esc(tname(m.team))}` : 'Free agent';
      body = `<div class="aw-win">${photo(w, 'md')}<div><b>${esc(w.name)}</b><span class="aw-sub">${pos(w)} ${esc(w.nfl || '')} · ${tn(w)}</span>
        <span class="aw-big aw-mv ${a.key}">${ch(w)} <small>OVR · ${w.from} → ${w.to}</small></span><span class="aw-sub">since week ${w.since}</span></div></div>
        ${rest.length ? `<ol class="aw-rest" start="2">${rest.map(p => `<li>${p.team ? tlogo(p.team, 'mini') : '<span class="mini"></span>'}<span>${esc(p.name)} <small>${p.pos}</small></span><b>${ch(p)}</b><small>${p.from} → ${p.to}</small></li>`).join('')}</ol>` : ''}`;
    } else if (a.list) {
      const [w, ...rest] = a.list;
      const wks = (n, what) => `${n} week${n === 1 ? '' : 's'} ${what}`;
      const st = p => p.starterPts != null ? (p.starts ? `${n1(p.starterPts)} as a starter · ${wks(p.starts, 'started')}` : 'Hasn’t started yet') : p.starts != null ? wks(p.starts, 'started') : '';
      const extra = p => p.benchWeeks != null ? wks(p.benchWeeks, 'on the bench') : p.week ? `Week ${p.week}`
        : [p.perDollar != null ? `${n1(p.perDollar)} pts per $` : p.bid != null ? `${p.how}${p.how === 'FAAB' ? ' $' + Math.round(p.bid) : ''}` : '', st(p)].filter(Boolean).join(' · ');
      body = `<div class="aw-win">${photo(w, 'md')}<div><b>${esc(w.name)}</b>${mvpTag(w)}${crown(w)}<span class="aw-sub">${pos(w)} ${esc(w.nfl || '')} · ${tlogo(w.team, 'mini')}${esc(tname(w.team))}</span>
        <span class="aw-big">${n1(w.pts)} <small>pts${a.key === 'value' || a.key === 'contract' ? ` · ${sal(w)}` : ''}</small></span><span class="aw-sub">${extra(w)}</span></div></div>
        ${rest.length ? `<ol class="aw-rest" start="2">${rest.map(p => `<li>${tlogo(p.team, 'mini')}<span>${esc(p.name)} <small>${p.pos}</small>${cup(p)}${mvpTag(p)}</span><b>${n1(p.pts)}</b><small>${a.key === 'value' || a.key === 'contract' ? sal(p) + ' · ' : ''}${extra(p)}</small></li>`).join('')}</ol>` : ''}`;
    } else if (a.teams) {
      const [w, ...rest] = a.teams;
      body = `<div class="aw-win team">${tlogo(w.team, 'aw-tlogo')}<div><b>${esc(tname(w.team))}</b><span class="aw-big">${esc(w.stat)}</span><span class="aw-sub">${esc(w.sub)}</span></div></div>
        <ol class="aw-rest" start="2">${rest.map(t => `<li>${tlogo(t.team, 'mini')}<span>${esc(tname(t.team))}</span><b>${esc(t.stat)}</b><small>${esc(t.sub)}</small></li>`).join('')}</ol>`;
    } else if (a.trade) {
      const became = (s, k) => { const b = (s.became || {})[k]; return b ? `<span class="aw-became">→ ${esc(b.name)} <small>${b.pos || ''}${k.startsWith('DP_') ? '' : ` · ${b.year} ${b.slot}`}${b.by && b.by !== s.team ? ` · taken by ${esc(tname(b.by))}` : ''}</small></span>` : ''; };
      const side = (s, won) => `<div class="aw-side${won ? ' won' : ''}"><div class="aw-sideh">${tlogo(s.team, 'mini')}<b>${esc(tname(s.team))}</b><span>${n1(s.pts)} pts</span></div>
        <ul>${s.players.map(p => `<li>${esc(p.name)}${cup(p)} <small>${p.pos} · ${n1(p.pts)}</small></li>`).join('')}${s.picks.map(k => `<li class="pk">${esc(pickName(k))}${became(s, k)}${(s.drafted || {})[k] ? ` <small>· ${n1(s.drafted[k].pts)}</small>` : ''}</li>`).join('')}</ul></div>`;
      // the deeper dive: starter points each side's haul scored for it in the seasons after (doesn't change the award)
      const later = t => {
        const L = [t.winner, t.loser].filter(s => s.later && s.later.rows.length);
        if (!L.length) return '';
        const years = [...new Set(L.flatMap(s => s.later.years))].sort();
        const yl = y => y === L[0].later.current ? `${y}*` : y;
        const tbl = s => `<div class="aw-lt"><div class="aw-sideh">${tlogo(s.team, 'mini')}<b>${esc(tname(s.team))}</b><span>${n1(s.later.total)} pts</span></div>
          <div class="tbl-wrap"><table class="tbl aw-ltbl"><thead><tr><th class="t">Player</th>${years.map(y => `<th>${yl(y)}</th>`).join('')}<th>Total</th></tr></thead><tbody>
          ${s.later.rows.map(r => { const tot = Object.values(r.pts).reduce((x, v) => x + v, 0); return `<tr><td class="t">${esc(r.name)} <small>${r.pos || ''}</small>${r.via ? `<small class="aw-via">via ${esc(pickName(r.via))}</small>` : ''}</td>${years.map(y => `<td>${y in r.pts ? n1(r.pts[y]) : ''}</td>`).join('')}<td><b>${n1(tot)}</b></td></tr>`; }).join('')}
          </tbody></table></div></div>`;
        const w = L.find(s => s === t.winner), l = L.find(s => s === t.loser);
        const lead = w && l ? (w.later.total === l.later.total ? 'Even overall.' : `${esc(tname((w.later.total > l.later.total ? w : l).team))} by ${n1(Math.abs(w.later.total - l.later.total))} overall.`) : '';
        return `<details class="aw-later"><summary>How it played out <small>starter points for each team, trade season on${lead ? ' · ' + lead : ''}</small></summary>${L.map(tbl).join('')}
          <p class="rf-foot">Regular-season points scored as a starter for the team that received him. Counted from the trade season on; a pick counts from the season the player was drafted. * this season so far. Doesn't change the award, which counts only the season of the trade.</p></details>`;
      };
      // headline: what each side got, in short (players and drafted rookies by name, other picks counted)
      const got = s => {
        const dr = s.drafted || {}, bc = s.became || {};
        const names = [...s.players.map(p => p.name), ...s.picks.filter(k => dr[k]).map(k => dr[k].name)];
        const rest = s.picks.filter(k => !dr[k]);
        const pk = rest.length === 1 && !names.length ? pickName(rest[0]) : rest.length ? `${rest.length} pick${rest.length > 1 ? 's' : ''}` : '';
        const all = pk ? [...names, pk] : names;
        return all.length ? (all.length > 2 ? `${all.slice(0, 2).join(', ')} + ${all.length - 2} more` : all.join(' + ')) : 'nothing on record';
      };
      const deal = (t, i) => `<details class="aw-deal"><summary><span class="aw-rank">${i}</span><span class="aw-dh">
          <span class="aw-dl">${tlogo(t.winner.team, 'mini')}<b>${esc(tname(t.winner.team))}</b> got ${esc(got(t.winner))}</span>
          <span class="aw-dl lose">${tlogo(t.loser.team, 'mini')}<b>${esc(tname(t.loser.team))}</b> got ${esc(got(t.loser))}</span></span>
          <span class="aw-edge">+${n1(t.margin)}</span><i class="car" aria-hidden="true"></i></summary>
        <div class="aw-trade">${side(t.winner, true)}${side(t.loser, false)}</div><p class="aw-sub">Edge: ${n1(t.margin)} pts to ${esc(tname(t.winner.team))}</p>${later(t)}</details>`;
      body = `<p class="aw-sub">The ${1 + (a.more || []).length} biggest edges. Tap a trade for what each side received and how it played out.</p>` +
        [a.trade, ...(a.more || [])].map((t, i) => deal(t, i + 1)).join('');
    }
    const open = awOpen.has(a.key);
    return `<section class="card aw-award k-${esc(a.key)}${open ? ' open' : ''}">
      <button type="button" class="aw-sum" data-aw-toggle="${esc(a.key)}" aria-expanded="${open}"><span class="aw-sumt"><h3>${esc(a.title)}</h3><span class="aw-prev">${preview(a)}</span></span><i class="car" aria-hidden="true"></i></button>
      <div class="aw-body"${open ? '' : ' hidden'}>${a.why ? `<p class="aw-why">${esc(a.why)}</p>` : ''}${a.note ? `<p class="aw-note">${esc(a.note)}</p>` : ''}${picker}${body}</div></section>`;
  }
  // All-FBP teams fold the same way; the preview is the lineup's names
  function fold(key, title, t, html) {
    const open = awOpen.has(key);
    // the lineup's FBP teams as a stack of logos, QB's team in front, each next one tucked behind
    const ps = t.filter(e => e.player);
    const names = `<span class="aw-stack" aria-label="${esc(ps.map(e => `${e.slot} ${e.player.name}`).join(', '))}">${ps.map((e, i) => { const tm = X.teams[e.player.team] || {};
      return `<span class="aw-sl" style="z-index:${ps.length - i}" title="${esc(e.slot + ': ' + e.player.name + ' (' + tname(e.player.team) + ')')}">${tm.logo ? `<img src="${tm.logo}" alt=""${yrAttr(e.player.team)}>` : esc(tm.abbr || '')}</span>`; }).join('')}</span>`;
    return `<section class="aw-fold${open ? ' open' : ''}"><button type="button" class="aw-sum aw-tsum" data-aw-toggle="${key}" aria-expanded="${open}"><span class="aw-sumt"><h2 class="sec">${title}</h2><span class="aw-prev aw-names">${names}</span></span><i class="car" aria-hidden="true"></i></button>
      <div class="aw-body"${open ? '' : ' hidden'}>${html}</div></section>`;
  }
  // the one line a folded award shows: who won, and the number
  function preview(a) {
    if (a.weeks) {
      const ws = Object.keys(a.weeks).map(Number); const w = ws.includes(potw) ? potw : a.week; const p = (a.weeks[w] || [])[0];
      return p ? `${tlogo(p.team, 'mini')}<b>${esc(p.name)}</b><span>${n1(p.pts)} · wk ${w}</span>` : '';
    }
    if (a.movers && a.movers[0]) { const p = a.movers[0];
      return `${p.team ? tlogo(p.team, 'mini') : ''}<b>${esc(p.name)}</b><span>${p.d > 0 ? '+' : '−'}${Math.abs(p.d)} OVR</span>`; }
    if (a.list && a.list[0]) { const p = a.list[0];
      return `${tlogo(p.team, 'mini')}<b>${esc(p.name)}</b><span>${p.perDollar != null ? n1(p.perDollar) + ' pts/$' : n1(p.pts)}</span>${p.tripleCrown ? '<span class="aw-crown sm" title="Triple Crown: MVP, All-FBP and FBP champion in one season">👑 Triple Crown</span>' : ''}`; }
    if (a.teams && a.teams[0]) { const t = a.teams[0]; return `${tlogo(t.team, 'mini')}<b>${esc(tname(t.team))}</b><span>${esc(t.stat)}</span>`; }
    if (a.trade) { const t = a.trade; return `${tlogo(t.winner.team, 'mini')}<b>${esc(tname(t.winner.team))}</b><span>+${n1(t.margin)} pts</span>`; }
    return '';
  }

  let S = null;   // the season on screen
  // order of the Season awards on the page (any award not listed goes last)
  const ORDER = ['mvp', 'rookie', 'manager', 'week', 'riser', 'faller', 'bench', 'value', 'contract', 'waiver', 'high', 'trade', 'lucky', 'unlucky'];
  const rank = a => { const i = ORDER.indexOf(a.key); return i < 0 ? 99 : i; };
  function render(ctx) {
    X = ctx;
    const seasons = A && A.pastSeasons && A.pastSeasons.length ? [A.season, ...A.pastSeasons] : [];
    const picker = seasons.length ? `<div class="aw-years" role="group" aria-label="Season">${seasons.map(y => `<button type="button" data-aw-year="${y}" aria-pressed="${(year || A.season) === y}">${y}</button>`).join('')}</div>` : '';
    const head = sub => `<div class="pagehead"><h1>Awards</h1><span class="asof">${sub}</span></div>${picker}`;
    if (failed) return head('') + '<p class="error">Awards didn’t load. Refresh the page to try again.</p>';
    if (!A) { load(ctx.rerender); return head('') + '<p class="loading">Loading awards…</p>'; }
    if (year && year !== A.season) {
      if (pastFailed[year]) return head(`${year} season`) + `<p class="error">The ${year} awards didn’t load. Refresh the page to try again.</p>`;
      if (!past[year]) { loadPast(year, ctx.rerender); return head(`${year} season`) + '<p class="loading">Loading awards…</p>'; }
      S = past[year];
    } else S = A;
    if (!S.ready) return head(`${S.season} season`) + '<div class="card soon"><h2>Awards are on the way</h2><p>They fill in after the next weekly refresh pulls player scores from MFL: All-FBP teams, MVP, Best Value, Rookie of the Year, Waiver Claim of the Year, Trade of the Year and more.</p></div>';
    const team = (t, second) => `<div class="aw-team">${t.map(e => card(e.slot, e.player, second)).join('')}</div>`;
    // footnote: the best season ever at each position on the team (FBP Reference, 2019 on)
    const recNote = () => {
      const R = A.records; if (!R || S !== A || S.final) return '';
      const pos = ['QB', 'RB', 'WR', 'TE', 'DEF'].filter(k => R[k]);
      const any = S.allFbp.first.some(e => e.player.pace && e.player.pace.record);
      return `<p class="rf-foot aw-recs">${any ? '🔥 Record pace: projected regular-season total (points so far plus points per start for the weeks left) beats the best season ever at his position. ' : ''}Best seasons since 2019: ${pos.map(k => `${k} ${esc(R[k].name)} ${n1(R[k].pts)} (${R[k].year})`).join(' · ')}.</p>`;
    };
    const sub = S.partial ? `${S.season} regular season, final` : S.final ? `${S.season} regular season, final · starter points only` : `${S.season} season through week ${S.throughWeek} · starter points only, rostered players`;
    const foot = S.final
      ? `Only points scored in an FBP starting lineup during the ${S.season} regular season count. FLEX is the best remaining flex-eligible player. Salaries are from the end of that season. All-FBP counts start with ${esc(A.honorsFrom || S.season)}. Trades count only what each side scored for its new team that season; a pick used in that season’s draft counts as the player taken with it. Team names are today’s.`
      : `Only points scored in an FBP starting lineup count. FLEX is the best remaining RB, WR or TE. Salaries are this season’s. All-FBP counts start with ${esc(A.honorsFrom || S.season)} and include this season’s spot so far. Updated every Monday night.`;
    const fluid = S.partial ? `<p class="rf-note aw-fluid">MFL didn’t save weekly lineups for ${S.season}, so this season has only the All-FBP Rookie Team, Rookie of the Year and Manager of the Year.</p>` : S.final ? '' : `<p class="rf-note aw-fluid"><b>Awards in progress.</b> These are the leaders through week ${S.throughWeek} of the ${S.season} season. Nothing is final until the regular season ends, so the All-FBP teams and every award can change from week to week.</p>`;
    return head(sub) + fluid +
      (S.allFbp.first.length ? fold('allfbp1', '1st Team All-FBP', S.allFbp.first, team(S.allFbp.first) + recNote()) : '') +
      (S.allFbp.second.length ? fold('allfbp2', '2nd Team All-FBP', S.allFbp.second, team(S.allFbp.second, true)) : '') +
      ((S.allFbp.rookie || []).length ? fold('allfbpR', 'All-FBP Rookie Team', S.allFbp.rookie, `<div class="aw-team">${S.allFbp.rookie.map(e => rcard(e.slot, e.player)).join('')}</div><p class="rf-foot">This season’s rookies on an FBP roster, by every point they’ve scored: starting lineup, bench or taxi squad. No defenses. A rookie on the 1st or 2nd Team keeps his gold or silver.</p>`) : '') +
      `<section><h2 class="sec">Season awards</h2><div class="aw-awards">${S.awards.concat(S === A && MV ? [
        MV.up && MV.up.length ? { key: 'riser', title: 'Biggest Riser', why: 'The biggest climb in OVR since week 1: Madden’s ratings, the dynasty consensus and his FBP production all count. Anyone rated 70 or better at either end.', movers: MV.up } : null,
        MV.down && MV.down.length ? { key: 'faller', title: 'Biggest Faller', why: 'The biggest drop in OVR since week 1. Anyone rated 70 or better at either end.', movers: MV.down } : null].filter(Boolean) : [])
        .sort((a, b) => rank(a) - rank(b)).map(award).join('')}</div>
      ${S.partial ? "" : `<p class="rf-foot">${foot}</p>`}</section>`;
  }
  // returns the selector of the button pressed, so the page can keep focus on it
  function click(e) {
    const tg = e.target.closest('[data-aw-toggle]');
    if (tg) { const k = tg.dataset.awToggle; awOpen.has(k) ? awOpen.delete(k) : awOpen.add(k); saveOpen(); return `[data-aw-toggle="${k}"]`; }
    const y = e.target.closest('[data-aw-year]');
    if (y) { year = y.dataset.awYear; potw = null; return `[data-aw-year="${year}"]`; }
    const b = e.target.closest('[data-aw-week]');
    if (!b) return false;
    potw = +b.dataset.awWeek; return `[data-aw-week="${potw}"]`;
  }
  return { render, click };
})();
