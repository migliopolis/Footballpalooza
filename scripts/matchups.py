#!/usr/bin/env python3
"""This week's matchups with a head-to-head breakdown -> data/matchups.json

Reads data/league-now.json (standings, results, the upcoming schedule and the playoff
simulation) and data/reference.json (every game since 2019, playoffs included).

For each game in the next unplayed week:
  - tale of the tape: record, seed, points, average, last three weeks, streak, high/low
  - win chance from the playoff simulation
  - stakes: each team's playoff and bye odds after a win and after a loss
  - the series since 2019: overall record, playoff meetings, current streak,
    average score, biggest win each way, and every meeting
Game of the week: what's at stake for both teams (playoff odds, then bye and 1 seed odds at half and quarter
weight), scaled by how good the two teams are (their power ratings, cubed, so a game between top teams beats one
where only one side matters) and by how close the game is. A blowout pick or a game only one team needs doesn't get it.
"""
import json, os
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
J = lambda p: json.load(open(os.path.join(ROOT, 'data', p)))


def main():
    now, ref = J('league-now.json'), J('reference.json')
    week = now.get('currentWeek') or now['weeksPlayed'] + 1   # in the playoffs, the current bracket week
    # after the regular season: the playoff games of the coming week, if the bracket has them (league-now.json playoffs)
    po = {(g['week'], frozenset((g['a'], g['b']))): g['label'] for g in ((now.get('playoffs') or {}).get('games') or []) if g['a'] and g['b']}
    if week > now['lastRegularSeasonWeek'] and not any(w == week for w, _ in po):
        json.dump({'season': now['season'], 'week': None, 'games': []}, open(os.path.join(ROOT, 'data', 'matchups.json'), 'w'))
        return
    cur = int(ref['meta']['current_year'])
    by = {t['id']: t for t in now['standings']}
    odds = (now.get('odds') or {}).get('teams', {})

    # every played game since 2019, tagged regular season or playoff round
    games = []
    for y, rows in ref['schedules_by_year'].items():
        y = int(y)
        br = ref['playoff_brackets'].get(str(y)) or {}
        pw = ref['playoff_weeks_by_year'].get(str(y)) or []
        kinds = {}
        def tag(g, k):
            kinds[frozenset((g['franchiseA'], g['franchiseB']))] = k
        for g in br.get('round1_games', []): tag(g, 'Playoffs · Round 1')
        for g in br.get('semifinal_games', []): tag(g, 'Playoffs · Semifinal')
        if br.get('championship_game'): tag(br['championship_game'], 'Championship')
        for g in rows:
            wk = int(g['week'])
            sa, sb = float(g['scoreA'] or 0), float(g['scoreB'] or 0)
            if y == cur and wk > now['weeksPlayed']: continue
            if sa == 0 and sb == 0: continue
            kind = 'Regular season'
            if wk in pw:
                kind = kinds.get(frozenset((g['franchiseA'], g['franchiseB'])), '3rd-place game') if wk == pw[-1] else \
                    kinds.get(frozenset((g['franchiseA'], g['franchiseB'])), 'Playoffs')
            games.append(dict(y=y, w=wk, a=g['franchiseA'], b=g['franchiseB'], sa=sa, sb=sb, kind=kind))
    games.sort(key=lambda g: (g['y'], g['w']))

    # this season's weekly scores for averages, last three, highs and lows
    mine = {}
    for wk, a, sa, b, sb in now['games']:
        mine.setdefault(a, []).append((wk, sa)); mine.setdefault(b, []).append((wk, sb))
    pf_rank = {t['id']: i + 1 for i, t in enumerate(sorted(now['standings'], key=lambda t: -t['pf']))}

    # MFL's projection for each team's lineup as it's set now (data/mfl/projections.json, from refresh_mfl.py)
    try:
        PJ = J('mfl/projections.json')
    except Exception:
        PJ = {}
    pw_pts = (PJ.get('players') or {}).get(str(week)) or {}
    lineups = (PJ.get('lineups') or {}) if PJ.get('lineupsWeek') == week else {}

    # a player ruled out (Out, IR, suspended, PUP) projects to zero, whatever MFL's projection still says
    try:
        inj = (J('mfl/injuries.json') or {}).get('injuries') or {}
    except Exception:
        inj = {}
    inj = inj.get('injury') if isinstance(inj, dict) else inj
    ruled_out = {str(i.get('id')) for i in (inj if isinstance(inj, list) else [inj] if inj else [])
                 if str(i.get('status') or '').lower().startswith(('out', 'ir', 'injured reserve', 'susp', 'pup', 'nfi', 'holdout'))}

    # the look-ahead lineup (Matchups only; real lineups always come from MFL): every healthy player on the active
    # roster, ranked by this week's projection plus a nudge for how often his team started him the last three weeks,
    # filling QB, 2 RB, 2 WR, TE, defense and the best RB/WR/TE left as the flex. Someone ruled out gives way to the next.
    try:
        RO = (J('mfl/rosters.json').get('rosters') or {}).get('franchise') or []
        POS = {k: (v[1] if isinstance(v, list) else (v or {}).get('position', '')) for k, v in (J('mfl/players.json').get('players') or {}).items()}
        WR = J('mfl/weeklyResults.json').get('weeks') or {}
    except Exception:
        RO, POS, WR = [], {}, {}
    recent = [str(w) for w in range(week - 3, week) if str(w) in WR]

    def guess(tid):
        f = next((x for x in RO if x.get('id') == tid), None)
        if not f or not pw_pts:
            return None
        pl = f.get('player') or []
        pl = pl if isinstance(pl, list) else [pl]
        starts = {}
        for w in recent:
            for pid, _ in (WR[w].get(tid) or {}).get('s') or []:
                starts[str(pid)] = starts.get(str(pid), 0) + 1
        pool = [(str(p['id']), (POS.get(str(p['id'])) or '').upper().replace('DEF', 'DEF')) for p in pl if p.get('status') == 'ROSTER' and str(p['id']) not in ruled_out]
        score = lambda pid: float(pw_pts.get(pid) or 0) + 1.5 * starts.get(pid, 0)
        pool.sort(key=lambda x: -score(x[0]))
        out, used = [], set()
        for pos, n in (('QB', 1), ('RB', 2), ('WR', 2), ('TE', 1), ('DEF', 1)):
            for pid, ps in pool:
                if n and ps == pos and pid not in used:
                    out.append(pid); used.add(pid); n -= 1
        flex = next((pid for pid, ps in pool if ps in ('RB', 'WR', 'TE') and pid not in used), None)
        if flex:
            out.append(flex)
        return out

    _g = {}
    gl = lambda tid: _g.setdefault(tid, guess(tid))

    def projected(tid):
        st = lineups.get(tid) or []
        if not pw_pts or not st:
            return None, None
        return round(sum(0 if p in ruled_out else pw_pts.get(p, 0) for p in st), 1), sum(1 for p in st if not pw_pts.get(p))

    def tape(tid, opp):
        t, s = by[tid], sorted(mine.get(tid, []))
        sc = [x for _, x in s]
        o = odds.get(tid) or {}
        g = next((x for x in o.get('ownGames', []) if x['week'] == week and x['opp'] == opp), None)
        return dict(
            id=tid, w=t['w'], l=t['l'], t=t['t'], seed=t.get('seed'), division=t['divisionName'],
            pf=t['pf'], pfRank=pf_rank[tid], avg=round(sum(sc) / len(sc), 1) if sc else None,
            last3=round(sum(sc[-3:]) / len(sc[-3:]), 1) if sc else None, streak=t.get('streak'),
            high=max(sc) if sc else None, low=min(sc) if sc else None,
            allPlay=f"{t['allPlayW']}-{t['allPlayL']}" + (f"-{t['allPlayT']}" if t.get('allPlayT') else ''),
            winProb=g['winProb'] if g else None,
            proj=projected(tid)[0], projZero=projected(tid)[1],
            lineup=lineups.get(tid) or None,   # this week's starters as set in MFL
            guess=gl(tid), guessProj=round(sum(float(pw_pts.get(p) or 0) for p in gl(tid)), 1) if gl(tid) else None,   # the look-ahead lineup
            playoff=o.get('playoff'), bye=o.get('bye'),
            ifWin=g['ifWin'][:2] if g else None, ifLoss=g['ifLoss'][:2] if g else None,
        )

    def series(a, b):
        ms = [g for g in games if {g['a'], g['b']} == {a, b}]
        rec = {a: 0, b: 0, 'tie': 0}; pts = {a: [], b: []}; big = {a: None, b: None}; po = []
        out = []
        for g in ms:
            s = {g['a']: g['sa'], g['b']: g['sb']}
            pts[a].append(s[a]); pts[b].append(s[b])
            win = a if s[a] > s[b] else b if s[b] > s[a] else None
            rec[win or 'tie'] += 1
            if win:
                m = round(abs(s[a] - s[b]), 1)
                if not big[win] or m > big[win]['margin']:
                    big[win] = dict(y=g['y'], w=g['w'], margin=m, score=f"{s[win]:.1f}-{s[b if win == a else a]:.1f}")
            row = dict(y=g['y'], w=g['w'], sa=s[a], sb=s[b], win=win, kind=g['kind'])
            out.append(row)
            if g['kind'] != 'Regular season': po.append(row)
        streak = None
        for r in reversed(out):
            if r['win'] is None: break
            if streak is None: streak = [r['win'], 1]
            elif r['win'] == streak[0]: streak[1] += 1
            else: break
        return dict(
            games=len(out), w={a: rec[a], b: rec[b]}, t=rec['tie'],
            avg={a: round(sum(pts[a]) / len(pts[a]), 1) if pts[a] else None, b: round(sum(pts[b]) / len(pts[b]), 1) if pts[b] else None},
            streak=dict(id=streak[0], n=streak[1]) if streak else None,
            biggest=big, playoff=list(reversed(po)), recent=list(reversed(out)),
            divisionGame=by[a]['division'] == by[b]['division'],
        )

    out = []
    for wk, a, b in now['upcoming']:
        if wk != week: continue
        A, B = tape(a, b), tape(b, a)
        swing = sum((x['ifWin'][0] - x['ifLoss'][0]) for x in (A, B) if x['ifWin'])
        stakes = sum(sum(wt * (x['ifWin'][i] - x['ifLoss'][i]) for i, wt in enumerate((1, .5, .25)) if i < len(x['ifWin']))
                     for x in (A, B) if x['ifWin'])
        pw = {t['id']: t.get('pwr') or 0 for t in now['standings']}
        top = max(pw.values()) or 1
        quality = ((pw.get(a, 0) + pw.get(b, 0)) / 2 / top) ** 3
        p = (A.get('winProb') or 50) / 100
        close = .5 + .5 * (1 - abs(2 * p - 1))
        out.append(dict(away=a, home=b, teams={a: A, b: B}, series=series(a, b), swing=round(swing, 1),
                        gotwScore=round(stakes * quality * close, 1)))
        if po.get((wk, frozenset((a, b)))):
            out[-1]['round'] = po[(wk, frozenset((a, b)))]
    # commissioner's pick (data/gotw-override.json: {"season", "week", "away", "home", "note"}) beats the formula for that week
    try:
        ov = J('gotw-override.json')
    except (OSError, ValueError):
        ov = None
    pick = None
    if ov and str(ov.get('season')) in str(now['season']) and ov.get('week') == week:
        pick = next((g for g in out if {g['away'], g['home']} == {ov.get('away'), ov.get('home')}), None)
    if pick:
        pick['gotw'] = True
        if ov.get('note'): pick['gotwNote'] = ov['note']
    elif out:
        max(out, key=lambda g: g['gotwScore'])['gotw'] = True
    out.sort(key=lambda g: (not g.get('gotw'), -g['gotwScore']))

    json.dump(dict(season=now['season'], week=week, through=now['weeksPlayed'], since=min(g['y'] for g in games),
                   generated=datetime.now(timezone.utc).isoformat(timespec='seconds'), games=out),
              open(os.path.join(ROOT, 'data', 'matchups.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
