#!/usr/bin/env python3
"""Flood-Net investigation 04: fetch what Flood-Net itself received.

    python tools/investigations/northern_nsw_bad_data_fetch.py

Reads only the public agent API (https://floodwarning.net/api/v1), never the
database, so it costs the database's small disk budget almost nothing (CLAUDE.md,
"Querying the live database by hand"). Writes into
data/investigations/2026-12-northern-nsw-bad-data/:

  floodnet_raw.csv     every raw reading Flood-Net took in for the stations in
                       STATIONS, 6 Nov to 7 Dec 2026 (UTC), a week a call
  area_stations.json   every station within 45 km of the two sites
  radio_paths.json     each station's repeaters and best path to a base

The Elements 360 exports beside them came from the owner. The rollup queries
(northern_nsw_bad_data.sql) were run by hand through the Supabase connector and
their answers saved as CSV beside these.
"""
import csv, json, os, time, urllib.request, urllib.error, urllib.parse

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
API = 'https://floodwarning.net/api/v1'
CENTRE = (-28.33, 153.30)
WINDOWS = ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27', '2026-12-04', '2026-12-08']


def get(url):
    for i in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'floodnet-investigation/1.0',
                                                       'Accept': 'application/json'})
            return json.load(urllib.request.urlopen(req, timeout=90))
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504):
                time.sleep(8 * (i + 1))
                continue
            raise
    raise RuntimeError('gave up on ' + url)


def stations_near():
    out, url = [], f'{API}/stations?near={CENTRE[0]},{CENTRE[1]}&radius_km=45&limit=100'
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
            time.sleep(0.4)
    return rows


def main(ids):
    os.makedirs(OUT, exist_ok=True)
    area = stations_near()
    json.dump(area, open(os.path.join(OUT, 'area_stations.json'), 'w'), indent=0)
    paths = {}
    for s in area:
        if 'field' in s['roles'] or 'repeater' in s['roles']:
            try:
                p = get(f"{API}/stations/{s['id']}/radio-path")
            except urllib.error.HTTPError as e:
                print('radio-path', s['id'], e.code)
                continue
            paths[s['id']] = {k: p.get(k) for k in ('summary', 'best_path', 'repeaters')}
            time.sleep(0.3)
    json.dump(paths, open(os.path.join(OUT, 'radio_paths.json'), 'w'), indent=0)
    cols = ['station_id', 't', 'addr', 'value_raw', 'quality', 'received_at', 'base_station', 'path',
            'dup_count', 'freq_mhz', 'level_dbfs', 'rssi_dbm', 'snr_db']
    with open(os.path.join(OUT, 'floodnet_raw.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(cols)
        for sid in ids:
            rows = raw_readings(sid)
            print(sid, len(rows))
            for r in rows:
                w.writerow([sid] + [r.get(c, '') for c in cols[1:]])


if __name__ == '__main__':
    import sys
    main(sys.argv[1:] or ['boat_harbour_rous_r', 'tyalgum_br_tya'])


def area_raw(path):
    """Every raw reading of every field station within 45 km (for the area-wide
    tests). Large (tens of MB), so it is kept out of the repository: run this to
    make it again while the API still holds the days (raw readings: 90 days)."""
    area = json.load(open(os.path.join(OUT, 'area_stations.json')))
    cols = ['station_id', 't', 'addr', 'value_raw', 'received_at', 'base_station']
    with open(path, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(cols)
        for s in area:
            if 'field' not in s['roles'] or not (s.get('telemetry') or {}).get('last_reading_at'):
                continue
            rows = raw_readings(s['id'])
            for r in rows:
                w.writerow([s['id']] + [r.get(c, '') for c in cols[1:]])
            f.flush()
            print(s['id'], len(rows), flush=True)
