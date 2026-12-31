#!/usr/bin/env python3
"""Build mock-board.json: the rookie order the hub's Rookie Draft mock uses.

The mock ranks rookies by one chosen big board (BOARD below) instead of the
pricer's blended average. Projected NFL picks still come from sources.json,
computed exactly as build_players.py does, so prices match the Rookie Pricer.

Usage:  python3 build_mock_board.py     (run from the rookie-pricer folder)
To switch boards: replace SOURCE and BOARD and rerun.
"""
import json, os
from datetime import date

SOURCE = {'name': 'DraftSharks 2027 superflex rookie rankings (top 100)',
          'url': 'https://www.draftsharks.com/article/2027-superflex-rookie-rankings',
          'date': '2026-12-23'}
# rank order: name, position, school
BOARD = [
    ('Jeremiah Smith', 'WR', 'Ohio State'), ('Drew Mestemaker', 'QB', 'Oklahoma State'), ('Charlie Becker', 'WR', 'Indiana'),
    ('CJ Carr', 'QB', 'Notre Dame'), ('Darian Mensah', 'QB', 'Miami'), ('Nick Marsh', 'WR', 'Indiana'),
    ('Jadan Baugh', 'RB', 'Florida'), ('Austin Simmons', 'QB', 'Missouri'), ('Ryan Coleman-Williams', 'WR', 'Alabama'),
    ('Reed Harris', 'WR', 'Arizona State'), ('KJ Duff', 'WR', 'Rutgers'), ("Trey'Dez Green", 'TE', 'LSU'),
    ('Kewan Lacy', 'RB', 'Ole Miss'), ('Trinidad Chambliss', 'QB', 'Ole Miss'), ('Jamari Johnson', 'TE', 'Oregon'),
    ('Bryant Wesco Jr.', 'WR', 'Clemson'), ('Arch Manning', 'QB', 'Texas'), ('Dylan Riley', 'RB', 'Boise State'),
    ('DeSean Bishop', 'RB', 'Tennessee'), ('LJ Martin', 'RB', 'BYU'), ('Wyatt Young', 'WR', 'Oklahoma State'),
    ('Isaac Brown', 'RB', 'Louisville'), ('Wayshawn Parker', 'RB', 'Utah'), ('Jamal Roberts', 'RB', 'Missouri'),
    ('Jackson Harris', 'WR', 'LSU'), ('Cam Coleman', 'WR', 'Texas'), ('Ryan Wingo', 'WR', 'Texas'),
    ('Luke Reynolds', 'TE', 'Virginia Tech'), ('Deuce Alexander', 'WR', 'Ole Miss'), ('Duce Robinson', 'WR', 'Florida State'),
    ('Eli Gillman', 'RB', 'Montana'), ('Jayden Maiava', 'QB', 'USC'), ('Collin Dixon', 'WR', 'Illinois'),
    ('Carlos Hernandez', 'WR', 'Wake Forest'), ('Mark Fletcher Jr.', 'RB', 'Miami'), ('Antwan Raymond', 'RB', 'Rutgers'),
    ('Wayne Knight', 'RB', 'UCLA'), ('Waymond Jordan', 'RB', 'USC'), ('Gio Lopez', 'QB', 'Wake Forest'),
    ('Brendan Sorsby', 'QB', 'Texas Tech'), ('Lee Beebe Jr.', 'RB', 'Indiana'), ('Nate Frazier', 'RB', 'Georgia'),
    ('Keyjuan Brown', 'RB', 'Louisville'), ('Easton Messer', 'WR', 'Florida Atlantic'), ('Mario Craver', 'WR', 'Texas A&M'),
]
# board spelling -> spelling used in sources.json
ALIAS = {}

here = os.path.dirname(os.path.abspath(__file__))
src = json.load(open(os.path.join(here, 'sources.json')))
cfg = src['settings']
as_of = date.fromisoformat(src['asOf'])


def weight(s):
    age = (as_of - date.fromisoformat(s['date'])).days
    return 0.0 if age > cfg['windowDays'] else s.get('weight', 1) * 0.5 ** (max(age, 0) / cfg['halfLifeDays'])


def wavg(pairs):
    tot = sum(w for _, w in pairs)
    return sum(v * w for v, w in pairs) / tot


nfl = [(s, weight(s)) for s in src['nflSources']]
nfl = [(s, w) for s, w in nfl if w > 0]
boards = [(s, w) for s, w in nfl if s['type'] == 'board']
mocks = [(s, w) for s, w in nfl if s['type'] == 'mock']
known = {n for s, _ in nfl for n in s['picks']} | set(src.get('actualNflPicks', {}))


def nfl_pick(name):
    """Same as build_players.py; None when no NFL source mentions the player."""
    actual = src.get('actualNflPicks', {})
    if name in actual:
        return actual[name]
    if name not in known and not boards:
        return None  # with a current big board, anyone it leaves out counts as missingBigBoardRank, as in build_players.py
    board_vals = [(s['picks'].get(name, cfg['missingBigBoardRank']), w) for s, w in boards]
    board_est = wavg(board_vals) if board_vals else cfg['missingBigBoardRank']
    mock_vals = [(s['picks'].get(name, max(cfg['missingNflMockFloor'], board_est)), w) for s, w in mocks]
    # settings.nflPickFromMocks: when any current mock draft has him, his slot comes from the mocks alone
    # (big boards rank talent, mocks place players with teams); otherwise boards and mocks blend
    if cfg.get('nflPickFromMocks') and any(name in s['picks'] for s, _ in mocks):
        return min(cfg['undraftedPick'], round(wavg(mock_vals)))
    return min(cfg['undraftedPick'], round(wavg(board_vals + mock_vals)))


out, missing = [], []
for rank, (name, pos, school) in enumerate(BOARD, 1):
    pick = nfl_pick(ALIAS.get(name, name))
    if pick is None:
        missing.append(name)
    out.append({'rank': rank, 'name': name, 'pos': pos, 'school': school, 'nflPick': pick})
data = {'season': src['season'], 'mode': src['mode'], 'asOf': src['asOf'], 'board': SOURCE,
        'note': f"Rookie order: {SOURCE['name']}. Projected NFL picks: the Rookie Pricer's sources (as of {src['asOf']}); "
                "players no NFL source mentions price as undrafted.",
        'players': out}
json.dump(data, open(os.path.join(here, 'mock-board.json'), 'w'), indent=1, ensure_ascii=False)
print(f'Wrote {len(out)} players to mock-board.json; no NFL projection for {len(missing)}: {", ".join(missing)}')
