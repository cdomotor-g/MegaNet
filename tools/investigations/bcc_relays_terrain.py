"""BCC relays: radio path from Test Bench to four candidate relay sites, over Copernicus GLO-30 terrain.

Usage: python bcc_relays_terrain.py <dem_dir> <out_dir>
  <dem_dir> holds Copernicus_DSM_COG_10_S28_00_E152_00_DEM.tif and ..._E153_00_DEM.tif
  (free, https://copernicus-dem-30m.s3.amazonaws.com/). Needs numpy and tifffile.
Modelled only: nothing here was measured. Copernicus is a surface model (it includes
trees and buildings), so it reads a little high over bush and towns.
"""
import sys, math, csv, os
import numpy as np, tifffile

DEM_DIR, OUT = sys.argv[1], sys.argv[2]
tiles = {}
for lon0 in (152, 153):
    a = tifffile.imread(os.path.join(DEM_DIR, f'Copernicus_DSM_COG_10_S28_00_E{lon0}_00_DEM.tif'))
    tiles[lon0] = a                      # rows run north (-27) to south (-28), 3600 cells a degree

def elev(lat, lon):
    """Bilinear ground (surface) height in metres at a point; tile S28 covers lat -28..-27."""
    t = tiles[int(math.floor(lon))]
    x = (lon - math.floor(lon)) * 3600 - 0.5
    y = (-27.0 - lat) * 3600 - 0.5
    x0, y0 = int(math.floor(x)), int(math.floor(y)); fx, fy = x - x0, y - y0
    g = lambda r, c: float(t[min(max(r, 0), 3599), min(max(c, 0), 3599)])
    return (g(y0, x0) * (1 - fx) * (1 - fy) + g(y0, x0 + 1) * fx * (1 - fy)
            + g(y0 + 1, x0) * (1 - fx) * fy + g(y0 + 1, x0 + 1) * fx * fy)

R = 6371000.0
def haversine(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0]); dl = math.radians(b[1] - a[1])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))
def bearing(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0]); dl = math.radians(b[1] - a[1])
    return (math.degrees(math.atan2(math.sin(dl) * math.cos(p2), math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl))) + 360) % 360

BASE = ('Test Bench', -27.54, 152.82)   # a rough spot, not where the receiver is (see investigations/bcc-relays/summary.md)
SITES = [  # name, lat, lon, source of the position
    ('Mt Coot-tha', -27.464722, 152.945278, 'stations.json mt_coot_tha_al'),
    ('The Summit', -27.4636, 152.9472, 'stations.json the_summit_alert'),
    ('Constitution Hill', -27.479697, 152.954238, 'stations.json constitution_hill_al'),
    ('Brisbane Square', -27.47041, 153.02257, 'ACMA register site 138388 (BCC Site 266 George St)'),
]
K = 4 / 3          # standard earth-radius factor, as the app's profile uses
STEP = 30.0        # metres between samples: the DEM's own spacing

def profile(a, b):
    d = haversine(a, b); n = max(int(d / STEP), 2)
    out = []
    for i in range(n + 1):
        f = i / n
        # straight lat/lon interpolation is within a few metres over 30 km here
        lat = a[0] + (b[0] - a[0]) * f; lon = a[1] + (b[1] - a[1]) * f
        out.append((d * f, elev(lat, lon)))
    return d, out

def fspl(d_km, f_mhz): return 32.44 + 20 * math.log10(d_km) + 20 * math.log10(f_mhz)

def analyse(h1, h2, freq, d, prof, g1, g2):
    """Straight ray between antenna tips over a k=4/3 earth. Returns clearance of worst point
    in first-Fresnel radii and metres, knife-edge loss (single dominant edge) and FSPL."""
    lam = 299.792458 / freq
    z1, z2 = g1 + h1, g2 + h2
    worst = None
    for x, g in prof[1:-1]:
        bulge = x * (d - x) / (2 * K * R)
        ray = z1 + (z2 - z1) * x / d - bulge
        clr = ray - g
        r1 = math.sqrt(lam * x * (d - x) / d)
        rel = clr / r1
        if worst is None or rel < worst[0]: worst = (rel, clr, x, g, r1)
    rel, clr, x, g, r1 = worst
    v = -math.sqrt(2) * rel                  # Fresnel-Kirchhoff v from clearance/r1 (h/r1 = rel)
    # v = h*sqrt(2(d1+d2)/(lam d1 d2)) = -sqrt2 * clr / r1   (clr<0 means blocked)
    loss = 0.0 if v <= -0.78 else 6.9 + 20 * math.log10(math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1)
    return dict(worst_clearance_m=clr, worst_clearance_f1=rel, worst_at_km=x / 1000, worst_ground_m=g,
                knife_edge_db=loss, fspl_db=fspl(d / 1000, freq))

rows = []
base = (BASE[1], BASE[2]); gb = elev(*base)
for name, lat, lon, src in SITES:
    site = (lat, lon); d, prof = profile(base, site); gs = elev(*site)
    for h_base in (6, 10):                    # Assumption: Test Bench antenna 6 m or 10 m above ground
        for h_site in (15, 30):               # Assumption: relay antenna 15 m or 30 m above ground (no height on record)
            for freq in (151.550, 151.575):
                r = analyse(h_base, h_site, freq, d, prof, gb, gs)
                rows.append(dict(site=name, site_source=src, dist_km=round(d / 1000, 2),
                                 bearing_deg=round(bearing(base, site), 1), base_ground_m=round(gb, 1),
                                 site_ground_m=round(gs, 1), base_ant_agl_m=h_base, site_ant_agl_m=h_site,
                                 freq_mhz=freq, fspl_db=round(r['fspl_db'], 1),
                                 worst_clearance_m=round(r['worst_clearance_m'], 1),
                                 worst_clearance_f1=round(r['worst_clearance_f1'], 2),
                                 worst_at_km=round(r['worst_at_km'], 2), worst_ground_m=round(r['worst_ground_m'], 1),
                                 knife_edge_db=round(r['knife_edge_db'], 1),
                                 total_loss_db=round(r['fspl_db'] + r['knife_edge_db'], 1)))
    # profile file for the central case
    with open(os.path.join(OUT, f"profile_{name.lower().replace(' ', '_').replace('-', '_')}.csv"), 'w', newline='') as f:
        w = csv.writer(f); w.writerow(['dist_m', 'ground_m']); 
        for x, g in prof[::5]: w.writerow([round(x), round(g, 1)])
with open(os.path.join(OUT, 'test_bench_to_relay_paths.csv'), 'w', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
for r in rows:
    if r['base_ant_agl_m'] == 6 and r['site_ant_agl_m'] == 15 and r['freq_mhz'] == 151.575: print(r)
