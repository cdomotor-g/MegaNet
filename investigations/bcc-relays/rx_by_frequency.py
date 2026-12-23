"""Which frequency does 18 Bateson hear each BCC-linked station on? Uses the public read-only agent API
(floodwarning.net/api/v1/stations/{id}/receptions, 6 h per call). Writes rx_by_frequency.csv (per station x frequency)
and rx_summary_by_frequency.csv. Run: python rx_by_frequency.py"""
import csv, json, os, time, urllib.request, urllib.parse, datetime, collections
here = os.path.dirname(os.path.abspath(__file__))
ids = sorted({r['floodnet_station'] for r in csv.DictReader(open(os.path.join(here, 'bcc_vs_floodnet.csv'))) if r['floodnet_station']}
             | {'the_summit_alert', 'constitution_hill_al', 'eildon_hill_al', 'mt_gravatt_lookout_a'})
since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M:%SZ')
agg = collections.defaultdict(lambda: dict(n=0, snr=[], lvl=[], first=None, last=None, via=set()))
for k, sid in enumerate(ids):
    url = 'https://floodwarning.net/api/v1/stations/%s/receptions?since=%s&limit=500' % (sid, urllib.parse.quote(since))
    try:
        d = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'floodnet-investigation/1.0'}), timeout=30))
    except Exception as e:
        print('ERR', sid, e); time.sleep(2); continue
    for r in d.get('receptions', []):
        if r.get('base_station') != '18 Bateson' or r.get('freq_mhz') is None: continue
        a = agg[(sid, round(r['freq_mhz'], 3))]; a['n'] += 1
        if r.get('snr_db') is not None: a['snr'].append(r['snr_db'])
        if r.get('level_dbfs') is not None: a['lvl'].append(r['level_dbfs'])
        a['first'] = min(a['first'] or r['heard_at'], r['heard_at']); a['last'] = max(a['last'] or r['heard_at'], r['heard_at'])
        a['via'].add((r.get('sent_by') or {}).get('station_id', ''))
    time.sleep(1.2)
med = lambda v: sorted(v)[len(v)//2] if v else ''
rows = [dict(station=s, freq_mhz=f, receptions=a['n'], snr_median_db=med(a['snr']), level_median_dbfs=med(a['lvl']), first=a['first'], last=a['last'], sent_by='; '.join(sorted(a['via'])))
        for (s, f), a in sorted(agg.items())]
with open(os.path.join(here, 'rx_by_frequency.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
tot = collections.defaultdict(lambda: [0, set()])
for r in rows: tot[r['freq_mhz']][0] += r['receptions']; tot[r['freq_mhz']][1].add(r['station'])
with open(os.path.join(here, 'rx_summary_by_frequency.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['freq_mhz', 'receptions', 'stations']); [w.writerow([k, v[0], len(v[1])]) for k, v in sorted(tot.items())]
print('since', since); [print(k, v[0], len(v[1])) for k, v in sorted(tot.items())]
