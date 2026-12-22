/* Scoreboard tab: this week's six games, live, plus any earlier week (week picker; defaults to the current week).
   Each game is one line (logo, score, vs, score, logo) that opens into both lineups, slot by slot.
   Data is MFL's liveScoring export. Browsers can't read MFL directly from this site, so it comes through a small
   Cloudflare Worker relay (LIVE_URL, code in relay/worker.js). With LIVE_URL empty the page shows a saved sample
   (data/live-sample.json).
   Player names, positions and NFL teams come from data/mfl/players.json. Stat lines, kickoff times and game clocks
   come from ESPN's public scoreboard and box scores (readable straight from the browser), matched by ESPN id
   (data/player-links.json), and so do injury designations (live, with data/espn/injuries.json as a fallback).
   Taxi squad and IR come from the weekly roster file (data/mfl/rosters.json); MFL's live scoring leaves them out.
   Polling: every 15 seconds while NFL games are on, every 5 minutes before kickoff, and not at all once the weekly
   league update has the week in the books. Earlier weeks come from the weekly results file (data/mfl/weeklyResults.json,
   final lineups and points) with ESPN's box scores for that week; they never refresh. */
(function () {
  const LIVE_URL = 'https://fbp-live.pmiglio-gchat.workers.dev/';   // Cloudflare Worker relay (relay/worker.js)
  const POLL_MS = 15000;
  const SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'DEF'];
  const SLOW_MS = 300000;
  let X = null, data = null, players = null, rosters = null, failed = false, loading = false, timer = null, stamp = null;
  let view = null;                  // the week being shown; null = MFL's current week (live)
  const hist = {};                  // earlier weeks, built from the weekly results file
  let weekly = null, sched = null;
  const open = new Set(), openBench = new Set();
  // compact view: player-vs-player rows opened up to the full detail (tap the row; tap again to close), kept across refreshes
  const openRows = new Set();
  // this season's award holders, as chips by a name (data/awards.json, built by scripts/awards.py):
  // p: player id -> chips, t: franchise id -> chips, potw: week -> player of the week
  let honors = null;
  // MFL's projected points for each week, scored with FBP's settings (data/mfl/projections.json, saved daily)
  let proj = null;
  // a player ruled out (Out, IR, suspended, PUP) projects to zero this week, whatever MFL still says
  const OUT = { O: 1, IR: 1, SUS: 1, PUP: 1 };
  const projOf = (id, wk) => { const w = proj && proj[String(wk)]; if (!w || w[id] == null) return null;   // null: no projection
    const t = injTag(id); return t && OUT[t.t] ? 0 : w[id]; };
  // MFL's projection as it stood, even if he's since been ruled out: what his day is judged against
  const projRaw = (id, wk) => { const w = proj && proj[String(wk)]; return w && w[id] != null ? w[id] : null; };
  // how a player is doing, shown on his photo. Top down: nuclear (over his position's line), hot (well ahead of his
  // projection), normal, cold (well behind it), bust (a big projection that collapsed), sink (0 points, the photo slides out as the game runs) and wp (0 at the final: gone).
  // Only players whose NFL game has kicked off; byes and players yet to play stay normal.
  const NUKE = { QB: 35, RB: 30, WR: 30, TE: 25, DEF: 25 };
  // a player's photo with his tier on it (used by the Scoreboard and Players)
  // All-FBP 1st or 2nd Team this season: a gold or silver photo (FBP.medal styles, site.css)
  const medal = id => { const L = (honors && honors.p[id]) || []; return L.some(c => c.l === '1st Team') ? ' m-gold' : L.some(c => c.l === '2nd Team') ? ' m-silver' : L.some(c => c.l === 'Rookie Team') ? ' m-rook' : ''; };
  function photoHtml(p, wk, fid) {
    const tr = tier(p, wk), ph = photo(p.id), out = dnp(p);
    // inactive: the photo goes grey with a red DNP rubber stamp across it
    const extra = out ? '<i class="dnp-st">DNP</i>' : tr && tr.k === 'bust' ? '<i class="ice"></i><i class="xt a">❄</i><i class="xt b">❄</i><i class="xt c">✦</i>' : '';
    // a thin ring in his FBP team's color, with or without a heat/DNP treatment; not when a 1st/2nd Team ring is already there
    const plain = ph && !medal(p.id) && pos(p.id) !== 'DEF', ring = plain || (ph && pos(p.id) === 'DEF') ? FBPU.tc(fid || p.fid) : '';
    // every player starts on his OVR color (heat, DNP and 1st/2nd Team looks paint over it in the CSS)
    const ov = ph && pos(p.id) !== 'DEF' ? FBPU.ovc(p.id) : '';
    // a defense: its NFL logo in a circle of one of that team's colors the logo reads well on
    const dc = pos(p.id) === 'DEF' ? FBPU.defBg(info(p.id).team) : '';
    const sty = (tr && tr.drop != null ? `--drop:${tr.drop}%;` : '') + ring.trim() + (dc ? `--dc:${dc};` : '');
    return `<span class="lv-ph${pos(p.id) === 'DEF' ? ' def' : ''}${medal(p.id)}${tr ? ' t-' + tr.k : ''}${out ? ' t-dnp' : ''}${ring ? ' tcr' : ''}${ov}"${sty ? ` style="${sty}"` : ''}${out ? ` title="Didn’t play${inactive(p) ? ' (inactive)' : ''}"` : tr ? ` title="${tr.title}"` : ''}>${ph ? `<img src="${ph}" alt="" loading="lazy" onerror="this.remove()">` : ''}${extra}</span>`;
  }
  // a player who sat out: ESPN's game-day roster has him inactive (IR, a healthy scratch, ruled out) and he has no points.
  // A player who suited up and scored 0 still counts as having played.
  // Also anyone the injury report had Out, on IR, suspended or on PUP when his game kicked off (IR players aren't on the
  // game-day inactive list, so without this they'd look like a 0 who played). One rule: didn't play = the DNP stamp.
  const OUTS = { 'Out': 1, 'Injured Reserve': 1, 'Suspension': 1, 'Physically Unable to Perform': 1 };
  const inactive = p => { const g = gameOf(p.id), e = espnId(p.id), S = EW().stats; return !!(g && e && S['ro' + g.id] && S['out:' + e]); };
  const dnp = p => { if (pos(p.id) === 'DEF' || +p.score) return false; if (inactive(p)) return true;
    const g = gameOf(p.id), i = injuries && injuries[espnId(p.id)];
    // only a status from before kickoff: one posted during or after his game means he got hurt playing
    return !!(g && g.state !== 'pre' && i && OUTS[i.status] && !(i.date && g.date && Date.parse(i.date) >= Date.parse(g.date))); };
  // hurt and ruled out during his game: ESPN's live injury report has him Out, posted after kickoff (or the note says he
  // won't return). His day is done: his projection becomes what he has, and he's judged as if his game were over.
  const ruledOut = p => { if (view || pos(p.id) === 'DEF') return false; const g = gameOf(p.id); if (!g || g.state !== 'in') return false;
    const i = injuries && injuries[espnId(p.id)]; if (!i || !i.status || i.status === 'Active') return false;
    // the note has to be about him and about today: posted after kickoff (a note can mention a teammate who was ruled out)
    const fresh = !!i.date && !!g.date && Date.parse(i.date) >= Date.parse(g.date);
    if (fresh && /ruled out|(won'?t|will not|not expected to|unlikely to) return/i.test(i.note || '')) return true;
    return /^(Out|Injured Reserve)$/.test(i.status) && !!i.date && !!g.date && Date.parse(i.date) >= Date.parse(g.date); };
  // the projection to show and count: what he has once he's ruled out
  // the projection shown under his points: before kickoff MFL's; while he plays, where he's headed (his points plus
  // his projection for the time left, the same way the team total counts him); once it's over, MFL's pre-game number
  // again for comparison. Hot, cold and bust are always judged against the pre-game projection.
  const projNow = (p, wk) => { if (ruledOut(p)) return +p.score || 0; const g = gameOf(p.id);
    if (g && g.state === 'in' && p.score != null && !dnp(p)) { const pj = projOf(p.id, wk); if (pj == null) return null;
      let left = p.gameSecondsRemaining != null && p.gameSecondsRemaining !== '' ? +p.gameSecondsRemaining : null;
      if (left == null) { const [m, s] = String(g.clock || '0:00').split(':').map(Number); left = Math.max(0, (4 - (+g.period || 1)) * 900 + (m || 0) * 60 + (s || 0)); }
      return (+p.score || 0) + pj * Math.min(1, left / 3600); }
    return g && g.state === 'post' && !dnp(p) ? projRaw(p.id, wk) : projOf(p.id, wk); };
  const PL_TAG = { nuke: 'Nuclear', hot: 'Hot', cold: 'Cold', bust: 'Bust' };
  function tier(p, wk) {
    const g = gameOf(p.id), st = state(p);
    if (dnp(p)) return null;
    if (!(g ? g.state !== 'pre' : st === 'live') || p.score == null || p.score === '') return null;
    const sc = +p.score || 0, pj = projRaw(p.id, wk) || 0, fin = (g ? g.state === 'post' : st === 'final') || ruledOut(p);
    const secs = +p.gameSecondsRemaining || 0, done = fin ? 1 : Math.max(0, Math.min(1, 1 - secs / 3600));
    const pace = done > 0 ? sc / done : 0;
    const line = NUKE[pos(p.id)];
    if (line && sc >= line) return { k: 'nuke', title: `Nuclear: ${n1(sc)} points, over the ${line}-point line for a ${pos(p.id)}` };
    // after the game, Hot marks a big game short of Nuclear: beat the projection by 5+ and reached 60% of the
    // position's Nuclear line (QB 21, RB/WR 18, TE/DEF 15)
    if (pj > 0 && (fin ? sc >= pj + 5 && sc >= (line || 25) * 0.6 : sc >= 10 && ((done >= 0.25 && pace >= pj * 1.5) || sc >= pj)))
      return { k: 'hot', title: `Hot: ${n1(sc)} points against a ${n1(pj)} projection` };
    // zero points: his photo sinks down out of its circle as the game runs; scoreless at the final, he's gone
    // (witness protection). Any point brings him back.
    // He sinks through the first three quarters; still scoreless in the fourth, he's in witness protection.
    if (sc === 0 && pos(p.id) !== 'DEF' && done > 0) { const q4 = fin || (g && +g.period >= 4) || done >= 0.75;
      return { k: q4 ? 'wp' : 'sink', drop: Math.round(Math.min(1, done / 0.75) * 85),
        title: fin ? 'Witness protection: no points this week' : q4 ? 'Witness protection: no points into the fourth quarter' : `No points yet, ${Math.round(done * 100)}% of the game gone` }; }
    // Bust: a big projection (12+) that collapsed to a quarter or less: at the final, or already with a quarter left
    if ((fin || done >= 0.75) && (sc < 0 || (pj >= 12 && sc <= pj * 0.25))) return { k: 'bust', title: `Bust: ${n1(sc)} points${pj ? ` against a ${n1(pj)} projection` : ''}` };
    // Cold: on pace for barely half his projection, from the end of the first quarter on
    if (pj >= 6 && (fin ? sc <= pj * 0.5 : done >= 0.25 && pace <= pj * 0.55)) return { k: 'cold', title: `Cold: ${n1(sc)} points against a ${n1(pj)} projection` };
    return null;
  }
  // a lineup's projected total: final players count what they scored, players yet to play their projection,
  // players in a game what they have plus their projection for the time left
  const projTotal = (f, wk) => { if (!proj || !proj[String(wk)]) return null;
    return (f.players.player || []).filter(p => p.status === 'starter').reduce((t, p) => {
      const pj = projOf(p.id, wk), st = state(p), sc = +p.score || 0;
      return t + (st === 'pre' ? (pj || 0) : st === 'live' && !ruledOut(p) ? sc + (pj || 0) * Math.min(1, (+p.gameSecondsRemaining || 0) / 3600) : sc);
    }, 0); };
  const P_AWARDS = { mvp: ['MVP', 'gold'], rookie: ['RoY', 'good'], value: ['Best Value', 'good'], waiver: ['Top Waiver', 'good'],
    high: ['High Game', 'good'], bench: ['Bench Points', 'meh'], contract: ['Worst Contract', 'meh'] };
  const T_AWARDS = { manager: ['Top Manager', 'good'], lucky: ['Luckiest', 'meh'], unlucky: ['Unluckiest', 'meh'] };
  function readHonors(j) {
    const h = { p: {}, t: {}, potw: {} }, add = (m, id, c) => { if (id) (m[id] = m[id] || []).push(c); };
    const af = (j && j.allFbp) || {};
    [['first', '1st Team', 'gold'], ['second', '2nd Team', 'silver'], ['rookie', 'Rookie Team', 'rook']].forEach(([k, l, c]) =>
      (af[k] || []).forEach(x => x.player && add(h.p, x.player.id, { l, c, title: `All-FBP ${l}` })));
    ((j && j.awards) || []).forEach(a => {
      if (P_AWARDS[a.key] && (a.list || [])[0]) add(h.p, a.list[0].id, { l: P_AWARDS[a.key][0], c: P_AWARDS[a.key][1], title: `${a.title}: ${a.why}` });
      if (T_AWARDS[a.key] && (a.teams || [])[0]) add(h.t, a.teams[0].team, { l: T_AWARDS[a.key][0], c: T_AWARDS[a.key][1], title: `${a.title}: ${a.teams[0].stat} · ${a.teams[0].sub}` });
      // Trade of the Year: the top producer this season on the winning side, while he's still on that team
      if (a.key === 'trade' && a.trade && a.trade.winner) {
        const W = a.trade.winner, cur = (W.later || {}).current, rows = ((W.later || {}).rows || []).map(r => ({ id: r.id, pts: (r.pts || {})[cur] || 0 }));
        const top = (rows.length ? rows : (W.players || []).map(x => ({ id: x.id, pts: x.pts || 0 }))).sort((x, y) => y.pts - x.pts)[0];
        if (top && top.pts > 0) add(h.p, top.id, { l: 'ToY', c: 'good', team: W.team, title: `Trade of the Year: ${a.why}` });
      }
      if (a.key === 'week') Object.entries(a.weeks || {}).forEach(([w, L]) => { if (L && L[0]) h.potw[w] = L[0].id; });
    });
    h.thru = j && j.throughWeek; h.season = j && j.season; h.final = !!(j && j.final);
    honors = h;
  }
  // award chips carry a short label too, for the compact view (1st Team → 1st)
  const CHIP_SHORT = { '1st Team': '1st', '2nd Team': '2nd', 'Rookie Team': 'Rookie', 'Top Waiver': 'Waiver', 'High Game': 'High', 'Worst Contract': 'Worst $', 'Best Value': 'Value', 'Bench Points': 'Bench' };
  const chips = list => (list || []).map(c => `<span class="lv-af ${c.c}" title="${c.title.replace(/"/g, '&quot;')}"><span class="cf">${c.l}</span><span class="cs">${CHIP_SHORT[c.l] || c.l}</span></span>`).join('');
  // compact view: a whole matchup on one phone screen (photo, name, short chip and points only), saved on this device
  let compact = false; try { compact = localStorage.getItem('fbp-sb-compact') === '1'; } catch (e) {}
  // compact view: just the All-FBP team chip (1st / 2nd), shown beside the photo
  const teamChip = (id, fid) => !honors ? '' : (honors.p[id] || []).filter(c => (!c.team || c.team === fid) && /^(1st|2nd) Team$/.test(c.l))
    .map(c => `<span class="lv-af lv-pchip ${c.c}" title="${c.title.replace(/"/g, '&quot;')}">${CHIP_SHORT[c.l]}</span>`).join('');
  const playerChips = (id, wk, fid) => !honors ? '' : chips((honors.p[id] || []).filter(c => !c.team || c.team === fid).concat(honors.potw[wk] === id ? [{ l: 'POTW', c: 'good', title: `Player of the Week, week ${wk}` }] : []));

  const onPage = () => /^#scores(\/(players|allplay))?\/?$/.test(location.hash);
  const bandOn = () => !!document.querySelector('.po-band .po-g');   // the front page's playoff game cards keep scores fresh too   // the Scoreboard and Players, not the Ticket Helper or NFL
  const n1 = v => (Math.round(v * 10) / 10).toFixed(1);
  // the week to show live: the one after the last week the league update has counted. MFL's own current week can lag
  // a day behind (it still said week 9 on Monday night after week 9 was final), so ask for the next week by number.
  let askedW = -1;
  let tkCtx = null, tkWant = false;   // the ticker's Game Day sections: {weeksPlayed, season} from the site, and whether they're on
  const CX = () => X || tkCtx;
  const nextW = () => { const x = CX(); if (!x || !x.weeksPlayed) return 0; const w = x.currentWeek || x.weeksPlayed + 1; return w <= 17 ? w : 0; };
  // the post-season: MFL's live scoring has no matchups in playoff weeks, just every team's lineup, so the bracket games
  // come from data/league-now.json (playoffs) and the teams not playing drop out. Higher seed is home.
  let PO = null;
  function withBracket(d) {
    const L = d.liveScoring;
    if ((L.matchup || []).length || !PO) return d;
    const gs = (PO.games || []).filter(g => +g.week === +L.week && g.a && g.b);
    if (!gs.length) return d;
    const fr = {}; [].concat(L.franchise || []).forEach(f => { fr[f.id] = f; });
    const m = gs.map(g => ({ label: g.label, franchise: [Object.assign({}, fr[g.a] || { id: g.a, score: '0', players: { player: [] } }, { isHome: '0' }),
                                                        Object.assign({}, fr[g.b] || { id: g.b, score: '0', players: { player: [] } }, { isHome: '1' })] }));
    return { liveScoring: Object.assign({}, L, { matchup: m }) };
  }
  function load() {
    if (loading) return;
    loading = true;
    const nw = nextW(); askedW = nw;
    const src = LIVE_URL ? LIVE_URL + (nw ? `?w=${nw}` : '') : 'data/live-sample.json';
    Promise.all([
      fetch(src, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null),
      players ? Promise.resolve(players) : FBPU.json('data/mfl/players.json'),
      PO ? Promise.resolve() : FBPU.json('data/league-now.json').then(j => { PO = (j && j.playoffs) || { games: [] }; }).catch(() => { PO = { games: [] }; }),
      loadEspn(),
      rosters ? Promise.resolve() : FBPU.json('data/mfl/rosters.json').then(j => {
        rosters = {};
        (((j || {}).rosters || {}).franchise || []).forEach(f => { rosters[f.id] = { taxi: [], ir: [], bench: [] };
          (f.player || []).forEach(pl => { if (pl.status === 'TAXI_SQUAD') rosters[f.id].taxi.push(pl.id); else if (pl.status === 'INJURED_RESERVE') rosters[f.id].ir.push(pl.id); else rosters[f.id].bench.push(pl.id); }); });
      }).catch(() => { rosters = {}; }),
      loadInjuries(),
      proj ? Promise.resolve() : FBPU.json('data/mfl/projections.json').then(j => j == null ? {} : j).then(j => { proj = (j && j.players) || {}; }).catch(() => { proj = {}; }),
      honors ? Promise.resolve() : FBPU.json('data/awards.json').then(readHonors).catch(() => { honors = { p: {}, t: {}, potw: {} }; }),
    ]).then(([d, p]) => {
      loading = false;
      if (!d || !d.liveScoring) { failed = !data; return; }
      d = withBracket(d);
      data = d; stamp = new Date(); fillGuess();
      setTimeout(() => window.dispatchEvent(new Event('fbp-live')), 0);   // the ticker's Game Day sections redraw
      if (p && !players) players = p.fields ? Object.fromEntries(Object.entries(p.players).map(([k, v]) => [k, Object.fromEntries(p.fields.map((f, i) => [f, v[i]]))])) : p;
      paint();
    }).catch(() => { loading = false; failed = !data; paint(); });
  }
  // ESPN: kickoff times and clocks by NFL team, stat lines by ESPN athlete id
  const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/';
  const TEAM = FBPU.ESPN;   // MFL team codes that differ from ESPN's (assets/common.js)
  // per week: 'live' for the current week, else the week number
  const E = {}, EW = () => E[view || 'live'] || { games: {}, stats: {} };
  let links = null;
  function loadEspn(w) {
    const e = (E[w || 'live'] = E[w || 'live'] || { games: {}, stats: {}, at: 0 });
    if (w ? e.at : Date.now() - e.at < POLL_MS - 1000) return Promise.resolve();   // an earlier week loads once
    e.at = Date.now();
    const games = e.games, stats = e.stats;
    const lk = links ? Promise.resolve(links) : FBPU.json('data/player-links.json').then(j => (links = (j && j.links) || {}));
    const lw = w || (data ? +data.liveScoring.week : nextW());
    const url = lw ? `scoreboard?seasontype=2&week=${lw}&dates=${(CX() && CX().season) || new Date().getFullYear()}` : 'scoreboard';
    return Promise.all([lk, fetch(ESPN + url).then(r => r.ok ? r.json() : null)]).then(([, sb]) => {
      if (!sb) return;
      const g = games;
      (sb.events || []).forEach(ev => {
        const st = ev.status || {}, t = st.type || {};
        const info = { id: ev.id, state: t.state, date: ev.date, detail: t.shortDetail, clock: st.displayClock, period: st.period, name: ev.shortName };
        const cs = ev.competitions[0].competitors;
        info.tids = cs.map(c => c.team.id);
        // weather (ESPN gives it before kickoff; indoor games say so), and who has the ball / red zone while live
        const comp = ev.competitions[0], wx = ev.weather || comp.weather || null, sit = comp.situation || {};
        info.wx = comp.venue && comp.venue.indoor ? { indoor: true } : wx ? { text: wx.displayValue || wx.conditionId || '', temp: wx.temperature != null ? wx.temperature : wx.highTemperature } : null;
        cs.forEach(c => { const o = cs.find(x => x !== c) || {};
          const hasBall = t.state === 'in' && sit.possession && String(sit.possession) === String(c.team.id);
          const oppBall = t.state === 'in' && sit.possession && String(sit.possession) === String((o.team || {}).id);
          g[c.team.abbreviation] = Object.assign({}, info, { pf: c.score, pa: o.score, opp: (o.team || {}).abbreviation, home: c.homeAway === 'home',
            ball: !!hasBall, rz: !!(sit.isRedZone && hasBall), defRz: !!(sit.isRedZone && oppBall), oppBall: !!oppBall }); });
      });
      // box scores only for games that have started; finished ones only once
      // game-day rosters, once a game has kicked off (inactives are set before kickoff): who was ruled out
      // game-day rosters: re-read on every refresh while a game is on (ESPN fills in actives and who has played as the game
      // goes), once more when it's over
      const ros = [...new Map(Object.values(g).filter(x => x.state === 'in' || (x.state === 'post' && !stats['ro' + x.id])).map(x => [x.id, x])).values()];
      const core = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/';
      const rosters = Promise.all(ros.map(x => Promise.all((x.tids || []).map(t => fetch(`${core}${x.id}/competitions/${x.id}/competitors/${t}/roster?limit=200`, { cache: 'no-cache' })
        .then(r => r.ok ? r.json() : Promise.reject()))).then(rs => {
          // inactive: ESPN's didNotPlay, which is the team's inactive list (about 7 a side) from kickoff on. Their "valid"
          // flag only means he hasn't been in the game yet (half the roster early on), so it doesn't count
          (stats['outs' + x.id] || []).forEach(id => { delete stats['out:' + id]; });
          const outs = [];
          rs.forEach(r => (r.entries || []).forEach(a => { if (a.didNotPlay) { stats['out:' + a.playerId] = 1; outs.push(a.playerId); } }));
          stats['outs' + x.id] = outs; stats['ro' + x.id] = 1;
        }).catch(() => null)));
      const want = [...new Set(Object.values(g).filter(x => x.state === 'in' || (x.state === 'post' && !stats['ev' + x.id])).map(x => x.id))];
      return Promise.all(want.map(id => fetch(ESPN + 'summary?event=' + id).then(r => r.ok ? r.json() : null).then(j => {
        if (!j || !j.boxscore) return;
        stats['ev' + id] = 1;
        // hurt on a play: ESPN's play-by-play says "NE-A.Brown was injured during the play", then later "Injury Update:
        // NE-A.Brown has returned to the game" if he comes back. Whoever is still hurt gets a HURT chip.
        const hurt = {}, dr = j.drives || {};
        (dr.previous || []).concat(dr.current ? [dr.current] : []).forEach(d => (d.plays || []).forEach(pl => { const t = pl.text || '';
          t.replace(/\b([A-Z]{2,3})-([A-Z])\.\s?([A-Za-z.' -]+?) was injured during the play/g, (m, tm, f, l) => { hurt[hurtKey(tm, f, l)] = 1; return m; });
          t.replace(/Injury Update:\s*([A-Z]{2,3})-([A-Z])\.\s?([A-Za-z.' -]+?) has returned/g, (m, tm, f, l) => { delete hurt[hurtKey(tm, f, l)]; return m; }); }));
        stats['hurt' + id] = hurt;
        // a defense's day comes from the other team's numbers: sacks taken, interceptions thrown, fumbles lost
        const T = (j.boxscore.teams || []).map(t => ({ ab: t.team.abbreviation, v: Object.fromEntries((t.statistics || []).reverse().map(x => [x.name, x.displayValue])) }));
        T.forEach((t, i) => { const o = T[1 - i]; if (!o) return;
          stats['def:' + t.ab] = { sk: +String(o.v.sacksYardsLost || '0').split('-')[0] || 0, int: +o.v.interceptions || 0, fr: +o.v.fumblesLost || 0, td: +t.v.defensiveTouchdowns || 0, ya: +o.v.totalYards || 0 }; });
        (j.boxscore.players || []).forEach(tm => (tm.statistics || []).forEach(cat => (cat.athletes || []).forEach(a => {
          const row = (stats[a.athlete.id] = stats[a.athlete.id] || {});
          row[cat.name] = Object.fromEntries((cat.labels || []).map((l, i) => [l, a.stats[i]]));
        })));
      }).catch(() => null)).concat(rosters));
    }).catch(() => null);
  }
  // injury designations by ESPN id: live from ESPN, refreshed every 10 minutes; the saved weekly file if that fails
  let injuries = null, injAt = 0;
  const INJ = { 'Questionable': 'Q', 'Doubtful': 'D', 'Out': 'O', 'Injured Reserve': 'IR', 'Suspension': 'SUS', 'Day-To-Day': 'DTD', 'Physically Unable to Perform': 'PUP' };
  function loadInjuries() {
    if (injuries && Date.now() - injAt < 600000) return Promise.resolve();
    injAt = Date.now();
    return fetch(ESPN + 'injuries').then(r => r.ok ? r.json() : Promise.reject()).then(j => {
      const out = {};
      (j.injuries || []).forEach(t => (t.injuries || []).forEach(i => {
        const a = i.athlete || {}; let id = a.id;
        if (!id) (a.links || []).some(l => { const m = /\/id\/(\d+)/.exec(l.href || ''); if (m) id = m[1]; return !!m; });
        if (id) out[id] = { status: i.status, note: i.shortComment || '', date: i.date || '' };
      }));
      injuries = out;
      // fill in long-term injuries ESPN's live report leaves out, from the daily snapshot
      return FBPU.json('data/espn/injuries.json').then(j => j == null ? {} : j).then(s => { Object.entries(s || {}).forEach(([k, v]) => { if (v && v.status && !out[k]) out[k] = { status: v.status, note: v.short || '' }; }); }).catch(() => {});
    }).catch(() => FBPU.json('data/espn/injuries.json').then(j => j == null ? {} : j).then(j => {
      injuries = Object.fromEntries(Object.entries(j || {}).map(([k, v]) => [k, { status: v.status, note: v.short || '' }]));
    })).catch(() => { injuries = injuries || {}; });
  }
  const injTag = id => { if (view) return null; const i = injuries && injuries[espnId(id)]; const t = i && INJ[i.status]; return t ? { t, title: `${i.status}${i.note ? ': ' + i.note : ''}` } : null; };
  const espnId = id => ((links && links[id]) || [])[0];
  // play-by-play names are "A.St. Brown": team, first initial, last name; match on letters only, suffixes dropped
  const hurtKey = (tm, f, l) => `${tm}-${f}-${String(l).toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '')}`;
  const hurtTag = p => { if (view || pos(p.id) === 'DEF') return null; const g = gameOf(p.id); if (!g || g.state !== 'in') return null;
    const H = EW().stats['hurt' + g.id]; if (!H) return null;
    const [last, first] = (info(p.id).name || '').split(',').map(s => s.trim()); if (!last || !first) return null;
    return H[hurtKey(TEAM[info(p.id).team] || info(p.id).team, first[0].toUpperCase(), last)] ? { t: 'HURT', title: 'Hurt on a play and not back yet (ESPN play-by-play)' } : null; };
  const photo = id => {
    if (pos(id) === 'DEF') { const t = TEAM[info(id).team] || info(id).team || ''; return t ? `https://a.espncdn.com/i/teamlogos/nfl/500/${t.toLowerCase()}.png` : ''; }
    return espnId(id) ? FBPU.headshot(espnId(id)) : '';
  };
  // NFL logos (ESPN), and a weather icon for a game
  const esc = s => (X && X.esc ? X.esc(s) : String(s == null ? '' : s));
  const nflImg = (ab, label) => ab ? `<img class="lv-nfl" src="https://a.espncdn.com/i/teamlogos/nfl/500/${String(ab).toLowerCase()}.png" alt="${esc(label || ab)}" title="${esc(label || ab)}">` : '';
  const wxIcon = w => { if (!w) return '';
    if (w.indoor) return '<span class="lv-wx" title="Indoors">🏟️</span>';
    const t = String(w.text || '').toLowerCase(), deg = w.temp != null ? ` · ${Math.round(w.temp)}°` : '';
    const e = /snow|flurr|sleet/.test(t) ? '🌨️' : /thunder|storm/.test(t) ? '⛈️' : /rain|shower|drizzle/.test(t) ? '🌧️' : /fog|haze|mist/.test(t) ? '🌫️'
      : /wind/.test(t) ? '💨' : /partly|mostly sunny|few clouds|intermittent/.test(t) ? '⛅' : /cloud|overcast/.test(t) ? '☁️' : /sun|clear|fair/.test(t) ? '☀️' : '🌡️';
    return `<span class="lv-wx" title="${esc((w.text || 'Weather') + deg)}">${e}</span>`; };
  // your own game order: press and hold a game, then drag it. Saved on this device as a list of franchises, so it
  // carries over to other weeks (a game sorts by whichever of its two teams sits higher on the list).
  let sbOrder = []; try { sbOrder = JSON.parse(localStorage.getItem('fbp-sb-order') || '[]'); } catch (e) {}
  const ordered = ms => { if (!sbOrder.length) return ms;
    const rk = f => { const i = sbOrder.indexOf(f); return i < 0 ? 999 : i; };
    return ms.map((m, i) => [m, i]).sort((x, y) => (Math.min(...x[0].franchise.map(f => rk(f.id))) - Math.min(...y[0].franchise.map(f => rk(f.id)))) || x[1] - y[1]).map(x => x[0]); };
  // your team's game (Settings) leads the list, unless you've dragged your own order
  const mineFirst = ms => { const me = X && X.myTeam; if (!me || sbOrder.length) return ms;
    const i = ms.findIndex(m => m.franchise.some(f => f.id === me)); return i > 0 ? [ms[i]].concat(ms.slice(0, i), ms.slice(i + 1)) : ms; };
  (function dragGames() {
    let hold = null, drag = null, sx = 0, sy = 0, swallow = false;
    const pt = e => e.touches ? e.touches[0] : e;
    const start = e => {
      const sum = e.target.closest && e.target.closest('.lv-sum'); if (!sum || (e.button != null && e.button !== 0)) return;
      const card = sum.closest('.lv-g'), list = card && card.parentElement; if (!list || !list.classList.contains('lv-list')) return;
      const p = pt(e); sx = p.clientX; sy = p.clientY;
      hold = setTimeout(() => { hold = null;
        drag = { card, list, y0: p.clientY, off0: card.offsetTop };
        card.classList.add('lv-lift'); list.classList.add('lv-dragging');
        if (navigator.vibrate) try { navigator.vibrate(12); } catch (err) {} }, 420);
    };
    const move = e => {
      const p = pt(e);
      if (hold && (Math.abs(p.clientX - sx) > 8 || Math.abs(p.clientY - sy) > 8)) { clearTimeout(hold); hold = null; }
      if (!drag) return;
      if (e.cancelable) e.preventDefault();   // dragging, not scrolling
      const { card, list } = drag;
      // move past a neighbor's midpoint and it trades places
      const sibs = [...list.children].filter(c => c !== card);
      const before = sibs.find(c => { const r = c.getBoundingClientRect(); return p.clientY < r.top + r.height / 2; });
      if (before !== card.nextElementSibling) list.insertBefore(card, before || null);
      // stay under the finger: how far it's been dragged, less how far its slot in the list has moved
      card.style.transform = `translateY(${p.clientY - drag.y0 - (card.offsetTop - drag.off0)}px)`;
      // keep the page scrolling when you drag near the edges
      if (p.clientY < 90) window.scrollBy(0, -12); else if (p.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
    };
    const end = () => {
      if (hold) { clearTimeout(hold); hold = null; }
      if (!drag) return;
      const { card, list } = drag; drag = null; swallow = true;
      card.style.transform = ''; card.classList.remove('lv-lift'); list.classList.remove('lv-dragging');
      sbOrder = [...list.querySelectorAll('.lv-g')].flatMap(c => (c.dataset.lvKey || '').split('-'));
      try { localStorage.setItem('fbp-sb-order', JSON.stringify(sbOrder)); } catch (err) {}
      setTimeout(() => { swallow = false; }, 350);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
    document.addEventListener('mousedown', start); document.addEventListener('mousemove', move); document.addEventListener('mouseup', end);
    document.addEventListener('click', e => { if (swallow && e.target.closest && e.target.closest('.lv-g')) { e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('contextmenu', e => { if (drag || hold) e.preventDefault(); });
  })();
  const gameOf = id => EW().games[TEAM[info(id).team] || info(id).team];
  // the stat line: passing, rushing, receiving, whatever he did
  // keeps a stat together ("16 car") but lets it wrap after a comma
  const keep = x => x.replace(/(,?) /g, (m, c) => c ? ', ' : '\u00a0');
  function statLine(id) {
    if (pos(id) === 'DEF') {   // points allowed, sacks, takeaways, defensive scores
      const ab = TEAM[info(id).team] || info(id).team, d = EW().stats['def:' + ab], gm = gameOf(id);
      if (!d || !gm || gm.state === 'pre') return '';
      const pl = (k, one, many) => `${k} ${k === 1 ? one : many}`;
      return [`${gm.pa != null ? gm.pa : '?'} pts allowed`, d.sk && pl(d.sk, 'sack', 'sacks'), d.int && pl(d.int, 'INT', 'INT'), d.fr && pl(d.fr, 'fum rec', 'fum rec'), d.td && pl(d.td, 'TD', 'TD')].filter(Boolean).map(keep).join('\u00a0· ');
    }
    const r = EW().stats[espnId(id)]; if (!r) return '';
    const n = v => +String(v || 0).split('/')[0] || 0, out = [];
    const ps = r.passing, ru = r.rushing, re = r.receiving, k = r.kicking;
    if (ps) out.push(`${ps['C/ATT']}, ${ps.YDS} yds${n(ps.TD) ? `, ${ps.TD} TD` : ''}${n(ps.INT) ? `, ${ps.INT} INT` : ''}`);
    const rush = ru && (n(ru.CAR) || n(ru.YDS)) ? `${ru.CAR} car, ${ru.YDS} yds${n(ru.TD) ? `, ${ru.TD} TD` : ''}` : '';
    const rec = re && (n(re.REC) || n(re.TGTS)) ? `${re.REC} rec${re.TGTS ? ` (${re.TGTS} tgt)` : ''}, ${re.YDS} yds${n(re.TD) ? `, ${re.TD} TD` : ''}` : '';
    if (pos(id) === 'WR' || pos(id) === 'TE') { if (rec) out.push(rec); if (rush) out.push(rush); } else { if (rush) out.push(rush); if (rec) out.push(rec); }
    // kick and punt returns (return yards score .05 a yard in FBP)
    [[r.kickReturns, 'KR'], [r.puntReturns, 'PR']].forEach(([x, l]) => { if (x && (n(x.NO) || n(x.YDS))) out.push(`${x.NO} ${l}, ${x.YDS} yds${n(x.TD) ? `, ${x.TD} TD` : ''}`); });
    if (k) out.push(`FG ${k.FG}, XP ${k.XP}`);
    const fl = r.fumbles && n(r.fumbles.LOST);
    if (fl) out.push(`${fl} fum lost`);
    return out.map(keep).join('\u00a0· ');   // a line break never starts with a dot, or splits "4 sacks"
  }
  // a live estimate of FBP points from ESPN's box score, for players MFL's live feed doesn't cover (free agents, taxi
  // squad, IR): MFL only posts their points once a game is final. FBP scoring (MFL rules for league 14482):
  // pass yd .04, pass TD 4, INT -2; rush/rec yd .1, rush/rec TD 6, reception 1; return yd .05, return TD 6; fumble lost -2.
  // Defense: points allowed (0 → 5 … 36+ → 0) plus yards allowed (under 200 → 5 … 500+ → 0), sack 1, INT 2, fumble
  // recovery 1, TD 6. Two-point conversions, forced fumbles, blocks and safeties aren't in the box score, so they're missed.
  function estimate(id) {
    const n = v => +String(v || 0).split('/')[0] || 0;
    if (pos(id) === 'DEF') {
      const ab = TEAM[info(id).team] || info(id).team, d = EW().stats['def:' + ab], gm = gameOf(id);
      if (!d || !gm || gm.state === 'pre' || gm.pa == null) return null;
      const pa = +gm.pa, ya = d.ya;
      const paP = pa <= 5 ? 5 : pa <= 10 ? 4 : pa <= 20 ? 3 : pa <= 29 ? 2 : pa <= 35 ? 1 : 0;
      const yaP = ya < 200 ? 5 : ya < 300 ? 4 : ya < 400 ? 3 : ya < 450 ? 2 : ya < 500 ? 1 : 0;
      return paP + yaP + d.sk + 2 * d.int + d.fr + 6 * d.td;
    }
    const r = EW().stats[espnId(id)]; if (!r) return null;
    const ps = r.passing || {}, ru = r.rushing || {}, re = r.receiving || {}, kr = r.kickReturns || {}, pr = r.puntReturns || {}, fu = r.fumbles || {};
    const v = .04 * n(ps.YDS) + 4 * n(ps.TD) - 2 * n(ps.INT) + .1 * n(ru.YDS) + 6 * n(ru.TD) + .1 * n(re.YDS) + 6 * n(re.TD) + n(re.REC)
      + .05 * (n(kr.YDS) + n(pr.YDS)) + 6 * (n(kr.TD) + n(pr.TD)) - 2 * n(fu.LOST);
    return Math.round(v * 100) / 100;
  }
  // an earlier week, shaped like MFL's live scoring: final lineups and points from the weekly results file
  function loadHist(w) {
    const need = [];
    if (!weekly) need.push(FBPU.json('data/mfl/weeklyResults.json').then(j => j == null ? {} : j).then(j => { weekly = j.weeks || {}; }));
    if (!sched) need.push(FBPU.json('data/mfl/schedule.json').then(j => j == null ? {} : j).then(j => { sched = ((j.schedule || {}).weeklySchedule) || []; }));
    return Promise.all([...need, loadEspn(w)]).then(() => {
      const wr = weekly[String(w)] || {}, wk = sched.find(x => +x.week === +w);
      const fr = f => { const t = wr[f.id] || {}, s = t.s || [], n = t.n || [];
        return { id: f.id, isHome: f.isHome, score: String(s.reduce((a, x) => a + x[1], 0)), gameSecondsRemaining: '0', playersYetToPlay: '0', playersCurrentlyPlaying: '0',
                 players: { player: [...s.map(([id, v]) => ({ id, status: 'starter', score: String(v), gameSecondsRemaining: '0' })), ...n.map(([id, v]) => ({ id, status: 'nonstarter', score: String(v), gameSecondsRemaining: '0' }))] } }; };
      const pm = ((wk || {}).matchup || []).length ? (wk.matchup) : ((PO || {}).games || []).filter(g => +g.week === +w && g.a && g.b)
        .map(g => ({ label: g.label, franchise: [{ id: g.a, isHome: '0' }, { id: g.b, isHome: '1' }] }));
      hist[w] = { liveScoring: { week: String(w), matchup: pm.map(m => ({ label: m.label, franchise: m.franchise.map(fr) })) } };
    });
  }
  // Quick points: MFL's live scoring lags ESPN's box scores by a minute or more, so between MFL updates a player's points
  // move with his ESPN stat line (FBP scoring rules, estimate() above). Only the change since MFL last moved is added,
  // so things ESPN can't see (2-point conversions and the like) stay MFL's; MFL's number takes over again as soon as it
  // changes, or after 3 minutes if the two never agree. QB/RB/WR/TE only: defenses wait for MFL.
  const QK = {};
  function quick(d) {
    if (!d || !d.liveScoring || view || weekDone()) return d;
    const now = Date.now();
    const L = d.liveScoring, out = { liveScoring: Object.assign({}, L, { matchup: (L.matchup || []).map(m => ({ label: m.label, franchise: m.franchise.map(f => {
      let add = 0;
      const pl = (f.players.player || []).map(p => {
        if (!['QB', 'RB', 'WR', 'TE'].includes(pos(p.id)) || p.score == null || p.score === '') return p;
        const g = gameOf(p.id); if (!g || g.state === 'pre') return p;
        const e = estimate(p.id); if (e == null) return p;
        const mfl = +p.score || 0;
        let r = QK[p.id];
        if (!r) r = QK[p.id] = { mfl, base: Math.min(e, mfl), at: now };   // ESPN already ahead on first look: show it
        if (mfl !== r.mfl) { const was = e - r.base; r.base += mfl - r.mfl; r.mfl = mfl; r.at = now;
          const left = e - r.base; if (Math.abs(left) < .05 || Math.sign(left) !== Math.sign(was)) r.base = e; }
        if (now - r.at > 180000) { r.base = e; r.at = now; }       // three minutes with no MFL change: trust MFL
        const q = Math.round((e - r.base) * 100) / 100;
        if (Math.abs(q) < .05) return p;
        if (p.status === 'starter') add += q;
        return Object.assign({}, p, { score: String(Math.round((mfl + q) * 100) / 100), quick: q });
      });
      return Object.assign({}, f, { score: String(Math.round(((+f.score || 0) + add) * 100) / 100), quick: Math.round(add * 100) / 100, players: Object.assign({}, f.players, { player: pl }) });
    }) })) }) };
    return Object.assign({}, d, out);
  }
  const cur = () => view ? hist[view] : quick(data);
  function showWeek(w) {
    const live = data ? +data.liveScoring.week : 0;
    view = !w || +w === live ? null : +w;
    open.clear(); openBench.clear();
    if (view && !hist[view]) { paint(); loadHist(view).then(paint).catch(paint); } else paint();
  }
  // the week is in the books once the weekly league update has counted it
  const weekDone = () => !!(data && CX() && +data.liveScoring.week <= (CX().weeksPlayed || 0));
  // fast while any NFL game is on (or about to start), slow before kickoff, stopped once the week is final
  function pace() {
    if (view || weekDone()) return 0;
    const gs = Object.values((E.live || {}).games || {});
    if (!gs.length || gs.some(g => g.state === 'in')) return POLL_MS;
    const next = Math.min(...gs.filter(g => g.state === 'pre').map(g => Date.parse(g.date)));
    return isFinite(next) && next - Date.now() < 20 * 60000 ? POLL_MS : SLOW_MS;
  }
  function poll() {
    clearTimeout(timer);
    if (!LIVE_URL) return;
    const ms = data ? pace() : POLL_MS;
    if (!ms) return;
    timer = setTimeout(() => { if ((onPage() || tkWant || bandOn()) && !document.hidden) load(); poll(); }, ms);
  }
  // back from another app or a locked phone: phones pause the timer in the background, so refresh right away
  // instead of showing the last scores until the next tick
  let hiddenAt = 0;
  const wake = () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!LIVE_URL || !(onPage() || tkWant || bandOn()) || Date.now() - hiddenAt < 3000) return;
    load(); poll();
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', e => { if (e.persisted) { hiddenAt = 0; wake(); } });
  // redraw just the scoreboard (keeps scroll position and which games are open)
  // the scoreboard's status (updated when, how often) sits beside the page title
  let statusHtml = '';
  function showStatus() {
    const a = document.getElementById('lv-asof'); if (a) a.innerHTML = statusHtml;
    const w = document.querySelector('.lv-weeks [aria-pressed="true"]');   // keep the chosen week in view in the strip
    if (w && w.parentElement.scrollWidth > w.parentElement.clientWidth) w.parentElement.scrollLeft = w.offsetLeft - w.parentElement.clientWidth / 2 + w.offsetWidth / 2;
  }
  // Game of the week (the matchups page picks it): marked on the scoreboard for that week only
  let MU = null, muAsked = false;
  const askMU = () => { if (!muAsked) { muAsked = true; FBPU.json('data/matchups.json').then(j => { MU = j; if (j) { fillGuess(); paint(); } }).catch(() => {}); } };
  // a team that hasn't set its lineup on MFL yet: the Matchups page's projected lineup (best healthy players by MFL's
  // projection) stands in, marked "Projected lineup", until the owner sets one
  function fillGuess() {
    askMU();
    const L = data && data.liveScoring; if (!L || !MU || +MU.week !== +L.week) return;
    (L.matchup || []).forEach(m => (m.franchise || []).forEach(f => {
      const P = [].concat((f.players || {}).player || []);
      if (P.some(p => p.status === 'starter')) { f.projLineup = false; return; }
      const g = (MU.games || []).find(x => x.away === f.id || x.home === f.id), T = g && g.teams && g.teams[f.id];
      const ids = (T && (T.lineup && T.lineup.length ? T.lineup : T.guess)) || []; if (!ids.length) return;
      const have = new Set(P.map(p => p.id));
      ids.forEach(id => { if (!have.has(id)) P.push({ id, status: 'starter', score: '0', gameSecondsRemaining: '3600' }); });
      P.forEach(p => { p.status = ids.includes(p.id) ? 'starter' : 'nonstarter'; });
      f.players = { player: P }; f.projLineup = true;
    }));
  }
  const isGotw = (w, x, y) => {
    askMU();
    if (!MU || +MU.week !== +w) return false;
    return (MU.games || []).some(g => g.gotw && ((g.away === x && g.home === y) || (g.away === y && g.home === x)));
  };
  // FBP journeys (data/journeys.json): who used to play for the other side, for the REVENGE GAME tag
  let JP = null, jpAsked = false;
  const journeys = () => { if (!jpAsked) { jpAsked = true; FBPU.json('data/journeys.json').then(j => { JP = j && j.players; if (JP) paint(); }).catch(() => {}); } return JP; };
  // win probability from the live projections: the projected margin against how much is still to play
  const phi = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989423 * Math.exp(-z * z / 2);
    const p = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
  const winProb = (sa, sb, pa, pb, done) => {
    if (done) return sa === sb ? 50 : sa > sb ? 100 : 0;
    if (pa == null || pb == null) return null;
    const rem = Math.max(8, Math.max(0, pa - sa) + Math.max(0, pb - sb));   // someone still to play: never a lock
    return Math.max(1, Math.min(99, Math.round(100 * phi((pa - pb) / (34 * Math.sqrt(rem / 235)))))); };
  function paint() {
    if (document.querySelector('.lv-list.lv-dragging')) return setTimeout(paint, 800);   // don't redraw under a drag
    const el = document.getElementById('lv-root');
    if (el) el.innerHTML = body(); else if (X && onPage()) X.rerender();
    showStatus();
    fitSoon();
    poll();
  }
  // a name too long for its column (narrow phone, big text) shrinks a little to fit on one line, down to 70%
  function fitNames(root) {
    (root || document).querySelectorAll('.lv-nmt').forEach(n => {
      n.style.fontSize = '';
      const td = n.closest('td'); if (!td || !td.offsetWidth) return;
      const cs = getComputedStyle(td), room = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (n.scrollWidth > room) { const fs = parseFloat(getComputedStyle(n).fontSize); n.style.fontSize = Math.max(fs * 0.7, fs * room / n.scrollWidth - 0.2) + 'px'; }
    });
  }
  // compact view: the starters stretch to fill the screen under the score header, so the whole matchup is one screenshot
  function fitCompact(root) {
    const ls = (root || document).querySelector('.lv-list.lv-compact'); if (!ls) return;
    const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 50;
    ls.querySelectorAll('.lv-g.open').forEach(g => {
      const t = g.querySelector('.lv-det .lv-fxw > .lv-t'); if (!t) return;
      t.style.removeProperty('--rowh');
      const sum = g.querySelector('.lv-sum'), bn = g.querySelector('.lv-bench > summary');
      const avail = window.innerHeight - top - sum.offsetHeight - (bn ? bn.offsetHeight + 8 : 0) - 12;
      const h = Math.max(40, Math.min(96, Math.floor(avail / (t.rows.length || 9))));
      t.style.setProperty('--rowh', h + 'px');
      t.classList.toggle('lv-big', h >= 58);
    });
  }
  const fitSoon = () => requestAnimationFrame(() => { fitNames(document.getElementById('lv-root')); fitCompact(document.getElementById('lv-root')); });
  document.addEventListener('toggle', e => { if (e.target.closest && e.target.closest('#lv-root')) fitNames(e.target); }, true);
  window.addEventListener('resize', () => { if (onPage()) fitSoon(); });

  const info = id => (players && players[id]) || {};
  const pos = id => { const p = info(id).position || ''; return p === 'Def' ? 'DEF' : p; };
  const short = id => {
    const nm = info(id).name || id;
    if (pos(id) === 'DEF') return (nm.split(',')[0] || nm).trim() + '\u00a0D';   // Jaguars D (the city is on the line below)
    const [last, first] = nm.split(',').map(s => s.trim());
    return first ? `${first[0]}. ${last}` : nm;
  };
  // his NFL team has no game this week: ESPN's scoreboard for the week has loaded and his team isn't on it
  // (MFL reports a bye as 0 seconds left, the same as a finished game). Free agents (no team) aren't on a bye.
  const onBye = id => { const t = TEAM[info(id).team] || info(id).team, G = EW().games;
    return !!t && t !== 'FA' && Object.keys(G).length >= 10 && !G[t]; };
  // a player's game: not started, in progress, final, or no game (bye)
  const state = p => { if (onBye(p.id)) return 'bye'; const s = +p.gameSecondsRemaining; return s >= 3600 ? 'pre' : s > 0 ? 'live' : 'final'; };
  const kick = iso => { const d = new Date(iso); return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); };
  const clock = p => {
    const s = +p.gameSecondsRemaining, g = gameOf(p.id);
    if (onBye(p.id)) return 'Bye';
    if (s >= 3600) return g && g.state === 'pre' ? kick(g.date) : 'Yet to play';
    if (s <= 0) return 'Final';
    const q = Math.min(4, Math.floor((3600 - s) / 900) + 1), left = s - (4 - q) * 900;
    return `Q${q} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  };
  // starters in lineup order: QB, RB, RB, WR, WR, TE, FLEX, DEF
  // MFL lists starters in a changing order (by points), so slots are filled in a fixed order instead: highest
  // projection first (then player id), so the extra RB/WR/TE in FLEX stays put as scores change
  function lineup(f) {
    const wk = view || +((data || {}).liveScoring || {}).week;
    const st = (f.players.player || []).filter(p => p.status === 'starter')
      .sort((a, b) => ((projOf(b.id, wk) || 0) - (projOf(a.id, wk) || 0)) || (a.id < b.id ? -1 : 1));
    const left = st.slice(), out = [];
    for (const s of SLOTS) {
      const ok = s === 'FLEX' ? ['RB', 'WR', 'TE'] : [s];
      const i = left.findIndex(p => ok.includes(pos(p.id)));
      out.push({ slot: s, p: i >= 0 ? left.splice(i, 1)[0] : null });
    }
    left.forEach(p => out.push({ slot: pos(p.id), p }));
    return out;
  }
  const bench = f => (f.players.player || []).filter(p => p.status !== 'starter').sort((a, b) => b.score - a.score);
  // taxi squad and IR players aren't in MFL's live scoring: their game state comes from ESPN, no points
  const extra = (f, kind) => ((rosters || {})[f.id] || {})[kind] ? rosters[f.id][kind].filter(id => !(((f.players || {}).player) || []).some(x => x.id === id)).map(id => {
    const g = gameOf(id), secs = !g ? 0 : g.state === 'pre' ? 3600 : g.state === 'post' ? 0 : Math.max(1, (4 - Math.min(4, g.period || 1)) * 900 + (String(g.clock || '0:00').split(':').reduce((m, x) => m * 60 + (+x || 0), 0)));
    // MFL leaves them out, so a taxi player's points come from ESPN's box score (FBP scoring) once his game kicks off;
    // IR players don't score
    const e = kind === 'taxi' && g && g.state !== 'pre' ? estimate(id) : null;
    return { id, status: kind, score: e == null ? null : String(e), est: e != null, gameSecondsRemaining: String(secs) };
  }) : [];
  const counts = f => ({ live: +f.playersCurrentlyPlaying || 0, pre: +f.playersYetToPlay || 0 });

  function body() {
    if (failed) return '<p class="error">The scoreboard didn’t load. Refresh the page to try again.</p>';
    if (!data) return '<p class="loading">Loading the scoreboard…</p>';
    const esc = X.esc, liveW = +data.liveScoring.week, shownW = view || liveW;
    // week picker: every week so far, the current week by default
    const maxW = Math.max(liveW, X.weeksPlayed || 0);
    const picker = `<div class="lv-weeks" role="group" aria-label="Week">${Array.from({ length: maxW }, (_, i) => i + 1).map(w =>
      `<button type="button" data-lv-week="${w}" aria-pressed="${w === shownW}"${w === liveW ? ' title="Current week"' : ''}>${w}</button>`).join('')}</div>`;
    if (view && !hist[view]) return picker + '<p class="loading">Loading week ' + view + '…</p>';
    const L = cur().liveScoring;
    if (X.mode === 'players') return picker + playersBody(L, shownW);
    if (X.mode === 'allplay') return picker + allPlayBody(L, shownW, liveW);
    const tm = id => X.teams[id] || {};
    const seedOf = id => ((X.seeds || []).find(x => x.id === id) || {}).seed;
    const seed = id => !view && seedOf(id) ? `<span class="lv-seed${seedOf(id) > 3 ? ' wc' : ''}" title="${seedOf(id)} seed if the season ended today">${seedOf(id)}</span>` : '';
    // record, place in the division and last-3 average (from the weekly league update)
    const ord = FBPU.ord;
    const stand = id => (X.standings || []).find(t => t.id === id);
    const upTo = g => !view || g[0] <= view;   // an earlier week shows the record and L3 as of that week
    const l3 = id => { const sc = (X.games || []).filter(g => upTo(g) && (g[1] === id || g[3] === id)).sort((x, y) => x[0] - y[0]).slice(-3).map(g => g[1] === id ? g[2] : g[4]);
      return sc.length ? n1(sc.reduce((x, y) => x + y, 0) / sc.length) : ''; };
    const recAt = id => { let w = 0, l = 0, t = 0; (X.games || []).filter(g => upTo(g) && (g[1] === id || g[3] === id)).forEach(g => {
      const me = g[1] === id ? g[2] : g[4], op = g[1] === id ? g[4] : g[2]; me > op ? w++ : me < op ? l++ : t++; }); return `${w}-${l}${t ? '-' + t : ''}`; };
    const meta = id => { if (view) return `${recAt(id)} after week ${view}${l3(id) ? ` · L3 ${l3(id)}` : ''}`;
      const t = stand(id); if (!t) return '';
      return `${t.w}-${t.l}${t.t ? '-' + t.t : ''} · ${ord(t.divisionRank)} ${esc(t.divisionName || '')}${l3(id) ? ` · L3 ${l3(id)}` : ''}`; };
    // the week's highest and lowest scores, live
    // 🥶 only goes to a team that has had someone play: a 0 because nobody's kicked off yet isn't a low score
    const kicked = f => (f.players.player || []).some(p => { if (p.status !== 'starter') return false; const g = gameOf(p.id); return g ? g.state !== 'pre' : state(p) === 'live'; });
    const all = L.matchup.flatMap(m => m.franchise.map(f => +f.score)), hi = Math.max(...all);
    const played = L.matchup.flatMap(m => m.franchise.filter(kicked).map(f => +f.score)), lo = played.length ? Math.min(...played) : -1;
    // (the frozen-man photo for the week's coldest starter is retired for now; assets/players/coldest.jpg is kept)
    const heat = f => +f.score === hi && hi > 0 ? '<span class="lv-heat" title="Highest score this week">🔥</span>' : +f.score === lo && hi > lo && kicked(f) ? '<span class="lv-heat" title="Lowest score this week">🥶</span>' : '';
    // Beta (the Scoreboard Shade page): the week's hottest lineup burns along its outside edge, the coldest one ices over
    // a player's own stretch of the edge: on a hot team the flames flare behind a hot player, die to embers and steam
    // behind a cold one and go out (ash) behind a bust; on a cold team the ice melts and drips behind a hot player, is
    // just water behind a nuclear one, and freezes deeper behind a bust
    const fxv = (p, team) => { const k = (p && tier(p, shownW) || {}).k;
      if (team === 'fire') return k === 'nuke' || k === 'hot' ? 'flare' : k === 'cold' || k === 'sink' ? 'embers' : k === 'bust' || k === 'wp' ? 'ash' : 'fire';
      return k === 'nuke' ? 'water' : k === 'hot' ? 'melt' : k === 'bust' || k === 'wp' ? 'deep' : 'ice'; };
    // (off for now: Paul wanted to see the Shade without fire and ice; set FX_ON to bring it back)
    const FX_ON = false;
    const fx = f => !X.shade || !FX_ON ? '' : +f.score === hi && hi > 0 ? 'fire' : +f.score === lo && hi > lo && kicked(f) ? 'ice' : '';
    // a team's bar color: its primary, or its secondary when the primary is near white
    const lum = h => { h = String(h || '#888').replace('#', ''); return (0.299 * parseInt(h.slice(0, 2), 16) + 0.587 * parseInt(h.slice(2, 4), 16) + 0.114 * parseInt(h.slice(4, 6), 16)) / 255; };
    // of the team's two colors, the one closest to a mid tone, so it shows on light and dark backgrounds alike
    // a team can name its own scoreboard color, and the ink for its MY MATCHUP badge (THOT: black, with gold letters)
    const SB = { THOT: ['#111111', '#EEC816'] };
    const barColor = id => { const t = tm(id); if (SB[t.abbr]) return SB[t.abbr][0]; const c = [t.primary, t.secondary].filter(x => /^#[0-9a-f]{6}$/i.test(x || ''));
      return c.length ? c.sort((x, y) => Math.abs(lum(x) - 0.5) - Math.abs(lum(y) - 0.5))[0] : 'var(--muted)'; };
    // two teams' bar colors, never green next to yellow (Paul's rule): the yellow side switches to its other color, or gray
    const hue = h => { h = String(h).replace('#', ''); const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (!/^[0-9a-f]{6}$/i.test(h) || mx - mn < 0.15) return -1; const d = mx - mn; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360; };
    const isY = c => { const x = hue(c); return x >= 40 && x < 70; }, isG = c => { const x = hue(c); return x >= 70 && x < 170; };
    const barPair = (a, b) => {
      let ca = barColor(a), cb = barColor(b);
      const alt = (id, now) => { const t = tm(id); return [t.primary, t.secondary].find(x => /^#[0-9a-f]{6}$/i.test(x || '') && x !== now && !isY(x) && !isG(x)) || 'var(--muted)'; };
      if (isY(ca) && isG(cb)) ca = alt(a, ca); else if (isY(cb) && isG(ca)) cb = alt(b, cb);
      return [ca, cb];
    };
    // last season's champion: a trophy on the logo's outer bottom corner (opposite the seed)
    const champIco = id => { const c = window.FBP && FBP.champ && FBP.champ(); return c && c.f === id ? `<span class="lv-champ" title="${c.year} FBP champion">🏆</span>` : ''; };
    const logo = id => tm(id).logo ? `<img class="lv-lg" src="${tm(id).logo}" alt="">` : `<span class="lv-lg">${esc(tm(id).abbr || '')}</span>`;
    // the labels over a game, highest first: CHAMPIONSHIP PREVIEW (the 1 and 2 seeds) or GAME OF THE WEEK, MY MATCHUP,
    // then this week's context: PLAYOFF PREVIEW (both teams 75%+ to make the playoffs), PLAYOFF STAKES (a win or
    // loss moves either team's odds 15+ points), REVENGE GAME (a starter facing the team that traded or released him in
    // the past year), DRAFT STAKES (two bottom-six teams within two picks; the 1.01 BOWL for picks 1 and 2) and, when nothing else applies, DIVISION RIVALRY. Two show at most.
    const gameTags = (m, a, b, wk, gotw, mine) => {
      const out = [], abbr = id => tm(id).abbr || X.nameOf(id);
      // post-season games carry their round from the bracket: that's the only label besides My matchup
      if (m.label) { out.push(['gold', m.label === 'Championship' ? 'FBP Championship' : m.label, `${abbr(a.id)} (${seedOf(a.id)} seed) vs ${abbr(b.id)} (${seedOf(b.id)} seed)`]); if (mine) out.push(['mine', 'My matchup', 'Your team (Settings)']); return out; }
      const champ = !view && [seedOf(a.id), seedOf(b.id)].sort().join() === '1,2';
      if (champ) out.push(['gold', 'Championship preview', `The 1 and 2 seeds if the season ended today${gotw ? ', and the game of the week' : ''}`]);
      else if (gotw) out.push(['gold', 'Game of the week', 'Picked on the Matchups page']);
      if (mine) out.push(['mine', 'My matchup', 'Your team (Settings)']);
      if (view) return out;
      const g = MU && +MU.week === +wk && (MU.games || []).find(g => (g.away === a.id && g.home === b.id) || (g.away === b.id && g.home === a.id));
      const po = id => g && g.teams[id] && g.teams[id].playoff;
      if (g && po(a.id) >= 75 && po(b.id) >= 75) out.push(['pp', 'Playoff preview', `${abbr(a.id)} ${Math.round(po(a.id))}% and ${abbr(b.id)} ${Math.round(po(b.id))}% to make the playoffs`]);
      else if (g) { const sw = id => { const t = g.teams[id]; return t && t.ifWin && t.ifLoss ? [t.ifWin[0] - t.ifLoss[0], t.ifWin[0], t.ifLoss[0]] : [0]; };
        const big = [a.id, b.id].map(id => [id, sw(id)]).sort((x, y) => y[1][0] - x[1][0])[0];
        if (big[1][0] >= 15) out.push(['po', 'Playoff stakes', `${abbr(big[0])} make the playoffs ${Math.round(big[1][1])}% of the time with a win, ${Math.round(big[1][2])}% with a loss`]); }
      const JPs = journeys(), yr = Date.now() / 1000 - 365 * 86400;
      rv: if (JPs) for (const [f, o] of [[a, b], [b, a]]) for (const p of (f.players.player || [])) {
        if (p.status !== 'starter' || pos(p.id) === 'DEF') continue;
        const st = ((JPs[p.id] || {}).st || []).filter(s => s[0] === o.id && (s[6] === 'T' || s[6] === 'R') && s[5] >= yr).pop();
        if (st) { out.push(['rv', 'Revenge game', `${short(p.id)} faces ${abbr(o.id)}, who ${st[6] === 'T' ? 'traded' : 'released'} him`]); break rv; } }
      const D = X.draftOrder || [], pk = id => (D.find(d => d.id === id) || {}).pick;
      if (pk(a.id) && pk(b.id) && pk(a.id) <= 6 && pk(b.id) <= 6 && Math.abs(pk(a.id) - pk(b.id)) <= 2)
        out.push(['dr', [a.id, b.id].sort().join() === '0006,0008' ? 'Toilet Bowl' : pk(a.id) + pk(b.id) === 3 ? '1.01 Bowl' : 'Draft stakes', `${abbr(a.id)} pick ${pk(a.id)} and ${abbr(b.id)} pick ${pk(b.id)} in the draft order right now${pk(a.id) + pk(b.id) === 3 ? ': the loser has the inside track to the 1.01' : ''}`]);   // picks 1 and 2: the 1.01 Bowl
      const da = (stand(a.id) || {}).divisionName, db = (stand(b.id) || {}).divisionName;
      if (da && da === db && !out.length) out.push(['dv', 'Division rivalry', `Both in the ${da}`]);   // only when nothing else applies
      return out; };
    const game = (m, gi) => {
      const fs = m.franchise.slice().sort((a, b) => (+a.isHome) - (+b.isHome));   // away on the left
      const [a, b] = fs, sa = +a.score, sb = +b.score, ca = counts(a), cb = counts(b);
      const done = !ca.live && !ca.pre && !cb.live && !cb.pre;
      const lead = sa === sb ? '' : sa > sb ? 'a' : 'b';
      const live = ca.live + cb.live, pre = ca.pre + cb.pre;
      const mid = done ? 'Final' : [live ? `${live} playing` : '', pre ? `${pre} to play` : ''].filter(Boolean).join(' · ');
      const key = `${a.id}-${b.id}`, isOpen = open.has(key);
      // who's winning: the bar tips toward the leader, by how much he leads (a 50-point lead nearly fills it)
      const diff = sa - sb, share = sa + sb ? Math.max(6, Math.min(94, 50 + diff)) : 50;
      const tip = !sa && !sb ? 'Not started' : diff ? `${esc(X.nameOf(diff > 0 ? a.id : b.id))} ${done ? 'won' : 'leads'} by ${n1(Math.abs(diff))}` : 'Tied';
      const pa = projTotal(a, shownW), pb = projTotal(b, shownW), showProj = pa != null && pb != null && (!done || view);
      // the bar under VS: each side's chance to win (from the projections), or once it's over, who won; without
      // projections it falls back to the lead, tipping toward the leader (a 50-point lead nearly fills it)
      const wp = winProb(sa, sb, pa, pb, done);
      const wa = wp == null ? share : done ? (sa + sb ? Math.max(6, Math.min(94, 50 + diff)) : 50) : wp;
      // under the bar: once it's over, who won and by how much; until then how many each side still has playing or to play
      const lft = c => c.live + c.pre;
      const cap = done ? `<b>${diff ? `${esc(tm(diff > 0 ? a.id : b.id).abbr || '')} by ${n1(Math.abs(diff))}` : 'Tie'}</b> · Final`
        : `<span title="Players playing or still to play: ${esc(X.nameOf(a.id))} ${lft(ca)}, ${esc(X.nameOf(b.id))} ${lft(cb)}">${lft(ca)}/${lft(cb)}</span>`;
      const lab = v => done ? '' : wp == null ? '' : `${v}%`;
      const wtip = done ? tip : wp == null ? tip : `Chance to win from MFL’s projections: ${esc(X.nameOf(a.id))} ${wp}%, ${esc(X.nameOf(b.id))} ${100 - wp}%`;
      // one row: away % | bar | home %, and under it what the bar is ("Win chance") with how many are still to play
      const [bca, bcb] = barPair(a.id, b.id);
      const bar = `<span class="lv-wp${done ? ' done' : ''}" role="img" aria-label="${wtip}" title="${wtip}"><b class="${wa > 50 ? 'up' : ''}">${lab(wa)}</b><span class="lv-tug"><i class="${wa < 50 ? 'trail' : ''}" style="width:${wa}%;background:${bca}"></i><i class="${wa > 50 ? 'trail' : ''}" style="width:${100 - wa}%;background:${bcb}"></i>${done ? '' : '<em></em>'}</span><b class="${wa < 50 ? 'up' : ''}">${lab(100 - wa)}</b></span>`;
      const line = `<small class="lv-cap">${cap}</small>`;
      const projLine = v => showProj ? `<small class="lv-pjt" title="${view ? 'MFL’s projection before the games' : 'MFL’s projection: points so far plus the projection for what’s left'}">${n1(v)}</small>` : '';
      // the seed sits on the logo's inside bottom corner; the projection sits under the score
      const side = (f, cls) => `<span class="lv-side ${cls}${lead === cls ? ' lead' : ''}"><span class="lv-lgw">${logo(f.id)}${seed(f.id)}${heat(f)}${champIco(f.id)}</span><span class="lv-sc"><b>${n1(+f.score)}</b>${projLine(cls === 'a' ? pa : pb)}</span></span>`;
      const la = lineup(a), lb = lineup(b);
      // one player's two cells, mirrored on the right side: name | points  slot  points | name
      const cell = (p, cls, slot) => {
        if (!p) { const nm = `<td class="lv-p ${cls} empty">—</td>`, pt = `<td class="lv-pts ${cls}"></td>`; return cls === 'a' ? nm + pt : pt + nm; }
        // FBP's own IR counts even when ESPN no longer lists the injury
        const st = state(p), ph = photo(p.id), inj = (dnp(p) ? (inactive(p) ? { t: 'IN', title: 'Inactive: didn’t play this game' } : injTag(p.id)) : null) || (ruledOut(p) ? null : hurtTag(p)) || injTag(p.id) || (p.status === 'ir' ? { t: 'IR', title: 'On FBP injured reserve' } : null);
        const tag = playerChips(p.id, shownW, (cls === 'a' ? a : b).id) + FBPU.tbChip(p.id) + (inj ? `<span class="lv-inj" title="${esc(inj.title)}">${inj.t}</span>` : '');
        const turk = turkeyGame(p.id, shownW); const tagT = turk ? `<span class="lv-turkey" title="${esc(turk)}">🦃</span>` : '';
        // his photo opens his Player Page; its back arrow returns here, to this matchup
        const img = `<a class="lv-pha" href="#now/team/${(cls === 'a' ? a : b).id}/${p.id}" title="Player Page" aria-label="Player Page">${photoHtml(p, shownW, (cls === 'a' ? a : b).id)}</a>`;
        // bottom row: position (only when it isn't the slot's, as in FLEX or the bench), his NFL team's logo, the game clock, then the opponent (vs at home, @ away) and the
        // weather, toward the middle of the matchup
        const g = gameOf(p.id), myT = TEAM[info(p.id).team] || info(p.id).team;
        const wx = g && g.state !== 'post' ? wxIcon(g.wx) : '';
        // his team and the opponent sit together as one matchup (BUF @ MIA as logos), then the clock
        // his team first either way, weather on the inside: left side "BUF @ MIA ☀", right side "☀ BUF @ MIA"
        // once his game kicks off, each team's score sits by its logo (his team's score bold): "BUF 24 @ MIA 17"
        const vs = g && g.opp ? (g.home ? 'vs' : '@') : '', on = g && g.state !== 'pre' && g.pf != null;
        const me = myT ? nflImg(myT, info(p.id).team) + (on ? `<b class="lv-gs">${esc(String(g.pf))}</b>` : '') : '';
        const them = vs ? nflImg(g.opp) + (on ? `<span class="lv-gs">${esc(String(g.pa))}</span>` : '') : '';
        const mu = !myT ? '' : `<span class="lv-opp">${!vs ? me : cls === 'a' ? me + vs + them + wx : wx + me + vs + them}</span>`;
        const bottom = [slot === pos(p.id) ? '' : pos(p.id), mu, `<span class="lv-st ${st}">${clock(p)}</span>`].filter(Boolean);
        // his half of the row is tinted: orange while his game is on, green while his team has the ball (a defense: while
        // the other team has it), red in the red zone (his offense there, or his defense defending it), grey once it's over
        const isD = pos(p.id) === 'DEF', live = g && g.state === 'in';
        const rzOn = live && (isD ? !g.ball && g.defRz : g.ball && g.rz), posOn = live && !rzOn && (isD ? !g.ball && g.oppBall : g.ball);
        const rzc = rzOn ? ' lv-inrz' : posOn ? ' lv-inpos' : '';
        const nm = `<td class="lv-p ${cls} ${st}${rzc}"><div class="lv-pc"><span class="lv-phw"><span class="lv-phx">${img}</span>${teamChip(p.id, (cls === 'a' ? a : b).id)}</span><span class="lv-who"><span class="lv-nm"><span class="lv-nmt">${esc(short(p.id))}</span>${tag}${tagT}</span><span class="lv-ext"><small class="lv-bot">${bottom.join('')}</small>${statLine(p.id) ? `<small class="lv-stat">${esc(statLine(p.id))}</small>` : ''}</span></span></div></td>`;
        const pj = projNow(p, shownW);
        // before kickoff the projection stands in, muted; once he plays, his points with the projection under them
        const pt = `<td class="lv-pts ${cls} ${st}${rzc}">${st === 'pre' || p.score == null ? (pj != null ? `<span class="lv-pre" title="MFL projection">${n1(pj)}</span><small class="lv-pj0">proj</small>` : '–')
          : p.est ? `<span class="lv-quick" title="From ESPN’s box score: MFL doesn’t score taxi squad players">${n1(+p.score)}</span>` + (pj != null && st !== 'bye' && (st !== 'final' || view) ? `<small class="lv-pj">${n1(pj)}</small>` : '')
          : (p.quick ? `<span class="lv-quick" title="Includes ${n1(p.quick)} from ESPN’s box score that MFL hasn’t posted yet">${n1(+p.score)}</span>` : n1(+p.score)) + (pj != null && st !== 'bye' && (st !== 'final' || view) ? `<small class="lv-pj" title="${st === 'live' ? 'Projected finish: his points plus his MFL projection for the time left' : 'MFL projection'}">${n1(pj)}</small>` : '')}</td>`;
        return cls === 'a' ? nm + pt : pt + nm;
      };
      const rx = (k, cl) => { const c = [openRows.has(`${a.id}-${b.id}-${k}`) ? 'lv-rx' : '', cl || ''].filter(Boolean).join(' ');
        return ` data-lvr="${a.id}-${b.id}-${k}"${c ? ` class="${c}"` : ''}`; };
      // Beta: each starter's stretch of his team's fire or ice reacts to him (see fxv)
      const fa = fx(a), fb = fx(b);
      const fxc = (pa, pb) => [fa ? 'fxa-' + fxv(pa, fa) : '', fb ? 'fxb-' + fxv(pb, fb) : ''].filter(Boolean).join(' ');
      const rows = la.map((r, i) => { const o = lb[i] || {}; return `<tr${rx('s' + i, fxc(r.p, o.p))}>${cell(r.p, 'a', r.slot)}<td class="lv-slot">${r.slot}</td>${cell(o.p, 'b', o.slot || r.slot)}</tr>`; }).join('');
      // bench, then taxi squad, then IR, each side listed in its own column
      const group = (xa, xb, lbl) => Array.from({ length: Math.max(xa.length, xb.length) }, (_, i) =>
        `<tr class="lv-r-${lbl.toLowerCase()}${openRows.has(`${a.id}-${b.id}-${lbl}${i}`) ? ' lv-rx' : ''}" data-lvr="${a.id}-${b.id}-${lbl}${i}">${xa[i] ? cell(xa[i], 'a') : '<td></td><td></td>'}<td class="lv-slot">${lbl}</td>${xb[i] ? cell(xb[i], 'b') : '<td></td><td></td>'}</tr>`).join('');
      const benchRows = group(bench(a), bench(b), 'BN') + (view ? '' : group(extra(a, 'taxi'), extra(b, 'taxi'), 'TX') + group(extra(a, 'ir'), extra(b, 'ir'), 'IR'));
      const left = f => { const c = counts(f); if (!view && f.projLineup) return '<span class="lv-projl" title="No lineup set on MFL yet: the best healthy players by MFL’s projection">Projected lineup</span>'; return c.live || c.pre ? `${c.live ? `${c.live} playing` : ''}${c.live && c.pre ? ', ' : ''}${c.pre ? `${c.pre} to play` : ''}` : 'Done'; };
      const gotw = isGotw(shownW, a.id, b.id), mine = X.myTeam && (a.id === X.myTeam || b.id === X.myTeam);
      const champ = !view && [seedOf(a.id), seedOf(b.id)].sort().join() === '1,2';
      const tags = gameTags(m, a, b, shownW, gotw, mine).slice(0, 2);
      return `<article class="card lv-g${isOpen ? ' open' : ''}${gotw || champ ? ' lv-gotw' : ''}${mine ? ' lv-mine' + (lum(barColor(X.myTeam)) < .15 ? ' lv-mine-dk' : '') : ''}" data-lv-key="${key}"${mine ? ` style="--mine:${barColor(X.myTeam)};--mine-ink:${(SB[tm(X.myTeam).abbr] || [])[1] || (lum(barColor(X.myTeam)) > .6 ? '#1a1a1a' : '#fff')}"` : ''}>${X.turkey ? turkeyDeco(gi) : ''}
        <button type="button" class="lv-sum" data-lv="${key}" aria-expanded="${isOpen}">
          ${side(a, 'a')}<span class="lv-mid"><span class="lv-tags">${tags.map(t => `<span class="lv-ctx ${t[0]}" title="${esc(t[2])}">${t[1]}</span>`).join('')}</span>${bar}${line}</span>${side(b, 'b')}
          <span class="lv-metarow"><small>${meta(a.id)}</small><small>${meta(b.id)}</small></span>
        </button>
        <div class="lv-det"${isOpen ? '' : ' hidden'}>
          <div class="lv-names"><b>${seed(a.id)}${esc(X.nameOf(a.id))}${honors ? chips(honors.t[a.id]) : ''}</b><b>${honors ? chips(honors.t[b.id]) : ''}${esc(X.nameOf(b.id))}${seed(b.id)}</b></div>
          <div class="lv-names lv-left"><small>${left(a)}</small><small>${left(b)}</small></div>
          <div class="lv-fxw"><table class="lv-t"><tbody>${rows}</tbody></table></div>
          ${benchRows ? `<details class="lv-bench"${openBench.has(key) ? ' open' : ''} data-lv-bench="${key}"><summary>${view ? 'Bench' : 'Bench, taxi squad and IR'}</summary><table class="lv-t"><tbody>${benchRows}</tbody></table></details>` : ''}
        </div></article>`;
    };
    const any = L.matchup.length;
    const t = stamp ? stamp.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '';
    const p = pace();
    const status = view ? `<b>Week ${view} final</b>` : data.sample ? '<b>Sample data.</b> Live scores start once the relay is set up.'
      : !p ? `<b>Final.</b> Week ${esc(L.week)} is in the books.`
      : p === SLOW_MS ? `Updated ${t} · checks every 5 min until kickoff` : `<b>Live</b> · updated ${t} · every ${POLL_MS / 1000}s`;
    statusHtml = status;
    return `${X.turkey ? turkeyBanner(L, shownW) : ''}<div class="lv-bar lv-topbar">${picker}
        <span class="lv-btns"><button type="button" class="lv-all lv-cmp" data-lv-cmp aria-pressed="${compact}">Compact</button><button type="button" class="lv-all" data-lv-all="${open.size === any ? 'close' : 'open'}">${open.size === any ? 'Collapse all' : 'Expand all'}</button></span></div>
      <div class="lv-list lv-t2${compact ? ' lv-compact' : ''}">${mineFirst(ordered(L.matchup)).map(game).join('')}</div>
      ${honors && honors.thru ? `<p class="rf-foot lv-foot">Award chips (1st Team, MVP, RoY, ToY and the rest) show who ${honors.final ? `won each <a href="#awards">award</a> in the ${esc(String(honors.season || ''))} regular season.` : `holds each <a href="#awards">award</a> through week ${honors.thru} of the ${esc(String(honors.season || ''))} season. The awards aren’t final until the regular season ends, so the chips can change from week to week.`}</p>` : ''}`;
  }

  // Game Day > Players: the week's top scorers at each position among every FBP-rostered player, starters and bench,
  // live. Only players whose NFL game has kicked off are ranked.
  // every player's points for a week, through the relay (?t=all): free agents, plus taxi squad and IR players,
  // who aren't in MFL's live scoring. A relay without ?t=all falls back to ?t=fa (free agents only).
  const fa = {}, faAt = {}; let faMissing = false, faAll = true;
  // the Rostered players only checkbox (off by default; remembered on this device)
  // who to show: All players, Free agents only, Rostered only, Starters only (remembered on this device)
  const PL_SHOW = [['all', 'All players'], ['fa', 'Free agents'], ['ro', 'Rostered'], ['st', 'Starters']];
  let plShow = 'all'; try { plShow = localStorage.getItem('fbp-players-show') || (localStorage.getItem('fbp-players-ro') === '1' ? 'ro' : 'all'); } catch (e) {}
  if (!PL_SHOW.some(x => x[0] === plShow)) plShow = 'all';
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-pl-show]'); if (!b) return;
    plShow = b.dataset.plShow; try { localStorage.setItem('fbp-players-show', plShow); } catch (err) {} paint(); });
  function loadFa(w) {
    if (!LIVE_URL || faMissing || (faAt[w] && Date.now() - faAt[w] < 60000)) return;
    faAt[w] = Date.now();
    fetch(`${LIVE_URL}?t=${faAll ? 'all' : 'fa'}&w=${w}`, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(j => {
      if (!j || !j.playerScores) { if (j && j.liveScoring) { if (faAll) { faAll = false; faAt[w] = 0; loadFa(w); } else faMissing = true; } return; }
      fa[w] = [].concat(j.playerScores.playerScore || []).filter(x => players && players[x.id]).map(x => ({ id: x.id, score: x.score, fa: !faAll || x.isAvailable === '1' }));
      if (X && X.mode === 'players') paint();
    }).catch(() => {});
  }
  // whose roster a player is on (today's rosters): taxi squad, IR, or the active roster ('bench'). The active roster
  // matters in the playoffs, when teams on a bye or out of it aren't in the week's lineups at all.
  const reserveOf = id => { for (const [f, r] of Object.entries(rosters || {})) { if (r.taxi.includes(id)) return [f, 'taxi']; if (r.ir.includes(id)) return [f, 'ir']; if ((r.bench || []).includes(id)) return [f, 'bench']; } return null; };
  // a free agent's game clock in MFL's terms (seconds left out of 3600), from ESPN's scoreboard
  const faSecs = id => { const g = gameOf(id); if (!g) return 0; if (g.state === 'post') return 0; if (g.state !== 'in') return 3600;
    const [m, sec] = String(g.clock || '0:00').split(':').map(Number); return Math.max(0, (4 - Math.min(4, +g.period || 1)) * 900 + (m || 0) * 60 + (sec || 0)); };
  const PL_POS = [['QB', 'Quarterbacks', 5], ['RB', 'Running backs', 8], ['WR', 'Wide receivers', 8], ['TE', 'Tight ends', 5], ['DEF', 'Defenses', 5]];
  const plMore = new Set();
  function playersBody(L, wk) {
    const esc = X.esc, tm = id => X.teams[id] || {};
    const flogo = id => tm(id).logo ? `<img class="pl-fbp" src="${tm(id).logo}" alt="" title="${esc(X.nameOf(id))}">` : `<span class="pl-fbp">${esc(tm(id).abbr || '')}</span>`;
    const nlogo = id => { const t = TEAM[info(id).team] || info(id).team; return t ? `<img class="pl-nfl" src="https://a.espncdn.com/i/teamlogos/nfl/500/${String(t).toLowerCase()}.png" alt="" onerror="this.remove()">` : ''; };
    const SLOT = { starter: ['S', 'Starter'], taxi: ['T', 'Taxi squad'], ir: ['IR', 'Injured reserve'] };
    const slot = st => { const [k, t] = SLOT[st] || ['B', 'Bench']; return `<span class="pl-sl ${k.toLowerCase()}" title="${t}">${k}</span>`; };
    const onField = p => { const g = gameOf(p.id); return (g ? g.state !== 'pre' : state(p) === 'live') && !dnp(p); };
    const all = [];
    L.matchup.forEach(m => m.franchise.forEach(f => (f.players.player || []).forEach(p => { if (onField(p)) all.push(Object.assign({ fid: f.id }, p)); })));
    loadFa(wk);
    const seen = new Set(all.map(p => p.id));
    (fa[wk] || []).forEach(x => { if (seen.has(x.id)) return;
      const rs = x.fa ? null : reserveOf(x.id);
      if (!x.fa && !rs) return;                       // rostered, but not in this week's lineups or on a taxi squad/IR
      const p = { id: x.id, score: x.score, status: rs ? rs[1] : 'fa', fid: rs ? rs[0] : null, gameSecondsRemaining: String(faSecs(x.id)) };
      if (onField(p)) all.push(p); });
    // games still going (or just ended): MFL hasn't posted free agents', taxi or IR players' points yet, so estimate them
    if (!view && players) {
      all.forEach(p => seen.add(p.id));
      Object.keys(players).forEach(id => {
        if (seen.has(id) || !PL_POS.some(x => x[0] === pos(id))) return;
        const g = gameOf(id); if (!g || g.state === 'pre') return;
        const sc = estimate(id); if (sc == null) return;
        const rs = reserveOf(id);
        const p = { id, score: String(sc), est: true, status: rs ? rs[1] : 'fa', fid: rs ? rs[0] : null, gameSecondsRemaining: String(faSecs(id)) };
        if (onField(p)) all.push(p);
      });
    }
    const keep = p => plShow === 'fa' ? !p.fid : plShow === 'ro' ? !!p.fid : plShow === 'st' ? p.status === 'starter' : true;
    const shown = all.filter(keep);
    const seg = `<div class="seg pl-show" role="group">${PL_SHOW.filter(([k]) => !(faMissing && k === 'fa')).map(([k, l]) => `<button type="button" data-pl-show="${k}" aria-pressed="${k === plShow}">${l}</button>`).join('')}</div>`;
    if (!all.length) return '<p class="loading">No one has played yet this week. The leaderboard fills in once games kick off.</p>';
    const sec = ([ps, title, n]) => {
      const list = shown.filter(p => pos(p.id) === ps).sort((a, b) => (+b.score || 0) - (+a.score || 0));
      if (!list.length) return '';
      const more = plMore.has(ps), show = list.slice(0, more ? 25 : n);
      return `<section class="card pl-sec"><h2 class="pl-h">${title}</h2><ol class="pl-list">${show.map((p, i) => {
        const tr = tier(p, wk), pj = projNow(p, wk), st = state(p);
        return `<li class="pl-r${tr ? ' t-' + tr.k : ''}${st === 'final' ? ' fin' : ''}"><span class="pl-rk">${i + 1}</span>${photoHtml(p, wk)}
          <span class="pl-who"><span class="pl-nm">${esc(short(p.id))}${teamChip(p.id, p.fid)}${FBPU.tbChip(p.id)}${tr && PL_TAG[tr.k] ? `<span class="pl-tag ${tr.k}">${PL_TAG[tr.k]}</span>` : ''}</span>
            <small>${nlogo(p.id)}${esc(info(p.id).team || '')} · <span class="lv-st ${st}">${clock(p)}</span></small>
            <small class="pl-own">${p.fid ? `${flogo(p.fid)}${esc(tm(p.fid).abbr || X.nameOf(p.fid))}${slot(p.status)}` : '<span class="pl-fa">FA</span>Free agent'}</small></span>
          <span class="pl-pts"><b>${n1(+p.score || 0)}</b>${p.est ? '<small class="pl-est" title="Estimated from ESPN’s box score; MFL posts official points once his game is final">est.</small>' : ''}${pj != null ? `<small${st === 'live' ? ' title="Projected finish: his points plus his MFL projection for the time left"' : ''}>proj ${n1(pj)}</small>` : ''}</span></li>`; }).join('')}</ol>
        ${list.length > n ? `<button type="button" class="pl-more" data-pl-more="${ps}">${more ? 'Show fewer' : `Show more (${Math.min(list.length, 25) - n})`}</button>` : ''}</section>`;
    };
    const live = all.some(p => state(p) === 'live');
    const what = { all: faMissing || !fa[wk] ? 'FBP-rostered players' : 'every player, rostered or free agent', fa: 'free agents only', ro: 'FBP-rostered players', st: 'FBP starters only' }[plShow];
    return `<div class="lv-bar"><span>${live ? 'Games in progress · updates with the scoreboard' : view ? `Week ${wk}` : 'Week ' + wk + ' so far'} · ${what}</span></div>${seg}
      <div class="pl-grid">${PL_POS.map(sec).join('')}</div>
      <p class="rf-foot lv-foot">Ranked by points this week among players who have taken the field this week. Nuclear: over 35 for a QB, 30 for a RB or WR, 25 for a TE or defense. Hot: well ahead of his MFL projection. S starter, B bench, T taxi squad, IR injured reserve. Free agents, taxi squad and IR players whose games are under way show an estimate (est.) worked out from ESPN’s box score with FBP scoring, until MFL posts their official points after the game.</p>`;
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-pl-more]'); if (!b) return; const k = b.dataset.plMore; plMore.has(k) ? plMore.delete(k) : plMore.add(k); paint(); });

  // Game Day > All-Play: every team against all 11 others. Week = the shown week's scores; Season = season all-play
  // record plus the live week; 6 Seed = the race for seed 6 (most all-play wins outside seeds 1-5), live week included.
  let apMode = 'week';
  try { apMode = localStorage.getItem('fbp-ap-mode') || 'week'; } catch (e) {}
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-ap-mode]'); if (!b) return;
    apMode = b.dataset.apMode; try { localStorage.setItem('fbp-ap-mode', apMode); } catch (err) {} paint(); });
  function allPlayBody(L, shownW, liveW) {
    const esc = X.esc, tm = id => X.teams[id] || {};
    const lum = h => { h = String(h || '#888').replace('#', ''); return (0.299 * parseInt(h.slice(0, 2), 16) + 0.587 * parseInt(h.slice(2, 4), 16) + 0.114 * parseInt(h.slice(4, 6), 16)) / 255; };
    const col = id => { const t = tm(id); if (t.abbr === 'THOT') return 'var(--apt-thot)'; const c = [t.primary, t.secondary].filter(x => /^#[0-9a-f]{6}$/i.test(x || ''));
      return c.length ? c.sort((x, y) => Math.abs(lum(x) - 0.5) - Math.abs(lum(y) - 0.5))[0] : 'var(--muted)'; };
    const logo = id => tm(id).logo ? `<img src="${tm(id).logo}" alt="${esc(tm(id).abbr || '')}">` : `<span class="apt-ab">${esc(tm(id).abbr || '')}</span>`;
    const rec = (w, l, t) => t ? `${w}-${l}-${t}` : `${w}-${l}`;
    const num = x => x % 1 ? x.toFixed(1) : String(x);
    const allW = (Lx) => { const sc = {}; (Lx.matchup || []).forEach(m => m.franchise.forEach(f => { sc[f.id] = +f.score || 0; }));
      const ids = Object.keys(sc), out = {};
      ids.forEach(id => { let w = 0, l = 0, t = 0; ids.forEach(o => { if (o === id) return; sc[id] > sc[o] ? w++ : sc[id] < sc[o] ? l++ : t++; }); out[id] = { id, w, l, t, pts: sc[id] }; });
      return out; };
    const me = X.myTeam;
    const mode = ['week', 'season', 'six'].includes(apMode) ? apMode : 'week';
    // Season and 6 Seed run on the current week; the standings already hold it once the weekly update has counted it
    const liveL = quick(data).liveScoring, live = allW(liveL), counted = (X.weeksPlayed || 0) >= liveW, scored = Object.values(live).some(r => r.pts);
    const add = id => counted || !scored ? { w: 0, l: 0, t: 0 } : live[id];
    const season = (X.standings || []).map(s => { const a = add(s.id) || { w: 0, l: 0, t: 0 };
      return { id: s.id, w: (s.allPlayW || 0) + a.w, l: (s.allPlayL || 0) + a.l, t: (s.allPlayT || 0) + a.t, add: a.w, rec: rec(s.w, s.l, s.t) }; })
      .sort((a, b) => (b.w + b.t / 2) - (a.w + a.t / 2) || ((X.standings.find(x => x.id === b.id) || {}).pf || 0) - ((X.standings.find(x => x.id === a.id) || {}).pf || 0));
    const apw = r => r.w + r.t / 2;
    const bar = r => { const n = r.w + r.l + r.t; return `<span class="apt-bar"><i style="width:${n ? Math.round(100 * apw(r) / n) : 0}%"></i></span>`; };
    const tile = (r, i, sub) => `<div class="apt-t${r.id === me ? ' me' : ''}" style="--tc:${col(r.id)}" title="${esc(X.nameOf(r.id))}"><span class="rk">${i + 1}</span>${logo(r.id)}<b>${rec(r.w, r.l, r.t)}</b><small>${sub}</small>${bar(r)}</div>`;
    const seg = `<div class="seg apt-seg" role="group" aria-label="All-play view">${[['week', 'Week'], ['season', 'Season'], ['six', '6 Seed']].map(([k, l]) => `<button type="button" data-ap-mode="${k}" aria-pressed="${mode === k}">${l}</button>`).join('')}</div>`;
    const addNote = counted || !scored ? '' : ` plus week ${liveW} so far`;
    let html;
    if (mode === 'week') {
      const wk = Object.values(allW(L)).sort((a, b) => apw(b) - apw(a) || b.pts - a.pts);
      html = `<p class="apt-note">Week ${shownW}: each team’s score against all 11 others, most all-play wins first.</p>
        <div class="apt-grid">${wk.map((r, i) => tile(r, i, r.pts.toFixed(1))).join('')}</div>`;
    } else if (mode === 'season') {
      html = `<p class="apt-note">Season all-play records${addNote}, most wins first.${addNote ? ' The green number is this week’s wins.' : ''}</p>
        <div class="apt-grid">${season.map((r, i) => tile(r, i, addNote ? `<span class="apt-up">+${r.add}</span> wk` : `${(X.standings.find(x => x.id === r.id) || {}).pf || 0} PF`)).join('')}</div>`;
    } else {
      const top5 = (X.seeds || []).filter(x => x.seed <= 5).sort((a, b) => a.seed - b.seed).map(x => x.id);
      const pool = season.filter(r => !top5.includes(r.id)), lead = pool[0];
      html = `<p class="apt-note">Seed 6 goes to the team with the most all-play wins outside seeds 1–5${addNote}. Games back are all-play wins; a tie counts as half.</p>
        <div class="apt-top">Seeds 1–5 (current standings): ${top5.map((id, i) => `<span title="${i + 1}. ${esc(X.nameOf(id))}">${logo(id)}</span>`).join('')}</div>
        <div class="apt-race">${pool.map((r, i) => { const gb = apw(lead) - apw(r);
          return `${i === 1 ? '<div class="apt-cut">Chasing the 6 seed</div>' : ''}<div class="apt-r${i ? '' : ' lead'}${r.id === me ? ' me' : ''}" style="--tc:${col(r.id)}">${logo(r.id)}<span class="nm">${esc(X.nameOf(r.id))}<small>${r.rec}${addNote ? ` · <span class="apt-up">+${r.add}</span> this week` : ''}</small></span><span class="w">${rec(r.w, r.l, r.t)}</span><span class="gb">${i ? (gb ? num(gb) + ' back' : 'tied') : '6 seed'}</span></div>`; }).join('')}</div>`;
    }
    return `<section class="card apt">${seg}${html}</section>${apCharts({ esc, tm, col, logo, liveW, live, counted, scored, me })}`;
  }

  // Under the tracker: charts to study all-play across the season. Pick teams to highlight (your team by default).
  let apSel = null, apRun = false, apAsked = false;
  try { apSel = JSON.parse(localStorage.getItem('fbp-ap-sel') || 'null'); apRun = localStorage.getItem('fbp-ap-run') === '1'; } catch (e) {}
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-ap-hl]'), r = e.target.closest && e.target.closest('[data-ap-run]');
    if (!t && !r) return;
    if (t) { const id = t.dataset.apHl, S = new Set(apSel || []); S.has(id) ? S.delete(id) : S.add(id); apSel = [...S]; try { localStorage.setItem('fbp-ap-sel', JSON.stringify(apSel)); } catch (err) {} }
    if (r) { apRun = r.dataset.apRun === '1'; try { localStorage.setItem('fbp-ap-run', apRun ? '1' : '0'); } catch (err) {} }
    paint();
  });
  function apCharts(o) {
    const { esc, tm, col, logo, liveW, live, counted, scored, me } = o;
    if (!weekly || !sched) {
      if (!apAsked) { apAsked = true;
        Promise.all([weekly ? 0 : FBPU.json('data/mfl/weeklyResults.json').then(j => { weekly = (j || {}).weeks || {}; }),
                     sched ? 0 : FBPU.json('data/mfl/schedule.json').then(j => { sched = ((j || {}).schedule || {}).weeklySchedule || []; })]).then(paint, () => {}); }
      return '<p class="loading">Loading the season’s all-play charts…</p>';
    }
    if (apSel === null) apSel = me ? [me] : [];
    const sel = new Set(apSel), ids = Object.keys(X.teams);
    // every week's scores: the finished weeks from the weekly results, plus the live week until the update counts it
    const weeks = Object.keys(weekly).map(Number).filter(w => w <= (X.weeksPlayed || 0)).sort((a, b) => a - b);
    const scoreOf = {};
    weeks.forEach(w => { scoreOf[w] = {}; ids.forEach(id => { const t = (weekly[w] || {})[id]; if (t) scoreOf[w][id] = (t.s || []).reduce((a, x) => a + x[1], 0); }); });
    if (!counted && scored && !weeks.includes(liveW)) { weeks.push(liveW); scoreOf[liveW] = {}; Object.values(live).forEach(r => { scoreOf[liveW][r.id] = r.pts; }); }
    if (!weeks.length) return '';
    const apOf = {};   // apOf[id][i] = all-play wins in weeks[i] (a tie is half)
    ids.forEach(id => { apOf[id] = weeks.map(w => { const S = scoreOf[w], v = S[id]; if (v == null) return null;
      return Object.entries(S).reduce((a, [o2, x]) => o2 === id ? a : a + (v > x ? 1 : v === x ? .5 : 0), 0); }); });
    const num = x => x % 1 ? x.toFixed(1) : String(x);
    const nm = id => X.nameOf(id);
    const picker = FBPU.divGrid(ids, f => `<button type="button" data-ap-hl="${f}" aria-pressed="${sel.has(f)}" title="${esc(nm(f))}">${tm(f).logo ? `<img src="${tm(f).logo}" alt="${esc(tm(f).abbr || f)}">` : `<span>${esc(tm(f).abbr || f)}</span>`}</button>`,
      { mine: me, name: nm, cls: 'st-pick apt-pick' }).replace('<div class="', '<div role="group" aria-label="Highlight teams" class="');
    const liveTag = weeks.includes(liveW) && !counted ? ` <span class="apt-livetag">week ${liveW} live</span>` : '';

    // 1. all-play wins by week (or the running total), one line a team
    const W = 360, H = 210, L = 28, R = 30, T = 10, B = 24;
    const series = ids.map(id => { let run = 0; return { id, v: apOf[id].map(x => x == null ? null : apRun ? (run += x) : x) }; });
    const ymax = apRun ? Math.max(11, ...series.flatMap(s => s.v.filter(x => x != null))) : 11;
    const xs = i => L + (weeks.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (weeks.length - 1)), ys = v => T + (1 - v / ymax) * (H - T - B);
    const step = apRun ? (ymax > 80 ? 20 : 10) : 1;
    const grid = []; if (apRun) { for (let v = 0; v <= ymax; v += step) grid.push(v); } else grid.push(0, 3, 6, 9, 11);
    const gridSvg = grid.map(v => `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" class="apt-gl"/><text x="${L - 5}" y="${ys(v) + 3}" class="apt-ax" text-anchor="end">${v}</text>`).join('');
    const xl = weeks.map((w, i) => `<text x="${xs(i)}" y="${H - 8}" class="apt-ax" text-anchor="middle">${w}</text>`).join('');
    const path = s => s.v.map((v, i) => v == null ? '' : `${i && s.v[i - 1] != null ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join('');
    const lines = series.filter(s => !sel.has(s.id)).map(s => `<path d="${path(s)}" class="apt-ln"><title>${esc(nm(s.id))}</title></path>`).join('')
      + series.filter(s => sel.has(s.id)).map(s => { const li = s.v.length - 1 - [...s.v].reverse().findIndex(x => x != null), lv = s.v[li];
        return `<path d="${path(s)}" class="apt-ln on" style="--tc:${col(s.id)}"/>${s.v.map((v, i) => v == null ? '' : `<circle cx="${xs(i)}" cy="${ys(v)}" r="2.6" fill="${col(s.id)}"><title>${esc(nm(s.id))}, week ${weeks[i]}: ${num(v)}</title></circle>`).join('')}`
          + (tm(s.id).logo ? `<image href="${tm(s.id).logo}" x="${xs(li) + 4}" y="${ys(lv) - 10}" width="20" height="20"/>` : ''); }).join('');
    const chart1 = `<section class="card apt-c"><h3>All-play wins by week${liveTag}</h3>
      <div class="seg apt-seg apt-seg-s" role="group" aria-label="Line chart"><button type="button" data-ap-run="0" aria-pressed="${!apRun}">Each week</button><button type="button" data-ap-run="1" aria-pressed="${apRun}">Running total</button></div>
      <svg viewBox="0 0 ${W} ${H}" class="apt-svg" role="img" aria-label="All-play wins by week">${gridSvg}${xl}${lines}</svg>
      <p class="apt-note">${sel.size ? 'Highlighted teams in color; tap a logo above to add or remove one.' : 'Tap a team’s logo above to highlight its line.'}${apRun ? '' : ' 11 is a perfect week, beating every team.'}</p></section>`;

    // 2. luck: real wins against the wins all-play says a team "should" have (all-play win % x games played)
    const res = {}; ids.forEach(id => { res[id] = { w: 0, g: 0, ap: 0, apG: 0 }; });
    weeks.forEach((w, i) => { const wk = (sched || []).find(x => +x.week === w), S = scoreOf[w];
      ((wk || {}).matchup || []).forEach(m => { const [a, b] = m.franchise.map(f => f.id); if (S[a] == null || S[b] == null) return;
        res[a].g++; res[b].g++; res[a].w += S[a] > S[b] ? 1 : S[a] === S[b] ? .5 : 0; res[b].w += S[b] > S[a] ? 1 : S[a] === S[b] ? .5 : 0; });
      ids.forEach(id => { const v = apOf[id][i]; if (v != null) { res[id].ap += v; res[id].apG += 11; } }); });
    const luck = ids.map(id => { const r = res[id], exp = r.apG ? r.ap / r.apG * r.g : 0; return { id, w: r.w, exp, d: r.w - exp }; }).sort((a, b) => b.d - a.d);
    const dmax = Math.max(1, ...luck.map(r => Math.abs(r.d)));
    const chart2 = `<section class="card apt-c"><h3>Schedule luck${liveTag}</h3>
      <p class="apt-note">Real wins minus the wins all-play expects (all-play win % × games played). Right of center: the schedule has helped. Left: it’s cost them.</p>
      <div class="apt-luck">${luck.map(r => `<div class="apt-lk${sel.has(r.id) ? ' on' : ''}" style="--tc:${col(r.id)}" title="${esc(nm(r.id))}: ${num(r.w)} wins, ${r.exp.toFixed(1)} expected">${logo(r.id)}
        <span class="apt-lkb"><i style="${r.d >= 0 ? 'left:50%' : `right:50%`};width:${(Math.abs(r.d) / dmax * 50).toFixed(1)}%"></i></span><b>${r.d >= 0 ? '+' : '−'}${Math.abs(r.d).toFixed(1)}</b></div>`).join('')}</div></section>`;

    // 3. every team's every week as a heat map: rows by season all-play wins, cells by that week's all-play wins
    const tot = id => apOf[id].reduce((a, x) => a + (x || 0), 0);
    const rows = ids.slice().sort((a, b) => tot(b) - tot(a));
    const cell = v => { if (v == null) return '<span class="apt-hc"></span>';
      const t = (v - 5.5) / 5.5, c = t >= 0 ? '#2f6fd6' : '#d0453a', pc = Math.round(Math.abs(t) * 85);
      return `<span class="apt-hc" style="background:color-mix(in srgb,${c} ${pc}%,var(--surface));${pc > 50 ? 'color:#fff' : ''}">${num(v)}</span>`; };
    const perfect = id => apOf[id].filter(x => x === 11).length, zero = id => apOf[id].filter(x => x === 0).length;
    const chart3 = `<section class="card apt-c"><h3>Week by week${liveTag}</h3>
      <p class="apt-note">Each week’s all-play wins (0–11). Blue is a big week, red a rough one. Under each total, a <i class="apt-dot pf"></i> for every 11-0 week and a <i class="apt-dot zr"></i> for every 0-11 week.</p>
      <div class="apt-heat" style="--n:${weeks.length}"><span></span>${weeks.map(w => `<span class="apt-hw">${w}</span>`).join('')}<span class="apt-hw">Tot</span>
        ${rows.map(id => `<span class="apt-hl${sel.has(id) ? ' on' : ''}" style="--tc:${col(id)}" title="${esc(nm(id))}">${logo(id)}</span>${apOf[id].map(cell).join('')}<span class="apt-ht${sel.has(id) ? ' on' : ''}">${num(tot(id))}<small>${'<i class="pf"></i>'.repeat(perfect(id))}${'<i class="zr"></i>'.repeat(zero(id))}</small></span>`).join('')}</div></section>`;

    return `<div class="apt-charts"><h2 class="apt-h">Study the all-play</h2>${picker}${chart1}${chart2}${chart3}</div>`;
  }

  // Beta > Thanksgiving: the holiday-weekend look. Players in the week's Thanksgiving NFL games get a turkey, and the
  // Turkey Leg Award goes to the top FBP starter from those games, live. HOLIDAY: FBP week -> ESPN team -> when.
  const HOLIDAY = { 12: { GB: 'Wed night', LAR: 'Wed night', CHI: 'Thanksgiving', DET: 'Thanksgiving', PHI: 'Thanksgiving',
    DAL: 'Thanksgiving', KC: 'Thanksgiving', BUF: 'Thanksgiving', DEN: 'Black Friday', PIT: 'Black Friday' } };
  function turkeyGame(id, w) {
    if (!X || !X.turkey) return '';
    const H = HOLIDAY[w]; if (!H) return '';
    const t = TEAM[info(id).team] || info(id).team, when = H[t];
    return when ? `Plays in a holiday game (${when})` : '';
  }
  // the holiday dressing on each matchup card: a cluster of fall things in each corner, varied card to card
  const DECO = [['🍁', '🎃', '🍂'], ['🌽', '🍂'], ['🍂', '🥧', '🍁'], ['🦃', '🍁'], ['🎃', '🍂', '🌰'], ['🍁', '🍎', '🍂'], ['🍂', '🦃'], ['🌾', '🎃', '🍁']];
  function turkeyDeco(gi) {
    return ['tl', 'tr', 'bl', 'br'].map((c, k) => `<span class="tg-deco tg-${c}" aria-hidden="true">${DECO[(gi * 3 + k * 5) % DECO.length].slice(0, 2).join('')}</span>`).join('');
  }
  function turkeyBanner(L, w) {
    const H = HOLIDAY[w];
    let best = null;
    if (H) (L.matchup || []).forEach(m => m.franchise.forEach(f => (f.players.player || []).forEach(p => {
      if (p.status !== 'starter' || !turkeyGame(p.id, w) || p.score == null || state(p) === 'pre') return;
      if (!best || +p.score > +best.p.score) best = { p, f: f.id };
    })));
    const leaves = Array.from({ length: 7 }, (_, i) => `<i class="tg-leaf" style="left:${8 + i * 13}%;animation-delay:${(i * 0.55).toFixed(2)}s">${i % 2 ? '🍁' : '🍂'}</i>`).join('');
    const leader = best ? `<b>${esc(short(best.p.id))}</b> <span>${esc((X.teams[best.f] || {}).abbr || X.nameOf(best.f))} · ${n1(+best.p.score)} pts</span>`
      : `<b>Up for grabs</b> <span>${H ? 'The holiday games start Wednesday night' : 'No holiday games this week'}</span>`;
    return `<section class="tg-wrap"><div class="tg-banner">${leaves}<small>Week ${w} · Thanksgiving weekend</small><h2>Happy Thanksgiving from Footballpalooza</h2><p>Wednesday night through Monday night · 5 holiday NFL games</p></div>
      <div class="tg-leg"><span class="tg-ico" aria-hidden="true">🍗</span><span><small>Turkey Leg Award · top FBP starter in the holiday games</small><span class="tg-who">${leader}</span></span></div></section>`;
  }
  function render(ctx) {
    X = ctx;
    if ((!data && !failed) || (data && nextW() !== askedW && !loading)) load();
    poll();
    setTimeout(fitSoon, 0);
    if (X.mode === 'allplay') return `<div class="pagehead"><h1>All-Play Tracker</h1><span class="asof">Every team against all 11 others, live · pick a week</span></div>${X.nav || ''}<div id="lv-root">${body()}</div>`;
    if (X.mode === 'players') return `<div class="pagehead"><h1>Players</h1><span class="asof">The week’s top scorers at every position, live · pick a week</span></div>${X.nav || ''}<div id="lv-root">${body()}</div>`;
    const html = body(); setTimeout(showStatus, 0);
    return `<div class="pagehead"><h1>Scoreboard</h1><span class="asof" id="lv-asof">${statusHtml}</span></div>${X.nav || ''}<div id="lv-root">${html}</div>`;
  }

  document.addEventListener('toggle', e => {
    const d = e.target; if (!d.matches || !d.matches('[data-lv-bench]')) return;
    d.open ? openBench.add(d.dataset.lvBench) : openBench.delete(d.dataset.lvBench);
  }, true);
  document.addEventListener('click', e => {
    const wb = e.target.closest('[data-lv-week]');
    if (wb && data) { showWeek(+wb.dataset.lvWeek); return; }
    const cb = e.target.closest('[data-lv-cmp]');
    if (cb) { compact = !compact; try { localStorage.setItem('fbp-sb-compact', compact ? '1' : '0'); } catch (e2) {}
      cb.setAttribute('aria-pressed', compact); const ls = document.querySelector('.lv-list'); if (ls) ls.classList.toggle('lv-compact', compact); fitSoon(); return; }
    const all = e.target.closest('[data-lv-all]');
    if (all && data) {
      open.clear();
      if (all.dataset.lvAll === 'open') cur().liveScoring.matchup.forEach(m => { const fs = m.franchise.slice().sort((a, b) => (+a.isHome) - (+b.isHome)); open.add(`${fs[0].id}-${fs[1].id}`); });
      paint(); return;
    }
    // compact view: tap a player-vs-player row (anywhere but a photo) to see that row in full; tap again to close it
    const tr = compact && !e.target.closest('a') && e.target.closest('.lv-compact tr[data-lvr]');
    if (tr) { const k = tr.dataset.lvr, on = !openRows.has(k); on ? openRows.add(k) : openRows.delete(k);
      if (X && X.shade && SHADE_ANIM) rowShade(tr, on); else tr.classList.toggle('lv-rx', on); return; }
    const b = e.target.closest('[data-lv]'); if (!b) return;
    const key = b.dataset.lv, g = b.closest('.lv-g'), on = !open.has(key);
    on ? open.add(key) : open.delete(key);
    g.classList.toggle('open', on); b.setAttribute('aria-expanded', on);
    const det = g.querySelector('.lv-det');
    if (X && X.shade && SHADE_ANIM) shade(det, on); else det.hidden = !on;
    if (on) { fitNames(g); fitCompact(g.parentElement.parentElement); }
    const btn = document.querySelector('[data-lv-all]'), n = cur().liveScoring.matchup.length;
    if (btn) { btn.dataset.lvAll = open.size === n ? 'close' : 'open'; btn.textContent = open.size === n ? 'Collapse all' : 'Expand all'; }
  });

  // The ticker's Game Day sections read this. The first call starts loading (and polling while they're on); after
  // that it returns what the scoreboard knows: the week's FBP games with each side's top two starters, the top
  // scoring starters with their heat, and the NFL games (live or final, and still to come).
  function feed(ctx, want) {
    if (want !== undefined) tkWant = !!want;   // feed() with no arguments just reads
    if (!tkWant) return null;
    if (ctx) tkCtx = ctx;
    if (!data && !loading && !failed) { load(); poll(); }
    if (!data || !players) return null;
    const L = quick(data).liveScoring, wk = +L.week, n1x = v => n1(+v || 0);
    const side = f => { const st = (f.players.player || []).filter(p => p.status === 'starter');
      return { id: f.id, score: +f.score || 0, proj: projTotal(f, wk), top: st.filter(p => +p.score).sort((a, b) => b.score - a.score).slice(0, 2).map(p => [short(p.id), n1x(p.score)]) }; };
    const games = (L.matchup || []).map(m => { const fs = m.franchise.slice().sort((a, b) => (+a.isHome) - (+b.isHome)); return { a: side(fs[0]), b: side(fs[1]) }; });
    const all = (L.matchup || []).flatMap(m => m.franchise.flatMap(f => (f.players.player || []).filter(p => p.status === 'starter').map(p => ({ p, fid: f.id }))));
    const rated = all.map(({ p, fid }) => ({ n: short(p.id), pos: pos(p.id), fid, pts: +p.score || 0, t: (tier(p, wk) || {}).k || '' }));
    const top = rated.filter(r => r.pts > 0).sort((a, b) => b.pts - a.pts).slice(0, 12);
    const cold = rated.filter(r => r.t === 'cold' || r.t === 'bust' || r.t === 'sink' || r.t === 'wp').sort((a, b) => a.pts - b.pts).slice(0, 6);
    const G = (E.live || {}).games || {}, seen = new Set(), nfl = [];
    Object.entries(G).forEach(([ab, g]) => { if (seen.has(g.id) || g.home) return; seen.add(g.id);
      nfl.push({ id: g.id, state: g.state, date: g.date, detail: g.detail, away: ab, home: g.opp, as: g.pf, hs: g.pa, ball: g.ball ? ab : null }); });
    // the home side's entry knows who has the ball too
    nfl.forEach(x => { const h = G[x.home]; if (h && h.ball) x.ball = x.home; });
    nfl.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    return { week: wk, started: all.some(({ p }) => state(p) !== 'pre'), games, top, cold, nfl };
  }
  // The front page's playoff cards read this: each team's live score this week, by franchise id. The first call starts
  // loading (polling carries on while the cards are on screen).
  function band(ctx) {
    if (ctx && !tkCtx) tkCtx = ctx;
    if (!data && !loading && !failed) { load(); poll(); }
    if (!data) return null;
    const L = quick(data).liveScoring, sc = {}, fin = {};
    let started = false;
    (L.matchup || []).forEach(m => m.franchise.forEach(f => { sc[f.id] = +f.score || 0;
      const st = (f.players.player || []).filter(p => p.status === 'starter');
      fin[f.id] = st.length > 0 && st.every(p => state(p) === 'final' || state(p) === 'bye');   // every starter's game is over
      if (st.some(p => state(p) !== 'pre' && state(p) !== 'bye')) started = true; }));
    return { week: +L.week, sc, fin, started, done: weekDone() };
  }
  // Beta: the lineups open like an iOS sheet. Everything moves on the graphics chip (no page layout mid-animation):
  // the card's lower edge is revealed by a clip that follows a real spring, the cards below ride down on that same
  // spring, and the lineup rows drop in one after another. Closing runs it back without the bounce. Instant with
  // Reduce Motion on.
  const SHADE_ANIM = false;   // the Beta page's opening animations, off for now (Paul is trying the new row colors there)
  const springs = {};
  // a spring (stiffness k, damping c, mass 1) as a CSS linear() easing plus how long it takes to settle; browsers
  // without linear() get a near-match cubic-bezier
  function spring(k, c) {
    const key = k + '/' + c; if (springs[key]) return springs[key];
    let x = 0, v = 0, t = 0; const dt = 1 / 240, pts = [];
    while (t < 2) { const a = -k * (x - 1) - c * v; v += a * dt; x += v * dt; t += dt;
      if (Math.round(t * 240) % 4 === 0) pts.push(x); if (t > 0.2 && Math.abs(1 - x) < 0.002 && Math.abs(v) < 0.02) break; }
    const ms = Math.round(t * 1000), ok = window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)');
    const n = Math.max(1, Math.ceil(pts.length / 48)), sel = pts.filter((_, i) => i % n === 0);
    return (springs[key] = { ms, easing: ok ? `linear(0, ${sel.map(v2 => v2.toFixed(4)).join(', ')}, 1)` : 'cubic-bezier(.2,.9,.3,1.08)' });
  }
  const below = card => { const L = card && card.parentElement; return L ? [...L.children].filter(c => c !== card && (c.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING)) : []; };
  function shade(det, on) {
    const card = det.closest('.lv-g');
    (det._anims || []).forEach(a => a.finish()); det._anims = null;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !det.animate || !card;
    if (still) { det.hidden = !on; return; }
    const B = below(card), r = getComputedStyle(card).borderRadius || '0px';
    // the card's height closed and open; the lineups stay shown while closing until the animation ends
    det.hidden = true; const hClosed = card.getBoundingClientRect().height;
    det.hidden = false; const dh = card.getBoundingClientRect().height - hClosed;
    const sp = on ? spring(190, 21) : spring(260, 34), opt = { duration: sp.ms, easing: sp.easing };
    const A = [];
    // the card's bottom edge, revealed (or tucked away) by a clip
    A.push(card.animate(on ? [{ clipPath: `inset(0 0 ${dh}px 0 round ${r})` }, { clipPath: `inset(0 0 0px 0 round ${r})` }]
      : [{ clipPath: `inset(0 0 0px 0 round ${r})` }, { clipPath: `inset(0 0 ${dh}px 0 round ${r})` }], opt));
    // everything below rides along
    B.forEach(el => A.push(el.animate(on ? [{ transform: `translateY(${-dh}px)` }, { transform: 'none' }]
      : [{ transform: 'none' }, { transform: `translateY(${-dh}px)` }], opt)));
    // the rows drop in one after another (opening only)
    if (on) [...det.querySelectorAll('.lv-names, .lv-t > tbody > tr, .lv-bench > summary')].slice(0, 24).forEach((row, i) =>
      A.push(row.animate([{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }],
        { duration: 380, delay: 40 + i * 26, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' })));
    det._anims = A;
    A[0].onfinish = () => { det._anims = null; if (!on) det.hidden = true; };
  }

  // Beta: a compact row opening up the same way: everything below it slides down with the same gentle spring (and
  // back up on close), while the row's own detail unfolds from the top
  function rowShade(tr, on) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || !tr.animate;
    if (still) { tr.classList.toggle('lv-rx', on); return; }
    const card = tr.closest('.lv-g'), list = card && card.parentElement;
    const belowEls = [...tr.parentElement.children].filter(r => r !== tr && (r.compareDocumentPosition(tr) & Node.DOCUMENT_POSITION_PRECEDING))
      .concat([...(tr.closest('.lv-det') || card).querySelectorAll('.lv-bench')], list ? [...list.children].filter(c => c !== card && (c.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING)) : []);
    const y0 = belowEls.map(el => el.getBoundingClientRect().top);
    tr.classList.toggle('lv-rx', on);
    const sp = on ? spring(210, 22) : spring(280, 36);
    belowEls.forEach((el, i) => { const dy = y0[i] - el.getBoundingClientRect().top; if (!dy) return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: sp.ms, easing: sp.easing }); });
    if (on) [...tr.querySelectorAll('.lv-ext, .lv-bot, .lv-pj, .lv-gs')].forEach((k, i) =>
      k.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 30 + i * 22, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
  }
  // Beta: a made-up game state so every combination of fire and ice shows at once. Each matchup gets a hot side, a
  // cold side or both; each starter gets a random heat (hot, nuclear, cold, bust, scoreless, witness protection or
  // nothing yet), points to match, a row color (game on, has the ball, red zone, over, not started), and now and then
  // a DNP or HURT. Only the page changes; nothing is saved. Shuffle again for a new mix.
  const FX_ON_DEMO = false;   // fire and ice off for now, as on the page
  function demo() {
    const rnd = n => Math.floor(Math.random() * n), pick = a => a[rnd(a.length)];
    const FIRE = { flare: ['hot', 'nuke'], embers: ['cold', 'sink'], ash: ['bust', 'wp'], fire: [''] };
    const ICE = { melt: ['hot'], water: ['nuke'], deep: ['bust', 'wp'], ice: ['', 'cold'] };
    const plan = [['fire', 'ice'], ['ice', 'fire'], ['fire', ''], ['', 'ice'], ['ice', ''], ['', 'fire']];
    document.querySelectorAll('.lv-g').forEach((g, gi) => {
      const [ta, tb] = plan[gi] || [pick(['fire', 'ice', '']), pick(['fire', 'ice', ''])];
      g.querySelectorAll('.lv-sum .lv-heat').forEach(h => h.remove());
      ['a', 'b'].forEach(sd => { const t = sd === 'a' ? ta : tb; if (!t) return; const w = g.querySelector(`.lv-sum .lv-side.${sd} .lv-lgw`);
        if (w) w.insertAdjacentHTML('beforeend', `<span class="lv-heat">${t === 'fire' ? '🔥' : '🥶'}</span>`); });
      const rows = [...g.querySelectorAll('.lv-fxw tr[data-lvr]')];
      rows.forEach((tr, ri) => {
        tr.className = tr.className.split(' ').filter(c => c && !/^fx[ab]-/.test(c)).join(' ');
        ['a', 'b'].forEach(sd => {
          const td = tr.querySelector(`td.lv-p.${sd}`), pt = tr.querySelector(`td.lv-pts.${sd}`); if (!td || td.classList.contains('empty')) return;
          const team = sd === 'a' ? ta : tb, V = team === 'fire' ? FIRE : team === 'ice' ? ICE : null, vs = V ? Object.keys(V) : null;
          const v = vs ? vs[(ri + (sd === 'b' ? 2 : 0) + gi) % vs.length] : '', k = V ? pick(V[v]) : pick(['', '', 'hot', 'cold', 'nuke', 'bust', 'sink', 'wp']);
          if (v && FX_ON_DEMO) tr.classList.add(`fx${sd}-${v}`);
          const proj = 6 + rnd(18), sc = k === 'nuke' ? 30 + rnd(15) : k === 'hot' ? proj + 6 + rnd(8) : k === 'cold' ? Math.max(1, Math.round(proj * 0.3)) :
            k === 'bust' ? Math.round(proj * 0.15 * 10) / 10 : k === 'sink' || k === 'wp' ? 0 : Math.round(proj * (0.4 + Math.random() * 0.5) * 10) / 10;
          const ph = td.querySelector('.lv-ph'); if (!ph || ph.classList.contains('def')) return;
          ph.className = ph.className.split(' ').filter(c => !/^t-/.test(c)).join(' '); ph.removeAttribute('title');
          ph.querySelectorAll('.ice,.xt,.flame,.spark').forEach(x => x.remove()); ph.style.removeProperty('--drop');
          const img = ph.querySelector('img'); if (img) img.style.display = '';
          if (k) ph.classList.add('t-' + k);
          if (k === 'bust') ph.insertAdjacentHTML('beforeend', '<i class="ice"></i><i class="xt a">❄</i><i class="xt b">❄</i><i class="xt c">✦</i>');
          if (k === 'sink') ph.style.setProperty('--drop', (20 + rnd(60)) + '%');
          if (k === 'wp' && img) img.style.display = 'none';
          const tint = pick(['live', 'live', 'live lv-inpos', 'live lv-inrz', 'final', k ? 'live' : 'pre']);
          [td, pt].forEach(c => { c.classList.remove('live', 'final', 'pre', 'lv-inpos', 'lv-inrz'); tint.split(' ').forEach(x => c.classList.add(x)); });
          td.querySelectorAll('.lv-inj').forEach(x => x.remove());
          const nm = td.querySelector('.lv-nm');
          if (!k && Math.random() < 0.15) { ph.classList.add('t-dnp'); nm && nm.insertAdjacentHTML('beforeend', '<span class="lv-inj">IN</span>'); }
          else if (Math.random() < 0.1) nm && nm.insertAdjacentHTML('beforeend', '<span class="lv-inj">HURT</span>');
          if (pt) pt.innerHTML = tint === 'pre' ? `<span class="lv-pre">${proj.toFixed(1)}</span><small class="lv-pj0">proj</small>` : `${(+sc).toFixed(1)}<small class="lv-pj">${proj.toFixed(1)}</small>`;
        });
      });
    });
  }
  window.FBPLive = { render, feed, demo, band };
})();
