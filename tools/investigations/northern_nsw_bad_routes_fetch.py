#!/usr/bin/env python3
"""Flood-Net investigation 07: fetch what Flood-Net itself received, week by week.

    python tools/investigations/northern_nsw_bad_routes_fetch.py

Reads only the public agent API (https://floodwarning.net/api/v1), never the
database (CLAUDE.md, "Querying the live database by hand"). Writes into
data/investigations/2026-12-northern-nsw-bad-routes/:

  area_stations.json   every station within 55 km of the Tweed centre
  radio_paths.json     each one's repeaters (with pass-range flags) and best path
  area_raw.csv         every raw reading of every field station there, from
                       12 Oct 2026 (Flood-Net first hears them 15-19 Oct) to 9 Dec.
                       Tens of MB, so it is not committed: run this again while
                       the API still holds the days (raw readings: 90 days).
"""
import csv, json, os, sys, time, urllib.request, urllib.error

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-routes')
API = 'https://floodwarning.net/api/v1'
CENTRE = (-28.40, 153.33)
RADIUS_KM = 55
WINDOWS = ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16',
           '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-10']


def get(url):
    for i in range(6):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'floodnet-investigation/1.0',
                                                       'Accept': 'application/json'})
            return json.load(urllib.request.urlopen(req, timeout=90))
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504):
                time.sleep(8 * (i + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            time.sleep(8 * (i + 1))
    raise RuntimeError('gave up on ' + url)


def stations_near():
    out, url = [], f'{API}/stations?near={CENTRE[0]},{CENTRE[1]}&radius_km={RADIUS_KM}&limit=100'
    while url:
        d = get(url)
        out += d['stations']
        url = d.get('next')
    return out


def raw_readings(sid):
    rows = []
    for a, b in zip(WINDOWS, WINDOWS[1:]):
        url = f'{API}/stations/{sid}/readings?resolution=raw&from={a}T00:00Z&to={b}T00:00Z&limit=5000'
        while url:
            d = get(url)
            rows += d['rows']
            url = d.get('next')
            time.sleep(0.3)
    return rows


def main():
    os.makedirs(OUT, exist_ok=True)
    area = stations_near()
    json.dump(area, open(os.path.join(OUT, 'area_stations.json'), 'w'), indent=0)
    print('stations', len(area), flush=True)
    paths = {}
    for s in area:
        if 'field' in s['roles'] or 'repeater' in s['roles']:
            try:
                p = get(f"{API}/stations/{s['id']}/radio-path")
            except urllib.error.HTTPError as e:
                print('radio-path', s['id'], e.code)
                continue
            paths[s['id']] = {k: p.get(k) for k in ('summary', 'best_path', 'repeaters')}
            time.sleep(0.2)
    json.dump(paths, open(os.path.join(OUT, 'radio_paths.json'), 'w'), indent=0)
    if '--paths-only' in sys.argv:
        return
    cols = ['station_id', 't', 'addr', 'value_raw', 'received_at', 'base_station', 'path']
    with open(os.path.join(OUT, 'area_raw.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(cols)
        for s in area:
            if 'field' not in s['roles'] or not (s.get('telemetry') or {}).get('last_reading_at'):
                continue
            rows = raw_readings(s['id'])
            for r in rows:
                w.writerow([s['id']] + [r.get(c, '') if not isinstance(r.get(c), list) else '>'.join(map(str, r[c]))
                                        for c in cols[1:]])
            f.flush()
            print(s['id'], len(rows), flush=True)


if __name__ == '__main__':
    main()
