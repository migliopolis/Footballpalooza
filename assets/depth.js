/* League Now > NFL Depth Charts (#now/depth): ESPN's current offensive depth charts, QB, RB, WR and TE only.
   By team (#now/depth/<ESPN abbr>, e.g. #now/depth/ari): pick a team from four rows of logos, one NFC and one AFC
   division per row, and see its four position lists. By position (#now/depth/pos/<qb|rb|wr|te>): every team's top
   players at one position, by division. Each player shows his injury tag and the FBP team that rosters him (or FA),
   and links to his Player Page.
   Data: ESPN's core API depth charts (live, one call a team, the same source as the depth chart on Player Pages),
   names from data/espn/athletes.json (a name it lacks is looked up from ESPN once), FBP owners from
   data/rosters.json and MFL ids from data/mfl/players.json. */
window.FBPDepth = (function () {
  const DIV = [['East', ['DAL', 'NYG', 'PHI', 'WSH'], ['BUF', 'MIA', 'NE', 'NYJ']], ['North', ['CHI', 'DET', 'GB', 'MIN'], ['BAL', 'CIN', 'CLE', 'PIT']],
    ['South', ['ATL', 'CAR', 'NO', 'TB'], ['HOU', 'IND', 'JAX', 'TEN']], ['West', ['ARI', 'LAR', 'SF', 'SEA'], ['DEN', 'KC', 'LV', 'LAC']]];
  const POS = [['QB', 'qb', 'Quarterbacks', 3], ['RB', 'rb', 'Running backs', 3], ['WR', 'wr', 'Wide receivers', 5], ['TE', 'te', 'Tight ends', 3]];
  const SHOW = { QB: 2, RB: 3, WR: 4, TE: 2 };   // how deep the By position view goes
  const LK = 'fbp-depth-team';
  let X = null, T = null, A = null, R = null, MP = null, failed = false, loading = false;
  const DC = {}, NAME = {};   // ESPN team id -> depth chart (or {failed}); ESPN athlete id -> name looked up live
  const redraw = () => { if (X && X.rerender) { const y = window.scrollY; X.rerender(); window.scrollTo(0, y); } };
  const load = () => {
    if (T || loading) return; loading = true;
    Promise.all(['data/espn/teams.json', 'data/espn/athletes.json', 'data/rosters.json', 'data/mfl/players.json'].map(u => FBPU.json(u)))
      .then(([t, a, r, mp]) => { if (!t || !a) throw 0; T = t; A = a; R = r || {}; MP = mp || {}; loading = false; redraw(); })
      .catch(() => { failed = true; loading = false; redraw(); });
  };
  const season = () => (R && R.season) || new Date().getFullYear();
  function chart(code) {   // ESPN's depth chart for one team: { qb: [espn ids in order], rb, wr, te } or { failed } or null while loading
    const tid = T[code] && T[code].id; if (!tid) return { failed: true };
    if (DC[tid]) return DC[tid].data;
    DC[tid] = { data: null };
    fetch(`https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${season()}/teams/${tid}/depthcharts`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(j => { const out = {};
        POS.forEach(([, k]) => { const ch = (j.items || []).find(c => c.positions && c.positions[k]); const L = [], seen = new Set();
          if (ch) ch.positions[k].athletes.slice().sort((a, b) => (a.rank || 99) - (b.rank || 99)).forEach(x => {
            const ref = (x.athlete && x.athlete.$ref) || '', m = /athletes\/(\d+)/.exec(ref);
            if (m && !seen.has(m[1])) { seen.add(m[1]); L.push(m[1]); if (!A[m[1]] && !NAME[m[1]]) lookup(m[1], ref); } });
          out[k] = L; });
        DC[tid].data = out; redraw(); })
      .catch(() => { DC[tid].data = { failed: true }; redraw(); });
    return null;
  }
  function lookup(id, ref) {   // a name data/espn/athletes.json doesn't have yet (a new signing): ask ESPN once
    NAME[id] = '…';
    fetch(ref.replace(/^http:/, 'https:')).then(r => r.ok ? r.json() : Promise.reject())
      .then(j => { NAME[id] = j.displayName || j.fullName || 'Unknown'; redraw(); }, () => { NAME[id] = 'Unknown'; });
  }
  let OWN = null, MFL = null;
  const owners = () => { if (OWN) return OWN; OWN = {};
    Object.entries(R.teams || {}).forEach(([f, t]) => (t.rows || []).forEach(x => { if (x.espn) OWN[x.espn] = [f, x.id]; })); return OWN; };
  const mflOf = id => { if (!MFL) { MFL = {}; Object.entries(MP.players || {}).forEach(([k, v]) => { const e = v[(MP.fields || []).indexOf('espn_id')]; if (e) MFL[e] = k; }); }
    return MFL[id]; };
  const INJ = { Questionable: 'Q', Doubtful: 'D', Out: 'Out', 'Injured Reserve': 'IR', IR: 'IR', Suspended: 'SUS', 'Physically Unable to Perform': 'PUP' };

  // one player line: slot, headshot, name (to his Player Page), injury, FBP owner
  function line(id, slot, cls) {
    const esc = X.esc, a = A[id] || {}, o = owners()[id], mid = (o && o[1]) || mflOf(id);
    const nm = esc(a.name || NAME[id] || 'Unknown'), link = mid ? `<a href="#now/player/${mid}">${nm}</a>` : nm;
    const inj = a.injury ? ` <small title="${esc(a.injury)}">${esc(INJ[a.injury] || a.injury)}</small>` : '';
    const tl = o && X.teams[o[0]] ? `<img class="pp-dcl" src="${X.teams[o[0]].logo || ''}" alt="${esc(X.teams[o[0]].abbr || '')}" title="${esc(X.nameOf(o[0]))}">` : '<span class="pp-dcfa">FA</span>';
    const mine = o && o[0] === X.myTeam;
    return `<li class="${cls || ''}${mine ? ' me' : ''}">${slot ? `<span class="pp-dcn">${slot}</span>` : ''}<span class="pp-dcp" style="background-image:url(${FBPU.headshot(id)})"></span><span class="pp-dcm">${link}${inj}</span>${tl}</li>`;
  }
  const logo = code => `<img class="nd-lg" src="${T[code].logo}" alt="" loading="lazy">`;

  // four rows: NFC division on the left, AFC on the right
  function picker(cur) {
    const box = (conf, name, L) => `<fieldset class="dvg-box nd-box"><legend>${conf} ${name}</legend><div class="nd-in">${L.map(c =>
      `<a href="#now/depth/${c.toLowerCase()}" class="nd-tm${c === cur ? ' on' : ''}" title="${X.esc(T[c].name)}" aria-label="${X.esc(T[c].name)}"${c === cur ? ' aria-current="page"' : ''}>${logo(c)}</a>`).join('')}</div></fieldset>`;
    return `<div class="nd-pick">${DIV.map(([n, nfc, afc]) => box('NFC', n, nfc) + box('AFC', n, afc)).join('')}</div>`;
  }

  function byTeam(code) {
    const esc = X.esc, t = T[code], c = chart(code);
    let body;
    if (!c) body = '<p class="loading">Loading the depth chart from ESPN…</p>';
    else if (c.failed) body = '<p class="error">ESPN’s depth chart didn’t load. Try again in a minute.</p>';
    else body = `<div class="nd-cols">${POS.map(([P, k, name, min]) => { const L = c[k] || [];
      return `<section class="card nd-col"><h3>${name}</h3>${L.length ? `<ol class="pp-dc">${L.slice(0, Math.max(min, L.length)).map((id, i) => line(id, P + (i + 1))).join('')}</ol>` : '<p class="ro-wait">None listed.</p>'}</section>`; }).join('')}</div>`;
    return `${picker(code)}<div class="nd-head">${logo(code)}<div><h3>${esc(t.name)}</h3><small>Offense: quarterbacks, running backs, receivers and tight ends</small></div></div>${body}`;
  }

  function byPos(P) {
    const esc = X.esc, [, k, name] = POS.find(p => p[0] === P), n = SHOW[P];
    const rows = DIV.map(([dn, nfc, afc]) => [['NFC ' + dn, nfc], ['AFC ' + dn, afc]]).flat().map(([dname, L]) =>
      `<tr class="nd-dv"><th colspan="${n + 1}">${dname}</th></tr>` + L.map(code => { const c = chart(code);
        const cells = !c ? `<td colspan="${n}" class="ro-wait">Loading…</td>` : c.failed ? `<td colspan="${n}" class="ro-wait">Didn’t load</td>`
          : Array.from({ length: n }, (_, i) => { const id = (c[k] || [])[i]; return `<td>${id ? `<ol class="pp-dc nd-one">${line(id, '')}</ol>` : ''}</td>`; }).join('');
        return `<tr><td class="nd-team"><a href="#now/depth/${code.toLowerCase()}">${logo(code)}<span>${esc(T[code].short || code)}</span></a></td>${cells}</tr>`; }).join('')).join('');
    return `<p class="nd-note">Every team’s top ${n} ${name.toLowerCase()}, by division. Tap a team for its full depth chart.</p>
      <div class="card tbl-wrap"><table class="nd-tbl"><thead><tr><th class="l">Team</th>${Array.from({ length: n }, (_, i) => `<th class="l">${P}${i + 1}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function render(ctx, a, b) {
    X = ctx; load();
    if (failed) return '<p class="error">The depth charts didn’t load. Refresh the page to try again.</p>';
    if (!T) return '<p class="loading">Loading depth charts…</p>';
    OWN = null;
    const pos = a === 'pos', P = pos ? ((b || 'qb').toUpperCase()) : null;
    let code = !pos && a ? a.toUpperCase() : null;
    if (code && !T[code]) code = null;
    if (!pos && !code) { try { code = localStorage.getItem(LK); } catch (e) {} if (!code || !T[code]) code = 'ARI'; }
    if (code) try { localStorage.setItem(LK, code); } catch (e) {}
    const seg = `<nav class="rf-sub seg now-sub nd-mode">${[['team', 'By team', `#now/depth/${(code || (function () { try { return localStorage.getItem(LK); } catch (e) { return ''; } })() || 'ARI').toLowerCase()}`], ['pos', 'By position', '#now/depth/pos/' + (P || 'QB').toLowerCase()]]
      .map(([m, l, h]) => `<a href="${h}"${(m === 'pos') === pos ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
    const posSeg = pos ? `<nav class="rf-sub seg now-sub nd-pos">${POS.map(([p]) => `<a href="#now/depth/pos/${p.toLowerCase()}"${p === P ? ' aria-current="page"' : ''}>${p}</a>`).join('')}</nav>` : '';
    return `<section class="nd"><h2 class="sec">NFL Depth Charts <small>ESPN’s current offensive depth charts</small></h2>
      <div class="nd-ctl">${seg}${posSeg}</div>
      ${pos && POS.some(p => p[0] === P) ? byPos(P) : byTeam(code)}
      <p class="rf-foot">From ESPN’s depth charts, which teams update through the week. The logo shows which FBP team has each player; your players are highlighted. Defense and special teams aren’t shown.</p></section>`;
  }
  return { render };
})();
