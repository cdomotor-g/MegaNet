#!/usr/bin/env python3
"""Flood-Net investigation 07: each station's bad share week by week, from Flood-Net's own copies.

    python tools/investigations/northern_nsw_bad_routes_weeks.py

Reads data/investigations/2026-12-northern-nsw-bad-routes/area_raw.csv (made by
northern_nsw_bad_routes_fetch.py, not committed) and counts with investigation 04's
rule (northern_nsw_bad_data_lib.py: a copy is bad 16 counts or more from its
transmission's clean value). Writes, beside it:

  weekly.csv       station_id, week (Monday, Brisbane time), copies, bad
  stations.csv     per station over the whole window: copies, bad, share, and the
                   share in the first and last three whole weeks
  marks.json       adds the set "floodnet": stations marked from these shares
                   (bad 10% or more, good under 3%, 100 copies or more; worse or
                   better where the last three weeks differ from the first three
                   by 8 points or more and by half or more), for the score script
"""
import collections
import csv
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import northern_nsw_bad_data_lib as lib  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-routes')
D04 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
BAD, GOOD, MIN_N = 0.10, 0.03, 100
STEP_PTS, STEP_RATIO = 0.08, 1.5


def week_of(t):
    a = (t + lib.AEST).date()
    return a - dt.timedelta(days=a.weekday())


def main():
    by = collections.defaultdict(set)
    for r in csv.DictReader(open(os.path.join(D, 'area_raw.csv'), newline='', encoding='utf-8')):
        if r['addr'].startswith('a:'):
            by[(r['station_id'], r['addr'])].add((lib.parse_utc(r['t']), int(r['value_raw'])))
    wk = collections.defaultdict(lambda: [0, 0])
    for (sid, _addr), cp in by.items():
        for tx in lib.classify(sorted(cp)):
            for c in tx['copies']:
                k = (sid, week_of(c[0]))
                wk[k][0] += 1
                wk[k][1] += c[2]
    weeks = sorted({w for _, w in wk})
    full = weeks[1:-1]               # whole weeks only
    with open(os.path.join(D, 'weekly.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['station_id', 'week', 'copies', 'bad'])
        for (sid, wkd), (n, b) in sorted(wk.items()):
            w.writerow([sid, wkd.isoformat(), n, b])
    names = {s['id']: s for s in json.load(open(os.path.join(D, 'area_stations.json')))}
    lm = json.load(open(os.path.join(D04, 'link_model.json')))['stations']
    rows = []
    for sid in sorted({s for s, _ in wk}):
        n = sum(wk[(sid, x)][0] for x in weeks)
        b = sum(wk[(sid, x)][1] for x in weeks)
        f3 = [wk[(sid, x)] for x in full[:3]]
        l3 = [wk[(sid, x)] for x in full[-3:]]
        fn, fb = sum(a for a, _ in f3), sum(c for _, c in f3)
        ln, lb = sum(a for a, _ in l3), sum(c for _, c in l3)
        s = names.get(sid, {})
        rows.append({'station_id': sid, 'name': s.get('name', sid), 'number': s.get('station_number', ''),
                     'repeater': 'repeater' in (s.get('roles') or []), 'in_link_model': sid in lm,
                     'copies': n, 'bad': b, 'share': round(b / n, 4) if n else '',
                     'first3_copies': fn, 'first3_share': round(fb / fn, 4) if fn else '',
                     'last3_copies': ln, 'last3_share': round(lb / ln, 4) if ln else ''})
    rows.sort(key=lambda r: -(r['share'] or 0))
    with open(os.path.join(D, 'stations.csv'), 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    marks = json.load(open(os.path.join(D, 'marks.json'), encoding='utf-8'))
    st = {}
    for r in rows:
        if not r['in_link_model'] or r['copies'] < MIN_N:
            continue
        sh = r['share']
        f, l = r['first3_share'], r['last3_share']
        mark = None
        if f != '' and l != '' and r['first3_copies'] >= 50 and r['last3_copies'] >= 50:
            if l - f >= STEP_PTS and l >= f * STEP_RATIO:
                mark = 'worse'
            elif f - l >= STEP_PTS and f >= l * STEP_RATIO:
                mark = 'better'
        if mark is None:
            mark = 'bad' if sh >= BAD else 'good' if sh < GOOD else None
        if mark:
            st[r['station_id']] = {'mark': mark, **({'date': full[len(full) // 2].isoformat()} if mark in ('worse', 'better') else {})}
    marks['sets']['floodnet'] = {
        'label': f"From Flood-Net's own copies, {weeks[0]:%d %b} – {min(weeks[-1] + dt.timedelta(days=6), dt.date(2026, 12, 9)):%d %b %Y}",
        'stations': st,
    }
    json.dump(marks, open(os.path.join(D, 'marks.json'), 'w', encoding='utf-8'), indent=1)
    print(len(rows), 'stations;', collections.Counter(v['mark'] for v in st.values()))
    for r in rows[:25]:
        print(f"{r['name'][:32]:32} {r['copies']:6} {r['share']:.3f}  first3 {r['first3_share']}  last3 {r['last3_share']}")


if __name__ == '__main__':
    main()
