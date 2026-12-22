// MegaNet — path-profile.js
//
//   PathProfile   the elevation-profile card on the Stations map: the ground
//                 between two points, what stands on it, and the Fresnel zone
//                 over it.
//   the path      fresnelR1, earthBulge, fresnelV, knifeEdgeDb, fsplDb,
//   physics       wattsToDbm, rmSystemOf, stationIsMast, stationAntenna,
//                 kFactorFor, terminalClutterDb, pathPropOf, pathAnalyse,
//                 PATH_VERDICT and the PATH_* constants. Shared with
//                 link-budget.js, map-los.js, map-fade.js, map-polar.js,
//                 map-3d.js and network-review.js, which is why they travel
//                 with this file rather than with the budget.
//   the radio     radioKey, radioOver, radioDefaults, radioVal, radioIsOver,
//   at each end   radioFreq, radioChanged, radioCommit: one set of figures
//                 per site — TX power, gain, line loss, antenna height,
//                 threshold — and one frequency, which this card (a
//                 clicked radio path's, map-backbone.js) and the link
//                 budget both price with.
//   pathMoreHtml  the disclosure the three cards keep their explaining in,
//                 so the figures are what is on the card.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc, escAttr, fmtKm, RM_NET_DEFAULTS and
// FN_MODEL_DEFAULTS;
// sideways to terrain.js for Terrain, land-cover.js for LandCover, itm.js for
// ITM, map-draw.js for MapDraw, map-backbone.js for MapBackbone (radioChanged
// repaints its card) and link-budget.js for LinkBudget, LB_DEFAULT_LOSS_DB and
// lbMarginClass — the fade-margin row in the profile readout bands against
// the budget card's own bands, so the two cannot disagree about one number.
//
// #134 flagged the PathProfile <-> LinkBudget pair as an ordering constraint to
// settle before either could move. Settled by asking what each IIFE *executes*
// rather than what it references: across the whole of app.js, all 448 top-level
// statements were declarations, four window.X exports and one sessionStorage
// read. Neither of these two calls the other at load, so the order of the two
// files is free — the same answer M2 got for Alert2 <-> Serial, for the same
// reason: init.js is still the only thing that runs.
//
// pathBeyond and pathBeyondOn fetch and lay out the ground past each end of a
// path, which this card and the Repeaters tab's link card both draw.
//
// Moved out of app.js byte-for-byte by M3 (#134) of #129. The physics was then
// rebuilt on the Longley–Rice model and the land-cover layer — see pathAnalyse.

// ── Path physics ─────────────────────────────────────────────────────────────
// The maths shared by the elevation profile, the link budget and the map's
// line-of-sight layer. Deliberately visible: every term below turns up as its
// own line in the budget table, because a single predicted number is exactly
// the thing this feature must not become.
//
// Two pictures of the same hop live here, and both are drawn from one call:
//
//   the GEOMETRY — a straight line of sight from antenna to antenna, the earth
//   bulging up under it by d1·d2/(2ka), the 60% first-Fresnel envelope, and
//   whatever stands on the ground (terrain plus the land cover's representative
//   height) intruding into that envelope. This is what the chart shows and what
//   "clear / partly clear / obstructed" is read off (PATH_VERDICT).
//
//   the LOSS — Longley–Rice (ITM) point-to-point over the same profile, which
//   is what Radio Mobile computes: free space, the reference attenuation for
//   the regime the path is in, the climate's median shift and the variability
//   allowances for the percentages asked. Plus, at each end, ITU-R P.2108's
//   terminal-clutter loss when the antenna stands *below* the cover around it
//   — the case a 4 m field station in 15 m of trees is in, and one the
//   profile alone cannot express because the antenna sits on the ground line.
//
// The land cover enters the profile the way P.1812 §3.2 says and the way Radio
// Mobile's Land cover layer does: the representative height is stood on the
// terrain at every interior sample, and NOT at the two ends — the ends are
// handled by the terminal-clutter term instead, so a canopy is not counted
// twice, once as a knife edge in the profile and once as a loss at the mast.

const PATH_DEFAULT_MHZ = 151.5;   // the network's own VHF band — RM_NET_DEFAULTS is 151–152
const PATH_DEFAULT_AGL = 4;       // m, the Field Station 1W antenna height in rm_systems
// The radius ITM itself uses (a_0 in the reference), so the chart's bulge and
// the model's horizons are the same earth.
const EARTH_R_M        = 6370e3;
// Standard-atmosphere effective earth radius — the fallback when no refractivity
// is known, and exactly what N_s = 301 gives (ITM.kFactor(301) = 1.333).
const PATH_K_FACTOR    = 4 / 3;

// First Fresnel zone radius at a point d1 from one end and d2 from the other.
//
//   r1 = sqrt(λ·d1·d2 / (d1 + d2))
//
// which in the field units is r1 = 17.32·sqrt(d1_km·d2_km / (f_GHz·D_km)). Note
// that this is *not* the 8.657 coefficient quoted in the ticket: 8.657 is the
// same formula already specialised to the path midpoint with the total distance
// as its argument (17.32/2 = 8.66). Using 8.657 against d1·d2/(f·D) would halve
// the zone everywhere, and a half-size Fresnel zone reports clearance that is
// not there — the one direction this must never err in.
function fresnelR1(d1_m, d2_m, fMhz) {
  const d = d1_m + d2_m;
  if (!(d > 0) || !(fMhz > 0) || d1_m < 0 || d2_m < 0) return 0;
  const lambda = 299.792458 / fMhz;                 // metres
  return Math.sqrt(lambda * d1_m * d2_m / d);
}

// How much the earth rises between the two ends. Added to the ground rather
// than bent into the line of sight, so the plot keeps a straight LOS and reads
// the way a Radio Mobile profile does. k defaults to 4/3; pathAnalyse passes
// the one the surface refractivity implies.
function earthBulge(d1_m, d2_m, k) {
  return (d1_m * d2_m) / (2 * (k > 0 ? k : PATH_K_FACTOR) * EARTH_R_M);
}

// Fresnel-Kirchhoff diffraction parameter. h is the obstruction height above
// the line of sight — positive when terrain is actually blocking.
function fresnelV(h_m, d1_m, d2_m, fMhz) {
  const r1 = fresnelR1(d1_m, d2_m, fMhz);
  return r1 > 0 ? Math.SQRT2 * h_m / r1 : 0;
}

// Single knife-edge diffraction loss, the ITU-R P.526 approximation. ~6 dB at
// grazing (v = 0), which is the number that makes a "just touching" path read
// as already costing something. Kept as the fallback the map's line-of-sight
// sweep and a profile with no usable model can still quote.
function knifeEdgeDb(v) {
  if (v <= -0.78) return 0;
  return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
}

function fsplDb(dKm, fMhz) {
  if (!(dKm > 0) || !(fMhz > 0)) return 0;
  return 32.44 + 20 * Math.log10(fMhz) + 20 * Math.log10(dKm);
}

function wattsToDbm(w) { return w > 0 ? 10 * Math.log10(w * 1000) : null; }

// The Radio Mobile system a station is configured with — where its transmit
// power, feeder loss, antenna gain and height, and receiver threshold all
// already live. Every station carries an rm_system_id, so a link budget between
// two stations needs nothing typed in at all.
function rmSystemOf(st) {
  if (!st || st.rm_system_id == null || !state.data) return null;
  return (state.data.rm_systems || []).find(r => r.id === st.rm_system_id) || null;
}

// Whether a station is one that stands on a mast: a repeater or a base.
function stationIsMast(st) {
  return !!(st && Array.isArray(st.roles) && (st.roles.includes('repeater') || st.roles.includes('base')));
}

// The antenna height a station is modelled at: its radio system's, raised to
// the propagation settings' mast height at a repeater or a base. Every station
// in the register is on the 4 m field-station system, repeaters included, and
// a repeater modelled with a 4 m whip on a summit sits among the terrain
// model's own summit pixels — 20 to 40 dB of diffraction that no mast on that
// hill suffers (FN_MODEL_DEFAULTS has the measurements). A system that says
// more than the mast height wins, so a register that records the real mast
// is never overruled. The mast height is 4 m by default since 5 November 2026
// (it was 10 m), so on the 4 m system it raises nothing unless the card's
// setting asks. { agl, sysAgl, mast, recorded } — mast true when it was
// raised.
//
// A station's own antenna height (0125), where somebody has recorded it, is
// the figure outright — an ALERT or ERTS antenna up a tower is where it is,
// whatever the system says and whatever the mast minimum would make of it —
// and `recorded` says so.
function stationAntenna(st, sys) {
  const own = sys && sys.antenna_height_m != null ? Number(sys.antenna_height_m) : PATH_DEFAULT_AGL;
  const rec = st && st.antenna_height_m != null && Number(st.antenna_height_m) > 0 ? Number(st.antenna_height_m) : null;
  if (rec != null) return { agl: rec, sysAgl: own, mast: false, recorded: true };
  const mastAgl = stationIsMast(st) ? pathPropOf().mastAgl : 0;
  return mastAgl > own ? { agl: mastAgl, sysAgl: own, mast: true, recorded: false } : { agl: own, sysAgl: own, mast: false, recorded: false };
}

// The effective-earth factor a path's refractivity implies. ITM reduces the
// sea-level N_0 to the surface refractivity N_s at the path's own mean height
// (the middle 80% of the profile, as the reference does) and derives the
// curvature from that; the chart bends its earth by the same k so the picture
// and the loss agree about where the horizon is.
function kFactorFor(terrain_m, N0) {
  const n = terrain_m.length;
  const p10 = Math.trunc(0.1 * (n - 1));
  let sum = 0, cnt = 0;
  for (let i = p10; i <= n - 1 - p10; i++) {
    const h = terrain_m[i];
    if (h != null) { sum += h; cnt++; }
  }
  const hSys = cnt ? sum / cnt : 0;
  const N_s = (N0 > 0 ? N0 : RM_NET_DEFAULTS.Refractivity) * Math.exp(-hSys / 9460);
  return { k: typeof ITM !== 'undefined' ? ITM.kFactor(N_s) : PATH_K_FACTOR, N_s, hSys };
}

// Loss at a terminal standing below the cover around it — ITU-R P.2108-1
// §3.1, the height-gain terminal correction for 30 MHz–3 GHz, which is what
// P.1812 now points at for a terminal in trees or among buildings:
//
//   A_h = J(ν) − 6.03 dB,   ν = K_nu·√(h_dif·θ_clut),   K_nu = 0.342·√f_GHz
//   h_dif = R − h,  θ_clut = atan(h_dif / w_s) in degrees,  w_s = 27 m
//
// with h the antenna height above ground, R the representative clutter height
// there, w_s the nominal street (or clearing) width, and J the P.526 knife-edge
// function — the formula IS a knife edge at the edge of the clutter, w_s away.
// ~13 dB for a 4 m antenna under 15 m trees at 150 MHz, ~18 dB at 450, and
// nothing once the antenna clears the cover. Applied only for cover that
// stands up (trees, built, wetland, crops): P.2108's open-ground variant is a
// height-gain term ITM already carries in its effective heights and two-ray
// model, and would be counted twice.
function terminalClutterDb(hAgl, R, fMhz, ws) {
  if (!(R > 0) || !(hAgl < R) || !(fMhz > 0)) return 0;
  const w = ws > 0 ? ws : 27;
  const hDif = R - hAgl;
  const theta = Math.atan(hDif / w) * 180 / Math.PI;
  const nu = 0.342 * Math.sqrt(fMhz / 1000) * Math.sqrt(hDif * theta);
  const a = knifeEdgeDb(nu) - 6.03;
  return a > 0 ? a : 0;
}

// The propagation inputs in play: the card's own, else the network's defaults —
// Radio Mobile's for the propagation, Flood-Net's for the model (core.js).
function pathPropOf(opt) {
  const p = (opt && opt.prop) || (typeof state !== 'undefined' && state.link && state.link.prop) || {};
  const D = RM_NET_DEFAULTS, F = FN_MODEL_DEFAULTS;
  const num = (v, d) => (v != null && v !== '' && isFinite(v) ? Number(v) : d);
  return {
    climate:   num(p.climate, D.Climate),
    N0:        num(p.N0, D.Refractivity),
    epsilon:   num(p.epsilon, D.Permittivity),
    sigma:     num(p.sigma, D.Conductivity),
    pol:       num(p.pol, D.Polarization),
    mdvar:     num(p.mdvar, D['Stat. mode']),
    time:      num(p.time, D['%Time']),
    location:  num(p.location, D['%Location']),
    situation: num(p.situation, D['%Situation']),
    model:     p.model === 'cover' || p.model === 'field' ? p.model : F.model,
    ground:    p.ground === 'lidar' || p.ground === '30m' ? p.ground : F.ground,
    allowance: Math.max(0, num(p.allowance, F.allowance)),
    mastAgl:   Math.max(0, num(p.mastAgl, F.mastAgl)),
  };
}

// ── The radio at each end ────────────────────────────────────────────────────
// Every fade margin the path tools quote — the link budget's, the elevation
// profile's and the radio-path card's at the head of them — is taken off one
// set of figures per site: its radio system's, with whatever has been typed
// over them in either card. It was three sets. The budget kept its overrides on
// its own two ends, the profile kept an antenna height per end of whatever line
// was drawn and a frequency of its own, and the radio-path card read the radio
// systems raw — so a TX power typed into the budget moved the budget's margin
// and nothing else on the page, and the same hop was quoted two ways a card
// apart.
//
// Kept by site rather than by a card's end: a figure typed for a station is
// that station's wherever it turns up — either end of either card, or a line
// turned round — and a point on the ground is keyed by its position, to the
// 1e-5° a line's points are read at, so the budget's hypothetical end and the
// line drawn to it are one site. Overrides only, in state.radio (core.js);
// blanking a box deletes the override and the site's own figure is back.
//
// The fade-margin map is not one of the cards that follows: its colours are
// the network as recorded, saved to the datastore against the settings they
// were computed on, and a what-if typed here is not a fact about the network.

function radioKey(st, lat, lon) {
  return st ? `s:${st.id}` : `p:${Number(lat).toFixed(5)},${Number(lon).toFixed(5)}`;
}

// The overrides for one site — the very object both cards write to, made the
// first time anything asks for it.
function radioOver(key) {
  const ends = state.radio.ends;
  return ends[key] || (ends[key] = {});
}

// What a site starts from before anything is typed: its radio system's
// figures, the antenna at the mast height at a repeater or base
// (stationAntenna) — or, at a point on the ground, the radio a finder placed
// there (radioPlace) if one did, else the 1 W field station most of this
// network is, down to its line loss and receiver threshold (LB_DEFAULT_LOSS_DB
// and LB_DEFAULT_RX_DBM, link-budget.js, read when this runs rather than when
// the file loads). `key` is the point's radioKey.
function radioDefaults(st, key) {
  if (!st) {
    const p = key ? radioPlaced(key) : null;
    if (p) return { tx_w: p.tx_w, loss_db: p.loss_db, gain_dbi: p.gain_dbi, agl_m: p.agl_m, rx_dbm: p.rx_dbm };
    return { tx_w: 1, loss_db: LB_DEFAULT_LOSS_DB, gain_dbi: 5.15, agl_m: PATH_DEFAULT_AGL, rx_dbm: LB_DEFAULT_RX_DBM };
  }
  const sys = rmSystemOf(st);
  return {
    tx_w:     sys && sys.tx_power_w != null ? sys.tx_power_w : null,
    loss_db:  sys && sys.line_loss_db != null ? sys.line_loss_db : null,
    gain_dbi: sys && sys.antenna_gain_dbi != null ? sys.antenna_gain_dbi : null,
    agl_m:    stationAntenna(st, sys).agl,
    rx_dbm:   sys && sys.rx_threshold_dbm != null ? sys.rx_threshold_dbm : null,
  };
}

// A mast a finder proposed on a point on the ground (🗼 Repeater sites, 🚚
// Relocate station), with the radio it priced the place with. A point on its
// own has no radio on file, and is priced as an assumed field station
// (profileMargin) — but a proposed site is not a point on its own: the finder
// that proposed it said what would stand there, and the card prices the path
// with that, says whose it is, and takes whatever is typed over it like any
// station's. For the session only, like every other what-if here.
//   radio: { sysId, sysName, txW, gain, loss, thr, agl } (a finder's radioOf)
//   opt:   { name, by, f } — what to call the place, which finder, its MHz
function radioPlace(lat, lon, radio, opt = {}) {
  if (!radio || lat == null || lon == null) return null;
  const key = radioKey(null, lat, lon);
  state.radio.placed = state.radio.placed || {};
  state.radio.placed[key] = {
    name: opt.name || 'Proposed site', by: opt.by || '', f: opt.f > 0 ? opt.f : null,
    sysId: radio.sysId != null ? radio.sysId : null, sysName: radio.sysName || null,
    tx_w: radio.txW, gain_dbi: radio.gain, loss_db: radio.loss, rx_dbm: radio.thr, agl_m: radio.agl,
  };
  return key;
}

function radioPlaced(key) {
  const p = state.radio.placed;
  return (p && key && p[key]) || null;
}

// One figure at a site: the override if there is one, else the default given.
function radioVal(key, def, k) {
  const o = state.radio.ends[key];
  return o && o[k] != null ? o[k] : def[k];
}

// Whether a figure at a site has been typed over.
function radioIsOver(key, k) {
  const o = state.radio.ends[key];
  return !!(o && o[k] != null);
}

// The frequency every card prices at: the one typed in either card's box,
// else the repeater on either end of the path, else the one a finder priced a
// proposed site at (`hint`, radioPlace), else the network's band.
function radioFreq(stA, stB, hint) {
  if (state.radio.freqMhz > 0) return state.radio.freqMhz;
  for (const st of [stA, stB]) {
    const r = st && st.repeater;
    if (r && r.rx_mhz > 0) return r.rx_mhz;
  }
  return hint > 0 ? hint : PATH_DEFAULT_MHZ;
}

// A figure in state.radio moved: every card that prices from it is drawn
// again — the profile (a clicked radio path's card, its rows included), the
// budget, and MapBackbone's check that the path is still the profile's.
function radioChanged() {
  PathProfile.rerender();
  LinkBudget.rerender();
  MapBackbone.profileChanged();
}

// A box's figure, taken once focus has finished leaving it. A box commits on
// `change`, which fires as focus is on its way out — mid-Tab, or mid-press of
// whatever was clicked next — and a commit repaints both cards, which replaces
// the very control focus is going to: Tab put the caret on the page rather
// than in the next box, and a press on a button in the other card never
// became a click. So the figure is taken a task later, once the focus has
// landed and the repaints can put it back (keepFocus, PathProfile.rerender),
// or — with a press still held — after its release, and a moment after that,
// so the click lands first. Not for ever: a release the page never hears (let
// go outside the window) is waited for for two seconds.
function radioCommit(fn, ...args) {
  setTimeout(() => {
    if (!document.querySelector(':active')) { fn(...args); return; }
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      document.removeEventListener('pointerup', go, true);
      document.removeEventListener('pointercancel', go, true);
      setTimeout(() => fn(...args), 0);
    };
    document.addEventListener('pointerup', go, true);
    document.addEventListener('pointercancel', go, true);
    setTimeout(go, 2000);
  }, 0);
}

// ── Shown on asking ──────────────────────────────────────────────────────────
// The path tools explain themselves at length — where each figure comes from,
// what the model leaves out, why the picture is the shape it is — and all of
// it was on the cards at once, so the figures somebody opened them for sat a
// scroll apart among paragraphs most people need once. The figures, the
// controls and the warnings stay out; the explaining is a click away, behind
// one of these, each with a summary that says what is in it. One opened stays
// open across the repaints every change makes (state.link.more) until it is
// shut again.
//
// The toggle only writes the state, so a <details open> that Chromium toggles
// as it is inserted (#160) writes `true` over `true` and nothing more.
function pathMoreHtml(id, summary, body) {
  // Open unless somebody has shut it (state.link.more, core.js).
  const open = !(state.link.more && state.link.more[id] === false);
  return `
    <details class="path-more" data-more="${escAttr(id)}" ${open ? 'open' : ''}
             ontoggle="state.link.more[this.dataset.more] = this.open">
      <summary>${summary}</summary>
      <div class="path-more-body">${body}</div>
    </details>`;
}

// ── The ground past each end ──────────────────────────────────────────────
// The two profile charts — the Stations map's card (PathProfile) and the
// Repeaters tab's link card — used to stop dead at the two antennas, so what
// an end stands on, the brow it is set back from or the slope falling away
// behind it, could not be seen. So a short stretch past each end is fetched
// too, on along the line's own bearing there: 5% of the path each side, never
// less than 250 m (or 15% of a path too short for that) and never more than
// 5 km, sampled about as finely as a profile of `samples` points samples the
// path. It is ground to look at and nothing else: no analysis, fade margin or
// signal sees it, and both charts draw it under a veil (PATH_BEYOND_MEANING).
//
// Asked for alongside the profile and waited for with it, so a chart is drawn
// once at its final scale instead of shifting sideways when this lands.
// Resolves — never rejects — to { a, b }, each side's samples ({ past, h, lat,
// lon }, `past` metres beyond its end, farthest first on A's side and last on
// B's, the end itself left out), or to null when neither side could be had:
// the chart then ends at the antennas, as it did.
function pathBeyond(pts, samples) {
  if (!pts || pts.length < 2 || typeof Terrain === 'undefined') return Promise.resolve(null);
  let D = 0;
  for (let i = 1; i < pts.length; i++) D += acmaHaversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) * 1000;
  const e = Math.min(5000, Math.max(0.05 * D, Math.min(250, 0.15 * D)));
  if (!(e > 1)) return Promise.resolve(null);
  const n = Math.max(6, Math.min(64, Math.round(e / (D / ((samples || 256) - 1))) + 1));
  // On from `end`, away from the vertex next to it.
  const past = (end, next) => destPoint(end[0], end[1], (bearingDeg(end[0], end[1], next[0], next[1]) + 180) % 360, e / 1000);
  const A = pts[0], B = pts[pts.length - 1];
  const side = (prof, far) => (prof && prof.ok ? prof.distance_m.map((d, i) => ({
    past: far ? prof.distance_m[prof.distance_m.length - 1] - d : d,
    h: prof.terrain_m[i], lat: prof.lat[i], lon: prof.lon[i],
  })) : []);
  return Promise.all([
    Terrain.profile([past(A, pts[1]), A], n),
    Terrain.profile([B, past(B, pts[pts.length - 2])], n),
  ]).then(([pa, pb]) => {
    const a = side(pa, true).slice(0, -1), b = side(pb, false).slice(1);
    return a.some(q => q.h != null) || b.some(q => q.h != null) ? { a, b } : null;
  }).catch(() => null);
}

// pathBeyond's samples laid out along a path D metres long on the k-earth
// the path was analysed on: `d1` from A (negative past A, over D past B), the
// earth's bulge there — d1·d2/(2ka), negative out here because past the ends
// the planet falls away under the line between them — and the ground with it.
// `padA`/`padB` are how far each side reaches, `all` both sides in order, and
// `sink` the lowest bulge (0 or less), which is how far a chart lowers its
// floor so its curvature arc can follow the earth down past the ends and still
// stand where it always has under the path. by null gives empty sides.
function pathBeyondOn(by, D, k) {
  const at = (q, end) => {
    const d1 = end === 'A' ? -q.past : D + q.past;
    const bulge = earthBulge(d1, D - d1, k);
    return { d1, bulge, ground: q.h, bulged: q.h == null ? null : q.h + bulge, lat: q.lat, lon: q.lon, past: q.past, beyond: end };
  };
  const a = by ? by.a.map(q => at(q, 'A')) : [];
  const b = by ? by.b.map(q => at(q, 'B')) : [];
  const all = [...a, ...b];
  return { a, b, all, padA: a.length ? a[0].past : 0, padB: b.length ? b[b.length - 1].past : 0,
           sink: all.reduce((m, p) => Math.min(m, p.bulge), 0) };
}

// ── The ground a path is priced over ─────────────────────────────────────────
// One place decides it, so the link budget card, the fade-margin map and the
// Network Review cannot price one link over two different grounds. Set by
// pathPropOf().ground:
//
//   '30m'    the ~30 m terrain tiles at `samples` points — what every figure in
//            the app was computed on before LiDAR, and still the default.
//   'lidar'  the same tiles at LidarProfile.STEP_M, with Geoscience Australia's
//            5 m LiDAR spliced in round both ends and at the obstacles, and a
//            repeater or base stood on the highest LiDAR ground within its
//            registered position's rounding (lidar-profile.js has where, and
//            why only there).
//
// Why not LiDAR by default, when it is the better ground: held against ~700
// stations' attenuator tests it did not make the figures better (docs/
// network-review.md has the numbers). Ground at 5 m is only as good as the
// antenna position laid on it, and the register's positions and heights are
// not that good yet — a repeater registered fifty metres off its summit, an
// end surveyed metres from where the LiDAR finds the ground. The coarser
// ground averages over that; the finer one prices it. So LiDAR is the setting
// for studying one site whose position is known, and for checking the
// register, until the register is fit for it.
//
// a / b: { lat, lon, elev, agl, mast } — `mast` lets a repeater or base be
// stood on its top. opt: { samples, freqMhz, prop }. Resolves — never rejects —
// to { ok: true, prof, lidar: report | null, ends: { a, b } } (the ends as
// priced: a stood mast has moved) or { ok: false, error }.
async function pathGround(a, b, opt) {
  const o = opt || {};
  const P_ = pathPropOf(o);
  const flat = (pts, n, more) => Terrain.profile(pts, n, more);
  // The land-cover model stands cover on every sample, and at 5 m that is a
  // land-cover request for thousands of points: it runs on the tiles.
  if (P_.ground !== 'lidar' || P_.model === 'cover' || typeof LidarProfile === 'undefined') {
    const prof = await flat([[a.lat, a.lon], [b.lat, b.lon]], o.samples || 256);
    return prof && prof.ok ? { ok: true, prof, lidar: null, ends: { a, b } } : { ok: false, error: (prof && prof.error) || 'No terrain.' };
  }
  const stand = async e => {
    if (!e.mast) return e;
    const top = await LidarProfile.highest(e.lat, e.lon, LidarProfile.roundingOf(e.lat, e.lon));
    return top && top.moved_m > 1 ? { ...e, lat: top.lat, lon: top.lon, elev: top.ground, stood_m: top.moved_m, rose_m: top.ground - (top.from_m ?? top.ground) } : e;
  };
  const [A, B] = await Promise.all([stand(a), stand(b)]);
  const D = acmaHaversineKm(A.lat, A.lon, B.lat, B.lon) * 1000;
  const n = Math.min(LidarProfile.MAX_SAMPLES, Math.max(2, Math.ceil(D / LidarProfile.STEP_M) + 1));
  const base = await flat([[A.lat, A.lon], [B.lat, B.lon]], n, { maxSamples: LidarProfile.MAX_SAMPLES });
  if (!base || !base.ok) return { ok: false, error: (base && base.error) || 'No terrain.' };
  const r = await LidarProfile.refine(base, { elevA: A.elev, elevB: B.elev, aglA: A.agl, aglB: B.agl, freqMhz: o.freqMhz });
  return { ok: true, prof: r.ok ? r.prof : base, lidar: r.ok ? r.report : null, ends: { a: A, b: B } };
}

// Turn a terrain profile into the geometry both features read off — line of
// sight from antenna to antenna, the 60% Fresnel envelope around it, and where
// the ground (or what stands on it) gets into that envelope — and into the
// Longley–Rice loss over the same profile.
//
// `elevA`/`elevB` override the sampled ground at the ends — a snapped station's
// own elevation_ahd beats a tile pixel, unless it is below one (see the ends,
// below), and mixing them is the datum compromise the UI declares rather than
// hides.
//
// `cover` is the LandCover class per sample (or null for none); `coverOff`
// says the operator turned it off, which is a different thing from not having
// it and is reported as one. `prop` is the ITM parameter set (pathPropOf),
// and its `model` decides what the cover is for: under 'cover' it stands on
// the profile and P.2108 prices the terminals in it; under 'field' — the
// default — the geometry still shows it (the chart, the verdict) but the loss
// is Longley–Rice over the bare terrain plus the field allowance, the
// combination the field measurements bore out (FN_MODEL_DEFAULTS, core.js).
function pathAnalyse(prof, opt) {
  const o = opt || {};
  const fMhz = o.freqMhz > 0 ? o.freqMhz : PATH_DEFAULT_MHZ;
  const D    = prof.distance_m[prof.distance_m.length - 1];
  const g    = prof.terrain_m.slice();
  const last = g.length - 1;

  // The ends: a station's surveyed height where we have one, the tile
  // otherwise — and never below the tile. The ground between the ends is the
  // terrain model's, which is a surface: on a summit it carries the summit's
  // own pixels, in a town or a forest whatever the radar saw of the roofs and
  // the canopy. A surveyed height a few metres under that surface puts the
  // antenna in a pit the model dug: one repeater, surveyed at 572 m among
  // 584–587 m tiles, lost 40 dB to its own first three samples. So the end
  // stands on the surface its neighbours were measured on, and the lift is
  // reported (liftA_m / liftB_m) so the readout can say it happened.
  const tileA = g[0], tileB = g[last];
  const endOn = (survey, tile) => (survey == null ? tile : tile == null ? survey : Math.max(survey, tile));
  const groundA = endOn(o.elevA, tileA);
  const groundB = endOn(o.elevB, tileB);
  const liftA = o.elevA != null && tileA != null && tileA > o.elevA ? tileA - o.elevA : 0;
  const liftB = o.elevB != null && tileB != null && tileB > o.elevB ? tileB - o.elevB : 0;
  // Where each end's height came from, which is its datum: a survey or the
  // 5 m LiDAR is AHD, the ~30 m tiles are on the EGM96 geoid (groundOfEnd).
  const srcOf = (survey, tile, i) => (survey != null && (tile == null || survey >= tile) ? 'survey'
    : prof.lidar && prof.lidar[i] ? 'lidar' : 'tile');
  const srcA = srcOf(o.elevA, tileA, 0), srcB = srcOf(o.elevB, tileB, last);
  if (groundA != null) g[0] = groundA;
  if (groundB != null) g[last] = groundB;
  if (groundA == null || groundB == null) {
    return { ok: false, error: 'No ground height at one or both ends of the path.' };
  }

  const aglA = o.aglA != null ? o.aglA : PATH_DEFAULT_AGL;
  const aglB = o.aglB != null ? o.aglB : PATH_DEFAULT_AGL;
  const txZ  = groundA + aglA, rxZ = groundB + aglB;
  const prop = pathPropOf(o);
  const { k, N_s, hSys } = kFactorFor(g, prop.N0);

  // What stands on the ground: the cover's representative height per sample,
  // stood on the terrain at every interior sample. The ends keep bare ground —
  // the antenna is on the ground line, and its own cover is the terminal term.
  const cls = Array.isArray(o.cover) && o.cover.length === g.length ? o.cover : null;
  const canopy = cls && Array.isArray(o.canopy) && o.canopy.length === g.length ? o.canopy : null;
  const coverH = cls ? LandCover.heights(cls, canopy) : null;
  const coverUsed = !!coverH;
  const surface = g.map((h, i) => {
    if (h == null) return null;
    if (!coverH || i === 0 || i === last) return h;
    const c = coverH[i];
    return c == null ? h : h + c;
  });
  const coverAtA = cls ? cls[0] : null, coverAtB = cls ? cls[last] : null;
  // The cover at each end, as heights(): the measured canopy where there is
  // one, the class figure otherwise.
  const endH = cls ? LandCover.heights([cls[0], cls[last]], canopy ? [canopy[0], canopy[last]] : null) : [null, null];
  const R_A = endH[0], R_B = endH[1];

  const field = prop.model !== 'cover';
  const pts = [];
  let worst = null, maxIntrusion = 0, maxV = -Infinity, coverMissing = 0;
  // The same geometry over the bare ground, which is what the field model
  // prices: its worst clearance (in first-Fresnel radii) and its knife edge.
  let worstBare = null, maxVBare = -Infinity;
  for (let i = 0; i < g.length; i++) {
    const d1 = prof.distance_m[i], d2 = D - d1;
    const los = txZ + (rxZ - txZ) * (D > 0 ? d1 / D : 0);
    const r1  = fresnelR1(d1, d2, fMhz);
    const bulge = earthBulge(d1, d2, k);
    const ground = g[i];
    const cover = coverH && i !== 0 && i !== last ? coverH[i] : null;
    if (coverH && i !== 0 && i !== last && cls[i] == null) coverMissing++;
    const p = { d1, los, r1, bulge, ground,
                cls: cls ? cls[i] : null,
                cover,                                        // m of cover stood here, or null
                surface: surface[i],
                bulged: ground == null ? null : ground + bulge,
                surfBulged: surface[i] == null ? null : surface[i] + bulge,
                clearance: null, ratio: null };
    if (p.surfBulged != null) {
      p.clearance = los - p.surfBulged;                // metres of air under the line
      if (r1 > 0) {
        p.ratio = p.clearance / r1;                    // in first-Fresnel radii
        if (worst == null || p.ratio < worst.ratio) worst = { ...p, i };
        const intrusion = 0.6 * r1 - p.clearance;      // into the 60% zone
        if (intrusion > maxIntrusion) maxIntrusion = intrusion;
        const v = fresnelV(-p.clearance, d1, d2, fMhz);
        if (v > maxV) maxV = v;
      }
    }
    if (p.bulged != null && r1 > 0) {
      const cb = los - p.bulged;
      if (worstBare == null || cb / r1 < worstBare) worstBare = cb / r1;
      const vb = fresnelV(-cb, d1, d2, fMhz);
      if (vb > maxVBare) maxVBare = vb;
    }
    pts.push(p);
  }
  if (!worst) return { ok: false, error: 'No usable terrain samples along this path.' };

  // The dominant edge, treated as a single knife edge — the proxy the map's
  // sweep still quotes, and the figure shown when the model cannot run.
  const diffractionDb = isFinite(maxV) ? knifeEdgeDb(maxV) : 0;
  const verdict = worst.ratio >= 0.6 ? 'clear' : worst.ratio >= 0 ? 'marginal' : 'obstructed';
  const verdictOf = ratio => (ratio == null ? null : ratio >= 0.6 ? 'clear' : ratio >= 0 ? 'marginal' : 'obstructed');
  const verdictBare = verdictOf(worstBare) || verdict;
  const diffractionBareDb = isFinite(maxVBare) ? knifeEdgeDb(maxVBare) : 0;

  // Every run of samples standing above the line, worst first — Radio Mobile's
  // "Obstructions" list, with what each one is made of.
  const obstructions = [];
  let run = null;
  for (const p of pts) {
    const above = p.clearance != null && p.clearance < 0;
    if (above) {
      if (!run) run = { from: p.d1, to: p.d1, peak: p, byCover: false };
      run.to = p.d1;
      if (p.clearance < run.peak.clearance) run.peak = p;
      // Cover-made: the bare ground would have cleared the line here.
      if (p.cover != null && p.bulged != null && p.los - p.bulged >= 0) run.byCover = true;
    } else if (run) { obstructions.push(run); run = null; }
  }
  if (run) obstructions.push(run);
  obstructions.sort((a, b) => a.peak.clearance - b.peak.clearance);

  // Apparent elevation of each antenna from the other, over the k-earth.
  const elevA = Math.atan((rxZ - txZ) / D - D / (2 * k * EARTH_R_M)) * 180 / Math.PI;
  const elevB = Math.atan((txZ - rxZ) / D - D / (2 * k * EARTH_R_M)) * 180 / Math.PI;

  // ── the loss ──
  // The PFL the model wants is evenly spaced heights end to end. A tile gap in
  // the middle is bridged for the model only — the chart still shows the gap —
  // and the result says it stood on interpolated ground. The field model runs
  // over the bare terrain and the cover model over the cover standing on it.
  const lossGround = field ? g : surface;
  let itm = null, itmError = null, bridged = 0;
  if (typeof ITM !== 'undefined' && D > 0) {
    const pfl = [last, D / last];
    for (let i = 0; i <= last; i++) {
      let h = lossGround[i];
      if (h == null) {
        let a = i - 1, b = i + 1;
        while (a > 0 && lossGround[a] == null) a--;
        while (b < last && lossGround[b] == null) b++;
        h = lossGround[a] + (lossGround[b] - lossGround[a]) * (i - a) / (b - a);
        bridged++;
      }
      pfl.push(h);
    }
    const r = ITM.pointToPoint({
      pfl, hTx: aglA, hRx: aglB, fMhz,
      climate: prop.climate, N0: prop.N0, pol: prop.pol,
      epsilon: prop.epsilon, sigma: prop.sigma, mdvar: prop.mdvar,
      time: prop.time, location: prop.location, situation: prop.situation,
    });
    if (r.ok) itm = r; else itmError = r.error;
  }
  // P.2108's terminal clutter is the cover model's; the field model carries a
  // mast's surroundings in its allowance, measured rather than modelled.
  const clutterA = !field && coverUsed && LandCover.standsUp(coverAtA) ? terminalClutterDb(aglA, R_A, fMhz) : 0;
  const clutterB = !field && coverUsed && LandCover.standsUp(coverAtB) ? terminalClutterDb(aglB, R_B, fMhz) : 0;

  // The obstruction floor. ITM chooses its regime by the smooth-earth horizon
  // distance, not by what actually stands in the way: two 4 m masts have a
  // 16 km smooth-earth horizon between them, so a 10 km path with a ridge
  // across it is still "line of sight" to the model, and the ridge only
  // reaches the loss through the horizons' pull on the interpolation — the
  // "smearing" ITM is criticised for, and Radio Mobile inherits as is. When the
  // geometry says the line is cut and the model's excess over free space is
  // less than one knife edge over the worst obstruction would cost, the loss
  // is held to that knife edge. It is a floor, not a replacement: on most
  // obstructed paths the model is already well above it and the row is nought.
  // The field model holds it to the bare ground's knife edge — the ground it
  // was run over.
  const knife = field ? (verdictBare === 'obstructed' ? diffractionBareDb : 0)
                      : (verdict === 'obstructed' ? diffractionDb : 0);
  const floor = itm && knife > itm.A_ref_db ? knife - itm.A_ref_db : 0;
  // The field allowance: what the bare-terrain figure is short of the margins
  // measured on site, on average (FN_MODEL_DEFAULTS, core.js).
  const allowance = field ? prop.allowance : 0;
  const pathLoss = itm ? itm.A_db + clutterA + clutterB + floor + allowance : null;

  return {
    ok: true, pts, worst, verdict, fMhz,
    D, txZ, rxZ, groundA, groundB, aglA, aglB,
    k, N_s, hSys, prop,
    model: field ? 'field' : 'cover', allowance_db: allowance,
    verdictBare, diffractionBare_db: diffractionBareDb,
    liftA_m: liftA, liftB_m: liftB, srcA, srcB,
    intrusion_m: Math.max(0, maxIntrusion),
    diffraction_db: diffractionDb,
    v: isFinite(maxV) ? maxV : null,
    obstructions,
    elevA_deg: elevA, elevB_deg: elevB,
    coverUsed, coverOff: !!o.coverOff, coverMissing, canopyUsed: !!canopy,
    coverA: coverAtA, coverB: coverAtB, R_A, R_B,
    clutterA_db: clutterA, clutterB_db: clutterB,
    floor_db: floor,
    itm, itmError, bridged,
    pathLoss_db: pathLoss,
    fspl_db: fsplDb(D / 1000, fMhz),
    partial: !!prof.partial,
  };
}

// The line of sight, in three words, each with what it means on hover.
//
// The ids (clear / marginal / obstructed) are data: the agent API's `verdict`,
// saved margins, the 3D view and the site finder's scoring read them, so they
// stay. The words are what a person reads, and the middle one was "Marginal"
// until it was found reading as a verdict on the link. It is not one: it is
// the geometry, and at VHF nearly every long path has ground inside its 60%
// Fresnel zone (113 m out from the line half way along 72 km at 151.5 MHz).
// The card said "Marginal" in amber over a +23 dB fade margin, and the fade
// margin's own 3–10 dB band is called Marginal too. So the middle word says
// what the geometry is, and the profile card leads with the fade margin, which
// is what says whether the link works (readoutHtml).
//
// "Obstructed" said "this path is blocked", which is not true at VHF: the
// signal bends over a ridge, at a cost the path loss counts, and many such
// links work. It says that now.
const PATH_VERDICT = {
  clear:      { label: 'Clear',        cls: 'ok',
                note: 'Nothing on the ground reaches the 60% Fresnel zone the whole way.',
                meaning: 'Nothing on the ground, and none of the trees or buildings on it, comes inside 60% of the first Fresnel zone — the '
                  + 'room round the straight line between the two antennas that the signal needs. The path loses little more than it would '
                  + 'in open space.' },
  marginal:   { label: 'Partly clear', cls: 'warn',
                note: 'Ground or cover reaches into the 60% Fresnel zone but stays under the line of sight.',
                meaning: 'Ground, trees or buildings come inside 60% of the first Fresnel zone somewhere along the path, but stay under the '
                  + 'straight line between the two antennas. That costs some signal, which the path loss counts. Most long VHF paths are '
                  + 'like this: half way along 70 km at 150 MHz the zone reaches over 100 m out from the line.' },
  obstructed: { label: 'Obstructed',   cls: 'bad',
                note: 'Ground or cover rises above the line of sight, so the signal reaches the far end only by bending over it.',
                meaning: 'Ground, trees or buildings stand above the straight line between the two antennas. The signal reaches the far end '
                  + 'only by bending over them, which costs more than going past them — the path loss counts it. At VHF many of these '
                  + 'links still work; the fade margin says whether this one does.' },
};

// A verdict id as the word a person reads ("partly clear"), lower case for
// the middle of a sentence. Unknown ids come back as they are.
function pathVerdictWord(id, lower = true) {
  const v = PATH_VERDICT[id];
  if (!v) return id || '';
  return lower ? v.label.toLowerCase() : v.label;
}

// What a table's LOS column means, where one lists paths (the site finder,
// the relocation finder).
const PATH_LOS_MEANING = 'The line of sight between the two antennas, read off the ground profile: clear (nothing inside 60% of the '
  + 'first Fresnel zone), partly clear (ground or cover inside it but under the straight line) or obstructed (above the line). '
  + 'It describes the geometry; the margin beside it says whether the link works.';

// What the faded ground either side of a profile chart is (pathBeyond). On
// both charts' keys and in both cards' lists of words.
const PATH_BEYOND_MEANING = 'The ground for a short way past each antenna, on along the same line — 5% of the path each '
  + 'side, at least 250 m and at most 5 km — so you can see what each end stands on: a brow, a slope, a valley behind it. '
  + 'Drawn faded because it is only for looking at: no figure on the card is worked out from it.';

// What "fade margin" means, with the bands it is read against — the link
// budget card's LB_MARGIN, so the words and the colours cannot disagree.
function pathMarginMeaning() {
  const good = typeof LB_MARGIN !== 'undefined' ? LB_MARGIN[0].min : 10;
  const floor = typeof LB_MARGIN !== 'undefined' ? LB_MARGIN[1].min : 3;
  return 'How far the signal arriving is above the weakest the receiver at the far end can decode (its RX threshold), in '
    + `decibels, by the model, after everything the path costs. ${good} dB or more is good; ${floor} to ${good} is marginal — `
    + `growth, rain or a season could eat it; under ${floor} is poor.`;
}

// ── The profile as a small picture ──────────────────────────────────────────
// The site finder and the relocation finder list a dozen paths for one place,
// and a table of margins says which ones fail without saying why. A picture of
// each says why at a glance — the ridge in the way, the mast too short, the
// trees at one end — so each path gets the card's chart in miniature: the
// ground with the earth's bulge in it, what stands on it, the line of sight,
// the 60% Fresnel zone dashed either side of it, and the surface inside that
// zone in red. No axes and no cursor: a click opens the card's own chart full
// screen, which has both.
//
// pathThumbOf() keeps only what the picture needs from a pathAnalyse() answer,
// thinned to THUMB_N samples (the highest per stretch, so a crest is never
// thinned away), so a finder can keep one per path it has priced without
// keeping every analysis whole. pathThumbSvg() draws it; `flip` turns it end
// for end, so the transmitting end is on the left as it will be on the card.
const PATH_THUMB_N = 160;

function pathThumbOf(an) {
  if (!an || !an.ok || !Array.isArray(an.pts) || an.pts.length < 2) return null;
  const all = an.pts, last = all.length - 1;
  let idx;
  if (all.length <= PATH_THUMB_N) idx = all.map((_, i) => i);
  else {
    const top = new Map();
    all.forEach((p, i) => {
      if (i === 0 || i === last) return;
      const k = Math.min(PATH_THUMB_N - 1, Math.floor(p.d1 / (an.D || 1) * PATH_THUMB_N));
      const h = p.surfBulged != null ? p.surfBulged : p.bulged;
      const j = top.get(k);
      const hj = j == null ? null : (all[j].surfBulged != null ? all[j].surfBulged : all[j].bulged);
      if (j == null || (h != null && (hj == null || h > hj))) top.set(k, i);
    });
    idx = [0, ...[...top.values()].sort((a, b) => a - b), last];
  }
  const r = v => (v == null ? null : Math.round(v * 10) / 10);
  return {
    D: an.D, txZ: an.txZ, rxZ: an.rxZ, groundA: an.groundA, groundB: an.groundB, verdict: an.verdict,
    pts: idx.map(i => {
      const p = all[i];
      return { d: r(p.d1), g: r(p.bulged), s: r(p.surfBulged), los: r(p.los), r1: r(p.r1),
               cls: p.cover != null && p.cover > 0 ? p.cls : null, c: r(p.clearance) };
    }),
  };
}

// What the small pictures show, said in words under them — a finger and a
// keyboard read it there, a pointer gets the Fresnel zone's meaning on hover.
const PATH_FRESNEL_MEANING = 'The room round the straight line between the two antennas that the signal needs to arrive '
  + 'at full strength. Ground or trees inside 60% of it cost signal; above the straight line itself, the signal has to bend '
  + 'over them, which costs more.';

function pathThumbKeyHtml() {
  return `<p class="path-thumb-key small">
    <span><i class="path-thumb-k-los"></i> Line of sight</span>
    <span><i class="path-thumb-k-fres"></i> 60% of the ${termHtml('Fresnel zone', PATH_FRESNEL_MEANING)}</span>
    <span><i class="path-thumb-k-obs"></i> Ground or trees inside it</span>
    <span><i class="path-thumb-k-mast"></i> Masts</span>
  </p>`;
}

// opt: { flip, label, flat } — `label` is the picture's whole reading, for a
// screen reader, since the picture itself is nothing a screen reader can read.
// `flat` is the ground and what stands on it and nothing else: a line with
// corners is not one radio path, so it gets no line of sight, no Fresnel zone
// and no masts (Draw & measure's list, as the card's own chart draws it).
function pathThumbSvg(th, opt = {}) {
  if (!th || !th.pts || th.pts.length < 2) return '';
  const W = 240, H = 92, P = 3;
  const iw = W - 2 * P, ih = H - 2 * P, D = th.D || 1;
  let lo = Infinity, hi = -Infinity;
  for (const p of th.pts) {
    if (p.g != null) { lo = Math.min(lo, p.g); hi = Math.max(hi, p.g); }
    if (p.s != null) hi = Math.max(hi, p.s);
    if (!opt.flat && p.los != null && p.r1 != null) { hi = Math.max(hi, p.los + 0.6 * p.r1); lo = Math.min(lo, p.los - 0.6 * p.r1); }
  }
  if (!isFinite(lo) || !isFinite(hi)) return '';
  const pad = Math.max(10, (hi - lo) * 0.08);
  lo -= pad; hi += pad;
  const x = d => (P + (opt.flip ? (D - d) : d) / D * iw).toFixed(1);
  const y = m => (P + (1 - (m - lo) / (hi - lo)) * ih).toFixed(1);
  const floor = (P + ih).toFixed(1);
  const pts = th.pts;
  const line = (f, attrs) => `<polyline points="${pts.filter(p => f(p) != null).map(p => `${x(p.d)},${y(f(p))}`).join(' ')}" fill="none" ${attrs}/>`;
  // Ground in runs, gaps left as gaps (the card's rule: a bridged gap is invented ground).
  const runs = [];
  let run = [];
  for (const p of pts) {
    if (p.g == null) { if (run.length > 1) runs.push(run); run = []; } else run.push(p);
  }
  if (run.length > 1) runs.push(run);
  const ground = runs.map(rn => `<path d="M${x(rn[0].d)},${floor} L${rn.map(p => `${x(p.d)},${y(p.g)}`).join(' L')} L${x(rn[rn.length - 1].d)},${floor} Z"
      fill="var(--terrain-fill)" stroke="var(--terrain-line)" stroke-width="1"/>`).join('');
  // What stands on the ground, one band per run of the same land-cover class.
  const bands = [];
  let seg = null;
  const flush = () => {
    if (seg && seg.length > 1 && typeof LandCover !== 'undefined') {
      const top = seg.map(p => `${x(p.d)},${y(p.s)}`).join(' L');
      const bot = seg.slice().reverse().map(p => `${x(p.d)},${y(p.g)}`).join(' L');
      bands.push(`<path d="M${top} L${bot} Z" fill="${LandCover.colourVar(seg[0].cls)}" opacity=".85" stroke="none"/>`);
    }
    seg = null;
  };
  for (const p of pts) {
    const ok = p.cls != null && p.g != null && p.s != null;
    if (!ok || (seg && seg[0].cls !== p.cls)) flush();
    if (ok) (seg = seg || []).push(p);
  }
  flush();
  // The surface inside the 60% zone, in red over the top of it.
  const bad = [];
  let b = [];
  for (const p of pts) {
    if (p.s != null && p.c != null && p.r1 != null && p.c < 0.6 * p.r1) b.push(p);
    else { if (b.length) bad.push(b); b = []; }
  }
  if (b.length) bad.push(b);
  const red = bad.map(rn => (rn.length === 1
    ? `<circle cx="${x(rn[0].d)}" cy="${y(rn[0].s)}" r="1.6" fill="var(--bad)"/>`
    : `<polyline points="${rn.map(p => `${x(p.d)},${y(p.s)}`).join(' ')}" fill="none" stroke="var(--bad)" stroke-width="2.2"/>`)).join('');
  const zone = `${line(p => (p.los == null || p.r1 == null ? null : p.los + 0.6 * p.r1), 'stroke="var(--accent)" stroke-width="1" stroke-dasharray="3 2" opacity=".75"')}
    ${line(p => (p.los == null || p.r1 == null ? null : p.los - 0.6 * p.r1), 'stroke="var(--accent)" stroke-width="1" stroke-dasharray="3 2" opacity=".75"')}`;
  const los = `<line x1="${x(0)}" y1="${y(th.txZ)}" x2="${x(D)}" y2="${y(th.rxZ)}" stroke="var(--accent)" stroke-width="1.6"/>`;
  const masts = `<line x1="${x(0)}" y1="${y(th.groundA)}" x2="${x(0)}" y2="${y(th.txZ)}" stroke="var(--map-repeater)" stroke-width="2.2"/>
    <line x1="${x(D)}" y1="${y(th.groundB)}" x2="${x(D)}" y2="${y(th.rxZ)}" stroke="var(--map-repeater)" stroke-width="2.2"/>`;
  return `<svg class="path-thumb" viewBox="0 0 ${W} ${H}" role="img"${opt.label ? ` aria-label="${escAttr(opt.label)}"` : ' aria-hidden="true"'}>
    <rect x="${P}" y="${P}" width="${iw}" height="${ih}" fill="var(--profile-sky)" stroke="var(--border)" stroke-width="1"/>
    ${ground}${bands.join('')}${opt.flat ? '' : `${zone}${los}${red}${masts}`}
  </svg>`;
}

// ── Elevation profile (Stations map) ─────────────────────────────────────────
// Draw a line on the map and see the ground under it, and what is growing on
// it. The quickest read there is on whether a path is plausible, and the
// budget under it says what it costs.
//
// The chart is inline SVG built the same way rfStripPlotHtml and rfcChartHtml
// build theirs — no charting library, and nothing fetched to draw it.
//
// The profile is recomputed when the line is finished, selected or typed over,
// never while it is being dragged out: MapDraw.rerenderPanel is the one hook,
// and a geometry signature stops a repeat of the same path re-fetching.
//
// ── The cursor, on both pictures at once ────────────────────────────────────
// A profile and a map are two views of one line, and until the pointer is on
// both of them they stay two pictures. The chart says there is a 640 m ridge
// nine kilometres along; the map says nothing about where nine kilometres along
// actually is. Reading one against the other means measuring along the x-axis
// by eye and then guessing the same fraction on the map — which is the work
// Google Earth's profile does for you, and the reason its dot is the feature
// people ask for by name.
//
// So: a dot that runs along the ground line with the pointer, tagged with the
// land height under it, and the same point marked on the map — and it works
// from either side. Move over the chart and the map dot follows; move along the
// line on the map and the chart's dot follows. One entry point, hoverAt(), with
// a distance along the path in metres; both sides call it and neither knows
// what the other is doing.
//
// The two halves live where the thing they touch lives. This file owns the
// reading — the samples, the scales, the height under the cursor — and the SVG
// it is drawn on. map-draw.js owns the map, so the marker on the ground is
// MapDraw's (showProfilePoint), which is what makes it go away with the map on
// a tab switch rather than outliving it.
//
// Pointer only, and that is the honest boundary rather than an oversight: the
// chart is a `role="img"` with its whole reading in the aria-label — the
// verdict, the worst clearance and where along the path it falls — so the
// figure the cursor exists to find is already spoken without it. This is the
// same line map-roads.js and map-survey.js draw around their hover labels.

const PathProfile = (function () {
  const SAMPLES = 256;
  // Past this many samples the chart draws the highest per half-pixel (see
  // chartSvg) — a LiDAR ground is a sample every 5 m.
  const THIN_AT = 1600;
  // The second opinion (#199): how many of those 256 points get asked of Elvis.
  // One request per point, ~2.5 s each, so 64 at six in flight is about twenty
  // seconds — the most that can be asked of somebody waiting for an answer
  // about one path. Six, not eight: eight is where the service starts shedding
  // load by answering "No Data" (elvis.js's header has the measurements), and
  // the card is not the place to find the edge of that.
  const ELVIS_SAMPLES = 64;
  const ELVIS_CONC    = 6;
  let cur = { sig: null, status: 'idle', prof: null, error: '',
              cover: null, coverStatus: 'idle', coverError: '' };

  // What the cursor reads: the scales the chart on screen was drawn to, and one
  // entry per terrain sample carrying where it is on the chart, where it is on
  // the ground, and how high the ground is there. Rebuilt by every chartSvg(),
  // null whenever there is no chart — which is also what stops a stale pointer
  // from painting onto the chart that replaced it.
  let hoverGeom = null;
  let refocusFlip = null;    // the id of the ⇄ that was pressed — see rerender()
  let committed = null;      // the box whose own change is being drawn — see rerender()
  // What the chart on the card was last drawn from — the analysis, the ground
  // and the two ends — or null when bodyHtml drew no chart. The full-screen
  // view and 📋 Copy for a report draw from it.
  let shown = null;
  let full = null;           // { t, onResize } while the chart is full screen
  let cardW = 0;             // the card chart's column width, last measured — see fitCard()
  let cardWatch = null;      // { el, ro, t } watching that column — see fitCard()

  const P = () => state.path;

  // The line being profiled: the selected one, or failing that the last one
  // drawn — drawing a line selects it, so in practice this is "the line you
  // just made" without the panel going blank the moment you click elsewhere.
  function target() {
    const lines = state.draw.shapes.filter(s => s.kind === 'line');
    if (!lines.length) return null;
    const sel = lines.find(s => s.id === state.draw.selectedId);
    return sel || lines[lines.length - 1];
  }

  function sigOf(sh) {
    return sh ? sh.id + ':' + sh.pts.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)).join(';') + (lidarFor(sh) ? ':lidar' : '') : null;
  }

  // LiDAR ground for this line: the setting asks for it, the field model is
  // pricing, and the line is one hop (pathGround is a two-ended thing).
  function lidarFor(sh) {
    const P_ = pathPropOf();
    return !!sh && sh.pts.length === 2 && P_.ground === 'lidar' && P_.model !== 'cover' && typeof LidarProfile !== 'undefined';
  }

  function stationOf(sh, end) {
    const t = sh.snappedTo;
    if (!t || !t.length || !state.data) return null;
    const id = end === 0 ? t[0] : t[t.length - 1];
    return id ? state.data.stations.find(s => s.id === id) || null : null;
  }

  // What each end of the line is: a station (with its surveyed height and its
  // radio system) or just a point on the ground — and the site its radio
  // figures are kept under (radioKey), which is what the budget card reads
  // and writes for the same place.
  function endpoint(sh, end) {
    const i = end === 0 ? 0 : sh.pts.length - 1;
    const st = stationOf(sh, end);
    const key = radioKey(st, sh.pts[i][0], sh.pts[i][1]);
    // A point a finder proposed a mast at carries the radio it was priced
    // with (radioPlace), and is priced with it; any other point has none.
    const placed = st ? null : radioPlaced(key);
    const sys = st ? rmSystemOf(st)
      : placed && placed.sysId != null ? ((state.data && state.data.rm_systems) || []).find(r => r.id === placed.sysId) || null
      : null;
    const def = radioDefaults(st, key);
    const where = `${sh.pts[i][0].toFixed(4)}, ${sh.pts[i][1].toFixed(4)}`;
    return {
      station: st, sys, key, def, placed,
      name: st ? st.name : placed ? `${placed.name} · ${where}` : where,
      isStation: !!st,
      // Every end has a radio to price the path with. A point on the ground
      // with nothing placed on it is priced as the field station most of the
      // network is (radioDefaults: 1 W, a 5.15 dBi antenna 4 m up) — `assumed`,
      // and said to be wherever its margin is quoted, because nobody chose it.
      // A line is drawn between two places to ask whether a path would work,
      // and "not computed" was no answer to that.
      hasRadio: true,
      assumed: !st && !placed,
      elev: st && st.elevation_ahd != null ? st.elevation_ahd : null,
      // A repeater's or base's mast, where its system says less (stationAntenna),
      // or whatever has been typed for this site in either card.
      agl: radioVal(key, def, 'agl_m'),
    };
  }

  // The frequency to run the Fresnel maths at: the one typed in either card,
  // else whatever repeater is on either end of this path, else the band the
  // network lives in.
  function freqFor(a, b) {
    return radioFreq(a.station, b.station, (a.placed && a.placed.f) || (b.placed && b.placed.f));
  }

  // Everything that quotes this profile follows it: the budget's terrain and
  // cover terms, and MapBackbone, which lets go of a clicked path the profile
  // has left — called after a rerender, so what they read is the new one.
  function announce() {
    LinkBudget.profileChanged();
    MapBackbone.profileChanged();
  }

  // The cover for the profile in hand — asked for after the terrain lands, on
  // the terrain's own sample points, so cover and ground line up by index.
  function fetchCover(mine) {
    const prof = cur.prof;
    if (!prof || !P().cover) { cur.coverStatus = 'off'; cur.cover = null; return; }
    // At 5 m the cover would be thousands of samples, for a model that does
    // not price it: the LiDAR ground is drawn bare, and says so.
    if (cur.lidar) { cur.coverStatus = 'lidar'; cur.cover = null; return; }
    cur.coverStatus = 'loading';
    LandCover.sample(prof.lat, prof.lon).then(res => {
      if (cur.sig !== mine) return;
      cur.coverStatus = res.ok ? 'ready' : 'failed';
      cur.cover = res.ok ? res : null;
      cur.coverError = res.ok ? '' : res.error;
      rerender();
      announce();
    });
  }

  // The ground under a line. pathGround decides LiDAR ground for the card as
  // it does for the map and the Network Review; the tiles are asked for
  // directly otherwise, because a drawn line may have more than two points.
  function groundFor(sh) {
    return lidarFor(sh)
      ? pathGround(...[0, 1].map(end => {
          const e = endpoint(sh, end), i = end === 0 ? 0 : sh.pts.length - 1;
          return { lat: sh.pts[i][0], lon: sh.pts[i][1], elev: e.elev, agl: e.agl, mast: !!(e.station && stationIsMast(e.station)) };
        }), { samples: SAMPLES, freqMhz: freqFor(endpoint(sh, 0), endpoint(sh, 1)) })
      : Terrain.profile(sh.pts, SAMPLES).then(res => (res.ok ? { ok: true, prof: res, lidar: null, ends: null } : res));
  }

  // ── a line's figures, without the card ────────────────────────────────────
  // ✏️ Draw & measure lists every line drawn with its ground in miniature and
  // the figures the card would lead with — the fade margin, the line of sight
  // and the worst clearance — so a line no longer has to be the card's one
  // line to be read. figure() works one line out exactly as the card does: the
  // same ground (groundFor), the same cover on the same samples, the same ends
  // and radios (endpoint), the same analysis and the same margin
  // (profileMargin) — so a row and the card cannot quote one line two ways.
  // Nothing of the card's own state is touched.
  //
  // figureKey() is everything the answer depends on, as a string: the line,
  // what its ends are snapped to, and the settings both cards write. The list
  // asks again when it changes and not before.
  function figureKey(sh) {
    if (!sh || sh.kind !== 'line' || !sh.pts || sh.pts.length < 2) return null;
    const R = state.radio || {};
    const typed = Object.entries(R.ends || {}).filter(([, v]) => v && Object.keys(v).length);
    const t = sh.snappedTo || [];
    return JSON.stringify([
      sh.pts.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)),
      t.length ? [t[0] || null, t[t.length - 1] || null] : null,
      !!P().cover, (state.link && state.link.prop) || null,
      typed, R.placed || null, R.freqMhz || null,
    ]);
  }

  async function figure(sh) {
    const a = endpoint(sh, 0), b = endpoint(sh, 1);
    const multi = sh.pts.length > 2;
    const opts = { elevA: a.elev, elevB: b.elev, aglA: multi ? 0 : a.agl, aglB: multi ? 0 : b.agl };
    if (!multi) opts.freqMhz = freqFor(a, b);
    const coverOn = !!P().cover;
    const res = await groundFor(sh);
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || '' };
    let c = null;
    if (coverOn && !res.lidar) {
      try { const r = await LandCover.sample(res.prof.lat, res.prof.lon); c = r && r.ok ? r : null; } catch (_) { c = null; }
    }
    const an = pathAnalyse(res.prof, { ...opts,
      cover: c ? c.cls : null, canopy: c && c.canopyOk ? c.canopy : null, coverOff: !coverOn });
    if (!an.ok) return { ok: false, error: an.error || '' };
    const w = an.worst;
    return {
      ok: true, flat: multi, thumb: pathThumbOf(an), km: an.D / 1000, a: a.name, b: b.name,
      verdict: multi ? null : an.verdict,
      margin: multi ? null : profileMargin(an, a, b),
      assumedNote: multi ? '' : assumedNote(profileMargin(an, a, b)),
      // The worst point on the path: how far the ground (or what stands on
      // it) is under the straight line there, or over it when negative.
      worst: multi || !w ? null : {
        m: w.clearance, ratio: w.ratio, km: w.d1 / 1000,
        what: w.cover != null && w.los - w.bulged >= 0 ? 'cover' : 'ground',
      },
    };
  }

  // Called on every draw-panel re-render. Cheap when nothing moved: the
  // signature is the debounce, so dragging a line out costs nothing and only a
  // finished (or edited, or re-selected) line fetches terrain.
  function sync() {
    const sh = target();
    const sig = sigOf(sh);
    if (sig === cur.sig) { rerender(); return; }
    cur = { sig, status: sh ? 'loading' : 'idle', prof: null, error: '', beyond: null,
            cover: null, coverStatus: 'idle', coverError: '',
            // The second opinion is never fetched with the profile — it is
            // twenty seconds of somebody else's service for a question most
            // paths do not raise. It is asked for, and it resets with the line.
            elvis: null, elvisStatus: 'idle', elvisError: '' };
    rerender();
    if (!sh) return;
    const mine = sig;
    Promise.all([groundFor(sh), pathBeyond(sh.pts, SAMPLES)]).then(([res, beyond]) => {
      if (cur.sig !== mine) return;                 // the line moved on while we fetched
      cur.status = res.ok ? 'ready' : 'failed';
      cur.prof   = res.ok ? res.prof : null;
      cur.lidar  = res.ok ? res.lidar : null;
      cur.ends   = res.ok ? res.ends : null;
      cur.error  = res.ok ? '' : res.error;
      cur.beyond = res.ok ? beyond : null;
      rerender();
      announce();
      if (res.ok) fetchCover(mine);
    });
  }

  // What the card analyses this path with. Lifted out of bodyHtml so the second
  // opinion below analyses with exactly the same settings rather than a second
  // copy of them: if these two ever disagreed, the comparison would be
  // measuring the form and calling it the terrain.
  function mainOpts(a, b) {
    return {
      elevA: a.elev, elevB: b.elev,
      aglA: a.agl, aglB: b.agl,
      freqMhz: freqFor(a, b),
      ...coverFor(),
    };
  }

  // ── the second opinion (#199) ─────────────────────────────────────────────
  //
  // The whole profile is ~30 m terrarium ground. Over most of settled
  // Queensland the nation holds 1 m LiDAR of the same hills, and 30 m sampling
  // does not merely blur a ridge — it can miss one. A knife edge smoothed by
  // ten metres moves the diffraction term and can move the verdict, which is
  // the one number on this card somebody drives out to a site on.
  //
  // So: ask Elvis about 64 points along this path and analyse them the same
  // way. Explicit, one path at a time, and never from map-los.js or
  // map-fade.js — those sweep thousands of links, and elvis.js's header sets
  // out why that would be both slow and rude.
  //
  // **Both models are analysed on the same 64 points.** Comparing a 256-sample
  // terrarium run against a 64-sample Elvis one would fold the sampling into
  // the answer and then blame the DEM for it. The terrarium verdict quoted
  // here is therefore its own re-analysis at 64, which is also why it can
  // differ from the verdict above: that is the sampling talking, and the note
  // says so rather than leaving it as a puzzle.
  function subProfile(prof, idx, heights) {
    return {
      ok: true,
      distance_m: idx.map(i => prof.distance_m[i]),
      terrain_m:  heights || idx.map(i => prof.terrain_m[i]),
      lat: idx.map(i => prof.lat[i]),
      lon: idx.map(i => prof.lon[i]),
      totalKm: prof.totalKm,
      resolution_m: prof.resolution_m,
      partial: prof.partial,
    };
  }

  // n evenly spaced indices across the profile, both ends always included.
  function pickIdx(len, n) {
    if (len <= n) return Array.from({ length: len }, (_, i) => i);
    const out = [];
    for (let i = 0; i < n; i++) out.push(Math.round(i * (len - 1) / (n - 1)));
    return [...new Set(out)];
  }

  // A small pool rather than Promise.all over 64: see ELVIS_CONC.
  function askAll(pts, limit) {
    const out = new Array(pts.length);
    let next = 0;
    const worker = () => {
      const i = next++;
      if (i >= pts.length) return Promise.resolve();
      return Elvis.at(pts[i][0], pts[i][1])
        .then(r => { out[i] = r && r.ok ? r : null; })
        .then(worker);
    };
    return Promise.all(Array.from({ length: Math.min(limit, pts.length) }, worker))
      .then(() => out);
  }

  function askElvis() {
    const sh = target();
    if (!sh || sh.pts.length !== 2 || cur.status !== 'ready' || !cur.prof) return;
    if (cur.elvisStatus === 'loading') return;
    if (typeof Elvis === 'undefined') {
      cur.elvisStatus = 'failed'; cur.elvisError = 'Elvis is not loaded.'; rerender(); return;
    }
    const prof = cur.prof;
    const mine = cur.sig;
    const idx  = pickIdx(prof.distance_m.length, ELVIS_SAMPLES);
    cur.elvisStatus = 'loading'; cur.elvisError = ''; cur.elvis = null;
    rerender();

    askAll(idx.map(i => [prof.lat[i], prof.lon[i]]), ELVIS_CONC).then(res => {
      if (cur.sig !== mine) return;                 // the line moved on while we asked
      const got = res.filter(Boolean).length;
      if (got < Math.ceil(idx.length * 0.6)) {
        cur.elvisStatus = 'failed';
        cur.elvisError = `Only ${got} of ${idx.length} points came back — too few to compare.`;
        rerender();
        return;
      }
      // A point Elvis could not answer keeps the terrarium height rather than
      // becoming a hole: a null in terrain_m reads downstream as missing
      // ground, and a gap in the middle of a path reads as a clear one.
      const heights = idx.map((i, j) => (res[j] ? res[j].height_m : prof.terrain_m[i]));
      const a = endpoint(sh, 0), b = endpoint(sh, 1);
      const opt = mainOpts(a, b);
      // The cover array is per-sample of the 256 grid, so it is subsampled with
      // everything else or it would be applied to the wrong points.
      const cov = Array.isArray(opt.cover) ? idx.map(i => opt.cover[i]) : opt.cover;
      const can = Array.isArray(opt.canopy) ? idx.map(i => opt.canopy[i]) : opt.canopy;
      const o   = { ...opt, cover: cov, canopy: can };

      const base = pathAnalyse(subProfile(prof, idx), o);
      const alt  = pathAnalyse(subProfile(prof, idx, heights), o);
      if (!base.ok || !alt.ok) {
        cur.elvisStatus = 'failed';
        cur.elvisError = (base.ok ? alt.error : base.error) || 'The comparison did not run.';
        rerender();
        return;
      }
      let worstD = 0, worstAt = null;
      const finest = [];
      idx.forEach((i, j) => {
        if (!res[j] || prof.terrain_m[i] == null) return;
        const d = res[j].height_m - prof.terrain_m[i];
        if (Math.abs(d) > Math.abs(worstD)) { worstD = d; worstAt = prof.distance_m[i]; }
        if (res[j].resolution_m != null) finest.push(res[j].resolution_m);
      });
      cur.elvis = {
        idx, heights, got, asked: idx.length,
        base, alt,
        changed: base.verdict !== alt.verdict,
        worstD, worstAt,
        finest: finest.length ? Math.min(...finest) : null,
        coarsest: finest.length ? Math.max(...finest) : null,
      };
      cur.elvisStatus = 'ready';
      rerender();
    });
  }

  function elvisHtml(an) {
    if (cur.elvisStatus === 'idle') return '';
    if (cur.elvisStatus === 'loading') {
      return `<p class="filter-note">Asking Geoscience Australia about ${ELVIS_SAMPLES}
        points along this path — about twenty seconds.</p>`;
    }
    if (cur.elvisStatus === 'failed') {
      return `<p class="filter-note">${esc(cur.elvisError || 'The second opinion did not run.')}</p>`;
    }
    const e = cur.elvis;
    if (!e) return '';
    const V = k => pathVerdictWord(k);
    const res = e.finest == null ? ''
      : e.finest === e.coarsest
        ? `${e.finest < 1 ? `${Math.round(e.finest * 100)} cm` : `${e.finest} m`} data`
        : `${e.finest < 1 ? `${Math.round(e.finest * 100)} cm` : `${e.finest} m`}–${e.coarsest} m data`;
    const headline = e.changed
      ? `<strong>The line-of-sight verdict changes.</strong> On the same ${e.asked} points the ~${
          cur.prof.resolution_m} m ground says <strong>${esc(V(e.base.verdict))}</strong> and
         Elvis says <strong>${esc(V(e.alt.verdict))}</strong>.`
      : `<strong>The line-of-sight verdict holds.</strong> Both models call this path's line of sight
         <strong>${esc(V(e.alt.verdict))}</strong> on the same ${e.asked} points.`;
    return `
      <div class="filter-note">
        <p>${headline}${res ? ` Elvis answered off ${esc(res)}.` : ''}</p>
        ${pathMoreHtml('path-elvis', 'Where they disagree, and how they were compared', `
        <p>Worst ground disagreement <strong>${e.worstD >= 0 ? '+' : ''}${e.worstD.toFixed(1)} m</strong>${
          e.worstAt != null ? ` at ${(e.worstAt / 1000).toFixed(1)} km` : ''} — Elvis reads
          ${e.worstD >= 0 ? 'higher' : 'lower'} there. Clearance at the worst point:
          ${e.base.worst && e.base.worst.ratio != null ? (e.base.worst.ratio * 100).toFixed(0) : '—'}%
          of the first Fresnel zone on tiles, ${
          e.alt.worst && e.alt.worst.ratio != null ? (e.alt.worst.ratio * 100).toFixed(0) : '—'}% on Elvis.</p>
        ${e.got < e.asked ? `<p>${e.asked - e.got} point${e.asked - e.got === 1 ? '' : 's'}
          went unanswered and kept the tile height.</p>` : ''}
        <p>Both figures above are re-analysed on those ${e.asked} points, so the difference
          between them is the elevation model and not the sampling. The line of sight at the top of
          this card is the full ${SAMPLES}-point run and may differ from either.
          ${esc(Elvis.attribution)}.</p>`)}
      </div>`;
  }

  // The cover classes to analyse with, or null; and whether that is because
  // the switch is off.
  // What the LiDAR setting did to this path, in words: how much of it is 5 m
  // ground and where, and any mast stood on its top. Empty on the tiles.
  function lidarNote() {
    const r = cur.lidar;
    if (!r) {
      return pathPropOf().ground === 'lidar' && pathPropOf().model !== 'cover' && cur.prof && !cur.prof.lidar
        ? ' The LiDAR setting is on, but the grid holds nothing along this path: it is the tiles throughout.' : '';
    }
    const obst = r.zones.filter(z => z.kind === 'obstacle').length;
    const stood = cur.ends ? [cur.ends.a, cur.ends.b].filter(e => e && e.stood_m) : [];
    return ` ${esc(r.attribution)}: ${Math.round(r.lidarShare * 100)} % of the path — ${
      r.zones.some(z => z.kind === 'end') ? 'the ends' : ''}${obst ? ` and ${obst} obstacle${obst === 1 ? '' : 's'}` : ''}, ${r.tiles} tile${r.tiles === 1 ? '' : 's'}${
      r.covered < 1 ? `, ${Math.round(r.covered * 100)} % of it held by the grid` : ''}${r.failed ? `, ${r.failed} not answered` : ''}.${
      stood.map(e => ` A mast stood on the highest LiDAR ground within its position's rounding: ${e.stood_m.toFixed(0)} m from where it is registered, ${
        (e.rose_m || 0).toFixed(1)} m higher.`).join('')}`;
  }

  function coverFor() {
    if (!P().cover) return { cover: null, coverOff: true };
    const c = cur.coverStatus === 'ready' && cur.cover ? cur.cover : null;
    return { cover: c ? c.cls : null, canopy: c && c.canopyOk ? c.canopy : null, coverOff: false };
  }

  // The stretch as the key and the note say it: whole numbers once it is
  // large, a decimal while it is near true scale.
  function stretchLabel(s) {
    return s >= 10 ? String(Math.round(s)) : s.toFixed(1);
  }

  // Why the zone is an ellipse when a signal spreads out — the question the
  // picture raises, answered under it with this path's own figures. The two
  // are not at odds: the wave does spread (that is the free-space loss), and
  // the ellipse is the part of it the far antenna hears in step. Shut by
  // default, like the card's other disclosures.
  //
  // `scale` is the chart's own stretch (see chartSvg): the reason the circle a
  // wave spreads in is drawn as an upright line, said with this chart's figures.
  function zoneWhyHtml(an, sigOn, scale) {
    const r1 = fresnelR1(an.D / 2, an.D / 2, an.fMhz);
    const S = stretchLabel(scale.stretch);
    const shape = scale.stretch >= 5
      ? ` This chart draws heights ×${S} against distances — at true scale the ground would be a hair-thin line
          along the bottom — and that stretches each circle into an ellipse ${S} times taller than it is wide. So
          the wave does not leap into the sky: it is a small burst at A that reaches the top and bottom of the chart
          once it is ${fmtKm(scale.reachZ / 1000)} out${scale.flatAt < an.D
            ? `, and from ${fmtKm(scale.flatAt / 1000)} out a circle that big bends by less than a pixel across the
              chart's whole height`
            : ''}.${sigOn ? ' That is the wavefront the signal draws.' : ''}`
      : sigOn ? ' That is the wavefront the signal draws.' : '';
    return `
      <details class="path-why" ${state.link.zoneOpen ? 'open' : ''}
               ontoggle="state.link.zoneOpen = this.open">
        <summary class="small">Why an ellipse, if the signal spreads out?</summary>
        <p class="filter-hint">It does spread out, in circles round A — spheres, really, narrowed only by the antenna's
          pattern.${shape} The spreading is also most of the loss: free space takes a quarter of the power, 6 dB, for every
          doubling of the distance.</p>
        <p class="filter-hint">The ellipse is not the beam. It is the first Fresnel zone: every point where the bent path
          A → that point → B is no more than half a wavelength (${(299.792458 / an.fMhz / 2).toFixed(2)} m at ${
          Number(an.fMhz.toFixed(3))} MHz) longer than the straight one. The wave passing through it reaches B in step
          and adds up; the wave passing outside it arrives out of step and largely cancels itself, so B in effect hears
          only the zone. That is why ground or trees inside it cost signal and ground outside it costs nothing. It pinches
          in at both ends because close to an antenna even a small step sideways makes the detour more than half a
          wavelength longer, and it belongs to the pair of antennas rather than to the transmitter — the same zone
          whichever way the link is used. On this path it is ${Math.round(r1)} m in radius at mid-path; the dashed
          envelope is 60% of that, ${Math.round(0.6 * r1)} m, the clearance that loses next to nothing to the ground.</p>
      </details>`;
  }

  // ── the pins of a drawn line ──

  // A line drawn with corners gives one profile, laid out by distance along
  // it — and nothing on that picture says where a corner is. So each point the
  // line was clicked out through gets a pin on the ground of the profile: A
  // where it starts, B where it ends, and 1, 2, 3… at each change of
  // direction between, the same letters and numbers the map writes on the
  // line's corners while it is selected (MapDraw.draw).
  const PATH_PINS_MEANING = 'A pin stands where the line you drew starts (A), ends (B) and changes direction '
    + '(1, 2, 3… in the order drawn), so you can tell which stretch of the profile is which leg of the line. '
    + 'The same letters and numbers are written on the line\'s corners on the map while it is selected. '
    + 'Each pin gives how far along the line it is and the ground height there.';

  // Metres along the line to each of its points, fitted to the profile's own
  // length `D` so the last pin lands on the profile's last sample however the
  // two were measured.
  function pathCorners(pts, D) {
    if (!Array.isArray(pts) || pts.length < 2) return [];
    const at = [0];
    for (let i = 1; i < pts.length; i++) {
      at.push(at[i - 1] + acmaHaversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) * 1000);
    }
    const total = at[at.length - 1];
    const k = total > 0 && D > 0 ? D / total : 1;
    return at.map((d, i) => ({
      d: i === at.length - 1 ? D : d * k,
      label: pathPinLabel(i, at.length),
      what: i === 0 ? 'start' : i === at.length - 1 ? 'end' : `corner ${i}`,
      lat: pts[i][0], lon: pts[i][1],
    }));
  }
  function pathPinLabel(i, n) { return i === 0 ? 'A' : i === n - 1 ? 'B' : String(i); }

  // The profile sample nearest `d` metres along that has ground under it.
  function pathSampleAt(pts, d) {
    let best = null, gap = Infinity;
    for (const p of pts) {
      if (p.bulged == null) continue;
      const g = Math.abs(p.d1 - d);
      if (g < gap) { gap = g; best = p; }
    }
    return best;
  }

  // The pins as SVG, and as the line of text under the chart that says the
  // same to a finger or a keyboard, which a hover never reaches.
  function pathPins(an, prof, x, y, top, clickable) {
    const corners = prof && prof.corners;
    if (!corners || corners.length < 2) return { svg: '', list: '' };
    const rows = corners.map(c => {
      const p = pathSampleAt(an.pts, c.d);
      return { ...c, p, ground: p && p.ground != null ? Math.round(p.ground) : null };
    });
    const said = r => `${fmtKm(r.d / 1000)} along${r.ground != null ? ` · ground ${r.ground} m` : ' · no ground data here'}`;
    // Corners close together would print their numbers on top of each other,
    // so a pin within a head's width of the one before stands a step taller.
    let lastX = -Infinity, level = 0;
    const svg = rows.map(r => {
      if (!r.p) return '';
      const px = x(r.d), gy = y(r.p.bulged);
      level = px - lastX < 17 ? (level + 1) % 4 : 0;
      lastX = px;
      const end = r.label === 'A' || r.label === 'B';
      const cy = Math.max(top + 9, gy - 20 - level * 17);
      return `
        <g class="path-pin${end ? ' is-end' : ''}"${clickable ? ' onclick="PathProfile.openFull()"' : ''}>
          <title>${esc(`${r.label} — ${r.what} of the line · ${said(r)}`)}</title>
          <line x1="${px.toFixed(1)}" y1="${gy.toFixed(1)}" x2="${px.toFixed(1)}" y2="${cy.toFixed(1)}"/>
          <circle cx="${px.toFixed(1)}" cy="${gy.toFixed(1)}" r="2.5" class="path-pin-foot"/>
          <circle cx="${px.toFixed(1)}" cy="${cy.toFixed(1)}" r="8"/>
          <text x="${px.toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle"
                font-size="${r.label.length > 2 ? 7.5 : r.label.length > 1 ? 9 : 10.5}">${esc(r.label)}</text>
        </g>`;
    }).join('');
    const list = `
      <p class="path-pins small" data-path-pins>
        <b>${termHtml('Pins', PATH_PINS_MEANING)}</b>
        ${rows.map(r => `<span class="path-pins-item"><b class="path-pins-tag${
          r.label === 'A' || r.label === 'B' ? ' is-end' : ''}">${esc(r.label)}</b> ${esc(said(r))}</span>`).join('')}
      </p>`;
    return { svg, list };
  }

  // ── the chart ──

  // `flat` draws the ground and nothing else — the multi-leg case, where there
  // is a distance profile but no single radio path to put a line of sight on.
  // `sig` is the signal's inputs (signalIn), or null for none. `size` is the
  // full-screen view's { W, H }: the chart drawn at the pixels it is shown at,
  // so its labels stay the size they were set at and a LiDAR ground keeps as
  // many of its samples as that width has room for (THIN_AT's buckets).
  function chartSvg(an, prof, flat, sig, size) {
    // On the card, the width its column gives it (cardW, see fitCard) — or 920
    // until that has been measured, shrunk to fit meanwhile — and a height that
    // comes down with it, so a narrow column shows the whole path instead of
    // its first two thirds and a scrollbar to find the rest with.
    const W = size ? size.W : Math.max(300, cardW || 920);
    const H = size ? size.H : Math.round(Math.min(300, Math.max(200, W * 0.45)));
    const fs = size ? 12 : 10;   // axis labels
    const L = 52, R = 14, T = 14, B = 30;
    const iw = W - L - R, ih = H - T - B;
    const D  = an.D;

    // The ground past each end (pathBeyond), when this is the card's own
    // profile, laid out on the same earth as the path (pathBeyondOn).
    const { a: extA, b: extB, all: ext, padA, padB, sink } = pathBeyondOn(cur.prof === prof ? cur.beyond : null, D, an.k);

    // Everything that has to fit: ground with its curvature bulge, the cover on
    // it, both antennas, and the top of the Fresnel envelope.
    let lo = Infinity, hi = -Infinity;
    for (const p of an.pts) {
      if (p.bulged != null) { lo = Math.min(lo, p.bulged); hi = Math.max(hi, p.bulged); }
      if (p.surfBulged != null) hi = Math.max(hi, p.surfBulged);
      if (!flat) {
        hi = Math.max(hi, p.los + 0.6 * p.r1);
        lo = Math.min(lo, p.los - 0.6 * p.r1);
      }
    }
    for (const p of ext) if (p.bulged != null) { lo = Math.min(lo, p.bulged); hi = Math.max(hi, p.bulged); }
    if (!isFinite(lo) || !isFinite(hi)) return '';
    const pad = Math.max(20, (hi - lo) * 0.1);
    // The floor goes down by as far as the earth falls away past the ends
    // (`sink`, pathBeyondOn), so the curvature arc follows it down there.
    lo -= pad - sink; hi += pad;

    // How much more the chart stretches heights than distances. Said in the
    // key, because a profile drawn at true scale would put a 1 km range on a
    // 96 km path nine pixels high, and the stretch is what turns the circle a
    // wave spreads in into the near-upright line the signal draws. `flatAt`
    // is how far out from A that circle bends by under a pixel from the top of
    // the chart to the bottom — the sagitta dz²/2d, in pixels along.
    //
    // Along, the plot runs from the far end of the ground past A to the far
    // end of the ground past B, so A and B stand a little in from its edges.
    const X0 = -padA, XS = D + padA + padB;
    const pxm = XS > 0 ? iw / XS : 0;                  // pixels per metre along
    const stretch = D > 0 && hi > lo ? (ih / (hi - lo)) / pxm : 1;
    const reachZ  = flat ? 0 : Math.max(hi - an.txZ, an.txZ - lo);
    const scale = { stretch, reachZ, flatAt: D > 0 ? reachZ * reachZ * pxm / 2 : Infinity };

    const x = d => L + (d - X0) * pxm;
    const y = m => T + (1 - (m - lo) / (hi - lo)) * ih;
    const xA = x(0), xB = x(D);                        // the two antennas, across the plot

    // What is drawn. A LiDAR ground is a sample every 5 m — eight thousand on a
    // 40 km hop, far more than the chart has pixels — so past THIN_AT samples
    // the drawing keeps, per half-pixel, the sample standing highest: a ridge
    // or a crest is never thinned away, and the figures above are the whole
    // profile's either way.
    const keep = [];
    if (an.pts.length <= THIN_AT) for (let i = 0; i < an.pts.length; i++) keep.push(i);
    else {
      const buckets = Math.max(1, Math.round(2 * (xB - xA))), top = new Map();
      an.pts.forEach((p, i) => {
        const k = Math.min(buckets - 1, Math.floor((D > 0 ? p.d1 / D : 0) * buckets));
        const h = p.surfBulged != null ? p.surfBulged : p.bulged;
        const j = top.get(k);
        if (j == null || (h != null && (an.pts[j].surfBulged ?? an.pts[j].bulged ?? -Infinity) < h)) top.set(k, i);
      });
      keep.push(0, ...[...top.values()].filter(i => i !== 0 && i !== an.pts.length - 1), an.pts.length - 1);
      keep.sort((a, b) => a - b);
    }
    const pts = keep.map(i => an.pts[i]);

    // Everything the cursor needs, frozen against the chart being built here —
    // the scales it was drawn to and one row per sample. `y` is the ground
    // line and not the top of the cover: the dot rides the terrain, the way
    // the dot on Google Earth's profile does, so the number in its tag and the
    // line it sits on are the same reading. A sample over a tile gap has no
    // ground and no y, and sampleAt() steps past it rather than inventing one.
    // `xA`/`xB` are where the path itself starts and ends across the plot, and
    // `beyond` the ground past each end, which the cursor reads too.
    hoverGeom = {
      W, L, T, iw, ih, D, xA, xB,
      beyond: ext.filter(p => p.bulged != null).map(p => ({
        d1: p.d1, x: x(p.d1), y: y(p.bulged), ground: p.ground, cover: null, cls: null,
        lat: p.lat, lon: p.lon, lidar: false, past: p.past, beyond: p.beyond,
      })),
      pts: keep.map(i => {
        const p = an.pts[i];
        return {
          d1:     p.d1,
          x:      x(p.d1),
          y:      p.bulged == null ? null : y(p.bulged),
          ground: p.ground,
          cover:  p.cover,
          cls:    p.cls,
          lat:    prof.lat ? prof.lat[i] : null,
          lon:    prof.lon ? prof.lon[i] : null,
          lidar:  !!(prof.lidar && prof.lidar[i]),
        };
      }),
    };

    // The signal's geometry, for the layer filled in once its losses are priced
    // (see "the signal, along the line"). The zone is the 60% Fresnel envelope
    // the chart draws dashed, as one closed outline — the part of the wave B
    // hears, and not the shape of the wave itself.
    const sigOn = !flat && sig && !sig.why;
    if (sigOn) {
      const upper = pts.map(p => `${x(p.d1).toFixed(1)},${y(p.los + 0.6 * p.r1).toFixed(1)}`);
      const lower = pts.slice().reverse().map(p => `${x(p.d1).toFixed(1)},${y(p.los - 0.6 * p.r1).toFixed(1)}`);
      // L and iw here are the path's own stretch of the plot, A to B — the
      // signal is priced along the path and nowhere past it — and PL the
      // plot's left edge, where its tag goes.
      sigGeom = {
        key: sig.key, L: xA, PL: L, T, iw: xB - xA, ih, lo, hi, D,
        txZ: an.txZ, rxZ: an.rxZ, fMhz: an.fMhz,
        end: sig.end, loss: an.pathLoss_db,
        zone: `M${upper.join(' L')} L${lower.join(' L')} Z`,
        m: null,
      };
    }
    const sigRows = sigOn ? signalRows(an, prof, sig.opt, sig.key) : null;

    // The plot area, painted. It was transparent, so "above the ground" was the
    // panel behind it and the chart had no edge of its own — the frame ran into
    // the page and the picture had no boundary to read the geometry against.
    // Sky and a border fix both, and the sky is the honest label for it: what is
    // above the terrain line on a path profile is air.
    const sky = `<rect x="${L}" y="${T}" width="${iw}" height="${ih}"
                       fill="var(--profile-sky)" stroke="var(--border)" stroke-width="1"/>`;

    // The earth, as Radio Mobile draws it: an arc along the bottom of the plot
    // with the ground of the planet filled in underneath.
    //
    // This chart adds the curvature to the terrain instead of bending the line
    // of sight (see earthBulge), which keeps the LOS straight and is why there
    // was no curve on screen to see — the bulge was in every ground reading and
    // nowhere in the picture. So here it is, on its own: the same
    // earthBulge(d1, d2, k) this profile was built with, measured up from the
    // floor of the plot at the chart's own vertical scale. That scale is the
    // point — the arc is flat on a 5 km hop because the curvature genuinely
    // costs a metre and a half there, and bows up hard on a 100 km one because
    // it costs 150. A curve drawn to look impressive at every length would be
    // a decoration; this one is a reading.
    //
    // Past the ends it carries on down — the bulge is negative there — to the
    // floor, which was lowered by just that much (`sink`), so under the path
    // the arc stands exactly where it would with nothing drawn past the ends.
    const arcPts = [...extA, ...pts, ...extB].filter(p => p.bulge != null);
    const arc = arcPts.map(p => `${x(p.d1).toFixed(1)},${y(lo - sink + p.bulge).toFixed(1)}`);
    const earth = arc.length < 2 ? '' : `
      <path d="M${x(arcPts[0].d1).toFixed(1)},${(T + ih).toFixed(1)} L${arc.join(' L')} L${x(arcPts[arcPts.length - 1].d1).toFixed(1)},${(T + ih).toFixed(1)} Z"
            fill="var(--profile-earth)" stroke="none"/>
      <polyline points="${arc.join(' ')}" fill="none"
                stroke="var(--profile-earth-line)" stroke-width="1.5"/>`;
    // What the curve is worth at mid-path, for the legend: the figure the arc
    // is drawn to, so nobody has to measure it off the picture.
    const sag = pts.reduce((mx, p) => p.bulge > mx ? p.bulge : mx, 0);

    // Ground, as an area down to the axis. Gaps where a tile was missing are
    // left as gaps — a bridged gap would be invented ground.
    const runs = [];
    let run = [];
    for (const p of pts) {
      if (p.bulged == null) { if (run.length) runs.push(run); run = []; }
      else run.push(p);
    }
    if (run.length) runs.push(run);

    // The stretches read off the 5 m LiDAR, traced over the ground line.
    const lidarRuns = [];
    if (prof.lidar) {
      let lr = [];
      keep.forEach((i, k) => {
        const p = pts[k];
        if (prof.lidar[i] && p.bulged != null) lr.push(p);
        else if (lr.length) { lidarRuns.push(lr); lr = []; }
      });
      if (lr.length) lidarRuns.push(lr);
    }
    const lidarLine = lidarRuns.filter(r => r.length > 1).map(r => `<polyline points="${
      r.map(p => `${x(p.d1).toFixed(1)},${y(p.bulged).toFixed(1)}`).join(' ')}" fill="none"
      stroke="var(--profile-lidar)" stroke-width="2.5"/>`).join('');
    // The area filled, and the line along its top drawn on its own: an outline
    // round the whole area would stand a wall at each antenna now that the
    // plot runs on past them.
    const groundOf = (r, cls) => {
      const top = r.map(p => `${x(p.d1).toFixed(1)},${y(p.bulged).toFixed(1)}`);
      return `<path${cls ? ` class="${cls}"` : ''} d="M${x(r[0].d1).toFixed(1)},${(T + ih).toFixed(1)} L${top.join(' L')} L${x(r[r.length - 1].d1).toFixed(1)},${(T + ih).toFixed(1)} Z"
                    fill="var(--terrain-fill)" stroke="none"/>
              <polyline points="${top.join(' ')}" fill="none" stroke="var(--terrain-line)" stroke-width="1"/>`;
    };
    const ground = runs.map(r => groundOf(r)).join('');

    // The ground past each end, joined to the path's own end sample so the two
    // meet without a step, and a veil over each side of the plot past the
    // antennas: drawn, and plainly not part of the path.
    const outRuns = side => {
      const out = [];
      let r = [];
      for (const p of side) {
        if (p.bulged == null) { if (r.length) out.push(r); r = []; }
        else r.push(p);
      }
      if (r.length) out.push(r);
      return out.filter(r => r.length > 1);
    };
    const endA = an.pts[0], endB = an.pts[an.pts.length - 1];
    const beyondGround = !ext.length ? '' : [
      ...(extA.length ? outRuns([...extA, endA]) : []),
      ...(extB.length ? outRuns([endB, ...extB]) : []),
    ].map(r => groundOf(r, 'path-beyond-ground')).join('');
    const veil = !ext.length ? '' : [[L, xA], [xB, L + iw]].filter(([a, b]) => b - a > 1).map(([a, b]) => `
      <rect class="path-beyond" x="${(a + 0.5).toFixed(1)}" y="${T + 0.5}" width="${(b - a - 1).toFixed(1)}" height="${ih - 1}"
            fill="var(--panel)" opacity=".45" pointer-events="none"/>`).join('');

    // What stands on the ground: a band from the terrain up to the cover's
    // height, one polygon per run of the same class, painted in that class's
    // token — the way Radio Mobile's Radio Link window colours its land cover.
    // A class of no height (water, bare) draws a thin line at the ground so it
    // is still *named* there; a missing class draws nothing.
    const bands = [];
    let seg = null;
    const flush = () => {
      if (!seg || !seg.pts.length) { seg = null; return; }
      const ps = seg.pts;
      const tall = ps.some(p => p.cover > 0);
      if (tall) {
        const top = ps.map(p => `${x(p.d1).toFixed(1)},${y(p.surfBulged).toFixed(1)}`).join(' L');
        const bot = ps.slice().reverse().map(p => `${x(p.d1).toFixed(1)},${y(p.bulged).toFixed(1)}`).join(' L');
        bands.push(`<path d="M${top} L${bot} Z" fill="${LandCover.colourVar(seg.cls)}" opacity=".85" stroke="none"><title>${
          esc(LandCover.CLASSES[seg.cls].label)} · ${LandCover.heightOf(seg.cls)} m</title></path>`);
      } else {
        bands.push(`<polyline points="${ps.map(p => `${x(p.d1).toFixed(1)},${y(p.bulged).toFixed(1)}`).join(' ')}"
          fill="none" stroke="${LandCover.colourVar(seg.cls)}" stroke-width="3" opacity=".9"><title>${
          esc(LandCover.CLASSES[seg.cls].label)}</title></polyline>`);
      }
      seg = null;
    };
    if (an.coverUsed) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const c = p.cls;
        const usable = c != null && p.bulged != null && p.surfBulged != null;
        if (!usable) { flush(); continue; }
        if (seg && seg.cls !== c) {
          // Close the run on this point too, so adjacent bands meet with no gap.
          seg.pts.push({ ...p, surfBulged: p.bulged + (LandCover.heightOf(seg.cls) || 0), cover: LandCover.heightOf(seg.cls) });
          flush();
        }
        if (!seg) seg = { cls: c, pts: [] };
        seg.pts.push(p);
      }
      flush();
    }

    // Where the surface is inside the 60% zone, drawn over the top of it.
    const bad = [];
    let bseg = [];
    for (const p of pts) {
      const intruding = p.surfBulged != null && p.clearance != null && p.clearance < 0.6 * p.r1;
      if (intruding) bseg.push(p);
      else if (bseg.length) { bad.push(bseg); bseg = []; }
    }
    if (bseg.length) bad.push(bseg);
    const obstruction = bad.map(r => `<polyline points="${
      r.map(p => `${x(p.d1).toFixed(1)},${y(p.surfBulged).toFixed(1)}`).join(' ')
    }" fill="none" stroke="var(--bad)" stroke-width="2.5"/>`).join('');

    const radio = flat ? '' : `
      <polyline points="${pts.map(p => `${x(p.d1).toFixed(1)},${y(p.los + 0.6 * p.r1).toFixed(1)}`).join(' ')}"
                fill="none" stroke="var(--accent)" stroke-width="1" stroke-dasharray="4 3" opacity=".7"/>
      <polyline points="${pts.map(p => `${x(p.d1).toFixed(1)},${y(p.los - 0.6 * p.r1).toFixed(1)}`).join(' ')}"
                fill="none" stroke="var(--accent)" stroke-width="1" stroke-dasharray="4 3" opacity=".7"/>
      <line x1="${x(0)}" y1="${y(an.txZ).toFixed(1)}" x2="${x(D).toFixed(1)}" y2="${y(an.rxZ).toFixed(1)}"
            stroke="var(--accent)" stroke-width="1.8"/>`;

    // The masts themselves, so an antenna height reads as a height.
    const masts = flat ? '' : `
      <line x1="${x(0)}" y1="${y(an.groundA).toFixed(1)}" x2="${x(0)}" y2="${y(an.txZ).toFixed(1)}"
            stroke="var(--map-repeater)" stroke-width="2"/>
      <line x1="${x(D).toFixed(1)}" y1="${y(an.groundB).toFixed(1)}" x2="${x(D).toFixed(1)}" y2="${y(an.rxZ).toFixed(1)}"
            stroke="var(--map-repeater)" stroke-width="2"/>`;

    // Elevation gridlines on rounded values, so the axis reads in whole metres.
    const span = hi - lo;
    const stepM = span > 1600 ? 400 : span > 800 ? 200 : span > 400 ? 100 : span > 160 ? 50 : 20;
    const grid = [];
    for (let m = Math.ceil(lo / stepM) * stepM; m <= hi; m += stepM) {
      grid.push(`<line x1="${L}" y1="${y(m).toFixed(1)}" x2="${W - R}" y2="${y(m).toFixed(1)}"
                       stroke="var(--border)" stroke-width="1"/>
                 <text x="${L - 6}" y="${(y(m) + 3.5).toFixed(1)}" font-size="${fs}" text-anchor="end"
                       style="fill:var(--muted)">${m}</text>`);
    }
    // The end labels are anchored inwards so neither runs off the viewBox —
    // or centred under their antenna, when the ground past it leaves the room.
    // Full screen has the width for eight intervals rather than four.
    const ticks = size && iw >= 1100 ? [0, .125, .25, .375, .5, .625, .75, .875, 1] : [0, .25, .5, .75, 1];
    const xticks = ticks.map(f => `
      <text x="${x(D * f).toFixed(1)}" y="${H - 10}" font-size="${fs}"
            text-anchor="${f === 0 && xA - L < 12 ? 'start' : f === 1 && W - xB < 30 ? 'end' : 'middle'}"
            style="fill:var(--muted)">${fmtKm(D * f / 1000)}</text>`).join('');

    const w = an.worst;
    const marker = !flat && w && w.ratio < 0.6 ? `
      <line x1="${x(w.d1).toFixed(1)}" y1="${y(w.surfBulged).toFixed(1)}"
            x2="${x(w.d1).toFixed(1)}" y2="${y(w.los).toFixed(1)}"
            stroke="var(--bad)" stroke-width="1.5" stroke-dasharray="3 3"/>
      <circle cx="${x(w.d1).toFixed(1)}" cy="${y(w.surfBulged).toFixed(1)}" r="3.5" fill="var(--bad)"/>` : '';

    // One legend chip per class actually on this path, in path order.
    const present = [];
    if (an.coverUsed) {
      for (const p of an.pts) if (p.cls != null && !present.includes(p.cls)) present.push(p.cls);
    }
    const coverKey = present.map(c => {
      const h = LandCover.heightOf(c);
      // What this class actually stood at on this path: the class figure, or
      // the range the canopy map gave it where that took over.
      let hs = h == null ? '' : ` · ${h} m`;
      if (an.canopyUsed) {
        let lo = Infinity, hi = -Infinity;
        for (const p of an.pts) if (p.cls === c && p.cover != null && p.cover !== h) { lo = Math.min(lo, p.cover); hi = Math.max(hi, p.cover); }
        if (isFinite(lo)) hs = ` · ${Math.round(lo) === Math.round(hi) ? Math.round(lo) : `${Math.round(lo)}–${Math.round(hi)}`} m from the canopy map`;
      }
      return `<span><i class="path-key-cover" style="--dot:${LandCover.colourVar(c)}"></i> ${esc(LandCover.CLASSES[c].label)}${hs}</span>`;
    }).join('');

    // Drawn once, hidden, and moved by hand from then on: repainting the panel
    // on every mousemove would rebuild the whole chart under the pointer and
    // throw the pointer's own event target away with it.
    const cursor = `
      <g id="path-cursor" style="display:none" pointer-events="none">
        <line id="path-cursor-rule" y1="${T}" y2="${T + ih}"
              stroke="var(--accent)" stroke-width="1" stroke-dasharray="3 3" opacity=".75"/>
        <circle id="path-cursor-dot" r="4.5"
                fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5"/>
        <rect id="path-cursor-box" rx="3" height="17"
              fill="var(--panel)" stroke="var(--border)" stroke-width="1"/>
        <text id="path-cursor-text" font-size="11" text-anchor="middle"
              style="fill:var(--text)"></text>
      </g>`;
    // Last in the SVG so it is over everything, and transparent rather than
    // absent because a fill of `none` takes no pointer events at all. On the
    // card a click opens the chart full screen; ⛶ in the key is the same for
    // a keyboard, since an image is not something Tab stops on.
    const catcher = `
      <rect x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent"
            onmousemove="PathProfile.hoverEvent(event)"
            onmouseleave="PathProfile.hoverOff()"${size ? '' : `
            onclick="PathProfile.openFull()"`}/>`;

    // The corners of a drawn line, pinned to its profile (pathPins). Only the
    // multi-leg picture has them: a two-point path's ends are its masts.
    const pins = flat ? pathPins(an, prof, x, y, T, !size) : { svg: '', list: '' };

    return `
      <div class="path-chart-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="path-chart" role="img"
             data-a-x="${xA.toFixed(1)}" data-b-x="${xB.toFixed(1)}"
             aria-label="Terrain profile over ${fmtKm(D / 1000)} — line of sight ${esc(pathVerdictWord(an.verdict))}${
               w && w.clearance != null
                 ? (w.clearance >= 0
                     ? `, worst clearance ${Math.round(w.clearance)} m under the line at ${fmtKm(w.d1 / 1000)}`
                     : `, ${w.cover != null ? 'cover' : 'terrain'} ${Math.round(-w.clearance)} m above the line at ${fmtKm(w.d1 / 1000)}`)
                 : ''}${an.coverUsed ? `, with ${present.length} land-cover class${present.length === 1 ? '' : 'es'} drawn on the ground` : ''}${
               sigOn ? `, and the signal run along the line from A to B, coloured by what is left over B's receiver threshold: ${
                 sigDb(sig.end)} arriving at B` : ''}${ext.length ? `, with the ground for ${
                 fmtKm(Math.max(padA, padB) / 1000)} past each end drawn faded, for context` : ''}. The same figures are listed under the chart.">
          ${sky}
          ${grid.join('')}
          ${radio}
          ${sigOn ? '<g id="path-sig-under" pointer-events="none"></g>' : ''}
          ${ground}
          ${beyondGround}
          ${lidarLine}
          ${bands.join('')}
          <!-- Over the ground, not under it: the terrain area fills all the way
               down to the axis, so an arc drawn first would be buried by it. On
               top, the band reads as what it is — the planet the terrain is
               sitting on — which is where Radio Mobile puts it too. -->
          ${earth}
          ${veil}
          ${flat ? '' : obstruction}
          ${marker}
          ${masts}
          <line x1="${L}" y1="${T + ih}" x2="${W - R}" y2="${T + ih}" stroke="var(--muted)" stroke-width="1"/>
          ${xticks}
          ${sigOn ? '<g id="path-sig-over" pointer-events="none"></g>' : ''}
          ${cursor}
          ${catcher}
          <!-- After the catcher, so pointing at a pin shows what it marks. -->
          ${pins.svg}
        </svg>
        ${pins.list}
        <div class="path-key small">
          ${flat ? '' : `
            <span><i class="path-key-los"></i> Line of sight</span>
            <span><i class="path-key-fres"></i> 60% Fresnel zone — the clearance the link needs</span>`}
          <span><i class="path-key-gnd"></i> Ground (curvature k=${an.k.toFixed(2)} included)</span>
          <span>Heights drawn ×${stretchLabel(stretch)} against distances</span>
          ${lidarLine ? '<span><i class="path-key-lidar"></i> 5 m LiDAR</span>' : ''}
          ${earth ? `<span><i class="path-key-earth"></i> Earth curvature${sag > 0.5 ? ` · ${Math.round(sag)} m at mid-path` : ''}</span>` : ''}
          ${flat ? '' : '<span><i class="path-key-obs"></i> Inside the Fresnel zone</span>'}
          ${pins.svg ? `<span><i class="path-key-pin"></i> ${termHtml('Pin', PATH_PINS_MEANING)} — start, corner or end of the line</span>` : ''}
          ${ext.length ? `<span class="path-key-beyond-item"><i class="path-key-beyond"></i> ${
            termHtml('Ground past each end', PATH_BEYOND_MEANING)} · ${fmtKm(Math.max(padA, padB) / 1000)}, for context</span>` : ''}
          ${coverKey}
          ${flat || !sig ? '' : `<span id="path-sig-key">${sigKeyHtml(!sigOn ? 'none' : sigRows ? 'ready' : 'pending')}</span>`}
          ${size ? '' : `<button type="button" class="lb-link path-full-open" id="path-full-open"
                    onclick="PathProfile.openFull()"
                    title="Open the chart full screen, with the figures beside it">⛶ Full screen</button>`}
        </div>
        <!-- What the chart is drawn from and how to read it, for whoever asks:
             the key above is what reading it needs. -->
        ${chartNotes(pathMoreHtml('path-chart', flat ? 'Where the ground comes from'
          : `About this chart — ${sigOn ? 'the signal’s colours, ' : ''}the ellipse, where the ground comes from`, `
          ${sigOn ? `<p class="filter-hint path-sig-note">The signal runs A → B (⇄ Flip direction for B → A), priced
            the way the fade margin is: the same model over the ground from the transmitter to each point on the line, for a
            receiver like the far end's standing on the line there. It fades with distance, drops where ${
            an.model === 'cover' && an.coverUsed ? 'ground or cover' : 'the ground'} reaches into the Fresnel zone, stays down in the
            shadow behind it, and reaches B in the colour of the A→B fade margin. Point at the chart, or along the
            line on the map, for the figure at that point.${
            an.model === 'cover' || !an.coverUsed ? ''
              : ' Under the field model the cover is drawn but not priced along the way — its average cost is in the allowance; the land-cover model, in the link budget\'s propagation settings, prices it where it stands.'}</p>` : ''}
          ${flat ? '' : zoneWhyHtml(an, sigOn, scale)}
          <p class="filter-hint">${esc(prof.attribution)} · ${prof.lidar ? `~${prof.resolution_m} m tiles read every ${
            Math.round(prof.distance_m[1] - prof.distance_m[0])} m` : `sampled every ~${prof.resolution_m} m`} at zoom ${prof.zoom} over ${prof.tiles} tile${prof.tiles === 1 ? '' : 's'}${
            prof.capped ? ', zoom reduced to stay inside the tile budget for a path this long' : ''}.${lidarNote()}${
            an.coverUsed && cur.cover ? ` ${esc(LandCover.attribution)}${cur.cover.year !== 'seeded' ? ` (${cur.cover.year})` : ''}, on the same sample points.${
            an.canopyUsed ? ` ${esc(LandCover.canopyAttribution)}.` : ''}` : ''}</p>`))}
      </div>`;
  }

  // The chart's notes — how to read it, why the ellipse, where the ground
  // comes from — under the chart, or kept back for the card to put further
  // down: the radio link at the top of the card (rlWindowHtml) is the
  // window's figures, chart and ends with nothing long between them, and the
  // notes go under it with the rest of the explaining.
  let notesApart = false, keptNotes = '';
  function chartNotes(html) {
    keptNotes = html;
    return notesApart ? '' : html;
  }

  // ── the cursor ──────────────────────────────────────────────────────────────
  // Three small jobs: which sample the pointer is over, painting it on the
  // chart, and mirroring it onto the map. See the header for why it is split
  // this way.

  // The sample nearest a distance along the path. Terrain.profile samples
  // evenly end to end, so the index is arithmetic rather than a search; a tile
  // gap can leave that sample with no ground under it, and then the nearest
  // usable one on either side is what the cursor honestly has to offer.
  function sampleAt(d) {
    const g = hoverGeom;
    if (!g || !g.pts.length) return null;
    const last = g.pts.length - 1;
    let i = g.D > 0 ? Math.round(d / g.D * last) : 0;
    i = Math.max(0, Math.min(last, i));
    if (g.pts[i].y != null) return g.pts[i];
    for (let k = 1; k <= last; k++) {
      if (i - k >= 0    && g.pts[i - k].y != null) return g.pts[i - k];
      if (i + k <= last && g.pts[i + k].y != null) return g.pts[i + k];
    }
    return null;
  }

  // What the tag says, and what the map's own marker repeats with room for
  // more. Whole metres either way: the tiles are sampled every 30–90 m, so a
  // decimal here would be a precision this profile does not have.
  //
  // No "no height here" case, because there cannot be one: a sample's y is
  // derived from its ground, so sampleAt() returning a sample at all is already
  // the guarantee that this has a number to print.
  function heightLabel(p) { return `${Math.round(p.ground)} m`; }

  // What stands on the ground there, as the profile stands it — the measured
  // canopy where the map has one, the class table's figure otherwise — or ''
  // over bare ground and with the cover off. On the chart's tag as well as the
  // map's marker, so a canopy reading that has run away shows under the
  // pointer rather than only as a spike in the band.
  function coverLabel(p) {
    if (!(p.cover > 0)) return '';
    const cls = p.cls != null && LandCover.CLASSES[p.cls] ? LandCover.CLASSES[p.cls].label : 'cover';
    return `${Math.round(p.cover)} m ${cls.toLowerCase()}`;
  }

  function groundLabel(p) {
    if (p.beyond) return `${heightLabel(p)} ground · ${fmtKm(p.past / 1000)} past ${p.beyond}`;
    const bits = [`${heightLabel(p)} ground`];
    const cv = coverLabel(p);
    if (cv) bits.push(`${cv} on it`);
    // The signal on the line over this point, as the chart's tag has it — with
    // room here to say what the figure is over.
    const m = sigAt(p.d1);
    if (m != null) bits.push(m >= 0 ? `signal ${sigDb(m)} over B’s threshold` : `signal ${Math.abs(m).toFixed(1)} dB under B’s threshold`);
    bits.push(`${fmtKm(p.d1 / 1000)} along`);
    return bits.join(' · ');
  }

  // One entry point: a distance along the path in metres. Both doors below call
  // it, and it is a local function rather than a member of the returned object
  // so that neither depends on `this` — an inline `on*=` attribute and a call
  // from MapDraw both bind it correctly today, but a handler handed straight to
  // addEventListener would not, and that is a plausible edit rather than a
  // hypothetical one.
  function hoverAt(d) {
    const g = hoverGeom;
    if (!g || !Number.isFinite(d)) { hideCursor(); return; }
    const p = (d < 0 || d > g.D ? beyondAt(d) : null) || sampleAt(Math.max(0, Math.min(g.D, d)));
    if (p) paintCursor(p); else hideCursor();
  }

  // Past an end, the sample of the ground drawn there nearest the pointer —
  // or null when the path's own end sample is nearer, or nothing is drawn
  // past that end, and the cursor stays on the end.
  function beyondAt(d) {
    const g = hoverGeom;
    const end = d < 0 ? 0 : g.D;
    let best = null;
    for (const p of g.beyond) {
      if ((d < 0) !== (p.d1 < 0)) continue;
      if (!best || Math.abs(p.d1 - d) < Math.abs(best.d1 - d)) best = p;
    }
    return best && Math.abs(best.d1 - d) < Math.abs(end - d) ? best : null;
  }

  function hideCursor() {
    const g = document.getElementById('path-cursor');
    if (g) g.style.display = 'none';
    MapDraw.clearProfilePoint();
  }

  // Move the rule, the dot and the tag onto one sample. Direct DOM writes
  // rather than a re-render, for the reason chartSvg records where the group is
  // built. The tag is measured after its text is set — getComputedTextLength is
  // the only way to size a box round SVG text without guessing at a font — and
  // then clamped inside the plot so it cannot run off either edge.
  function paintCursor(p) {
    const g = hoverGeom;
    const box = document.getElementById('path-cursor');
    if (!g || !box || p.y == null) return;
    const rule = document.getElementById('path-cursor-rule');
    const dot  = document.getElementById('path-cursor-dot');
    const bg   = document.getElementById('path-cursor-box');
    const txt  = document.getElementById('path-cursor-text');
    if (!rule || !dot || !bg || !txt) return;

    box.style.display = '';
    rule.setAttribute('x1', p.x.toFixed(1));
    rule.setAttribute('x2', p.x.toFixed(1));
    dot.setAttribute('cx', p.x.toFixed(1));
    dot.setAttribute('cy', p.y.toFixed(1));

    // The height, what stands on it, and once the line is priced the signal
    // there, in its colour.
    txt.textContent = heightLabel(p);
    const cv = coverLabel(p);
    if (cv) txt.textContent += ` · ${cv}`;
    if (p.beyond) txt.textContent += ` · past ${p.beyond}`;
    const m = p.beyond ? null : sigAt(p.d1);
    if (m != null) {
      const db = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
      db.textContent = ` · ${sigDb(m)}`;
      db.style.fill = sigColour(m);
      db.setAttribute('font-weight', '600');
      txt.appendChild(db);
    }
    const w = Math.max(28, (txt.getComputedTextLength ? txt.getComputedTextLength() : 30) + 12);
    // Above the dot, unless that would put it through the top of the plot, in
    // which case it goes below — a summit is exactly where the tag is most
    // wanted and exactly where there is no room above it.
    const above = p.y - 12 - 17 >= g.T;
    const boxY  = above ? p.y - 12 - 17 : p.y + 12;
    const cx    = Math.max(g.L + w / 2, Math.min(g.L + g.iw - w / 2, p.x));
    bg.setAttribute('x', (cx - w / 2).toFixed(1));
    bg.setAttribute('y', boxY.toFixed(1));
    bg.setAttribute('width', w.toFixed(1));
    txt.setAttribute('x', cx.toFixed(1));
    txt.setAttribute('y', (boxY + 12.5).toFixed(1));

    if (p.lat != null && p.lon != null) MapDraw.showProfilePoint(p.lat, p.lon, groundLabel(p));
    else MapDraw.clearProfilePoint();
  }

  // ── the fade margin ─────────────────────────────────────────────────────────
  // The path loss row answers "what does this ground cost". The question an
  // operator actually arrives with is the next one — "is there anything left
  // after paying it" — and until now this card made them open the link budget
  // to find out. Same figure, same terms, same refusal to invent a missing one
  // (link-budget.js's rule): TX power, both antenna gains, both line losses and
  // the RX threshold, read off the two ends' rm_systems rows — and off
  // whatever has been typed over them, here or in the budget, since the two
  // cards keep one set of figures per site (radioVal).
  //
  // One way, A → B: the transmitter is A and the receiver is B, as on the
  // link budget card. That is the way the network runs — a field station
  // reports in to its repeater and a repeater hands on to its base; nothing
  // transmits back down — and a path opened from the map is drawn that way
  // round (MapBackbone.open). ⇄ Flip direction is the other way, for a hop
  // that has one.
  //
  // Stations only — and the sites a finder proposed a mast at, with the radio
  // it said would stand there (radioPlace). A line dropped on bare ground has
  // no radio at its end, and a margin computed around an assumed one would be
  // this card inventing a network — the link budget is where hypothetical
  // ends live.
  function endRadio(e) {
    return {
      txW:  radioVal(e.key, e.def, 'tx_w'),
      gain: radioVal(e.key, e.def, 'gain_dbi'),
      loss: radioVal(e.key, e.def, 'loss_db'),
      thr:  radioVal(e.key, e.def, 'rx_dbm'),
    };
  }

  // What the path is missing, named so the note can say which figure to go
  // and fill in rather than shrugging at the whole row: the transmitter's
  // power, gain and line loss at A, the receiver's gain, line loss and
  // threshold at B.
  function missingTerms(a, ra, b, rb) {
    const out = [];
    if (wattsToDbm(ra.txW) == null) out.push(`TX power at ${a.name}`);
    if (ra.gain == null) out.push(`antenna gain at ${a.name}`);
    if (ra.loss == null) out.push(`line loss at ${a.name}`);
    if (rb.gain == null) out.push(`antenna gain at ${b.name}`);
    if (rb.loss == null) out.push(`line loss at ${b.name}`);
    if (rb.thr == null)  out.push(`RX threshold at ${b.name}`);
    return out;
  }

  // { m } — the margin A → B — when it computes, else why not: one of
  // 'ends' (a point on the ground with no radio placed on it), 'system' (a station
  // with no rm_system on file, and nothing typed in its place), 'loss' (the
  // model did not run) or a list of named terms nobody has supplied.
  function profileMargin(an, a, b) {
    if (!a.hasRadio || !b.hasRadio) return { m: null, why: 'ends' };
    const ra = endRadio(a), rb = endRadio(b);
    const missing = missingTerms(a, ra, b, rb);
    if (missing.length) return { m: null, why: !a.sys || !b.sys ? 'system' : 'missing', missing };
    if (an.pathLoss_db == null) return { m: null, why: 'loss' };
    return { m: (wattsToDbm(ra.txW) + ra.gain - ra.loss) - an.pathLoss_db + rb.gain - rb.loss - rb.thr,
             assumed: [a, b].filter(e => e.assumed).map(e => e.name) };
  }

  // What is said beside a margin priced with a radio nobody chose.
  function assumedNote(r) {
    if (!r || !r.assumed || !r.assumed.length) return '';
    const d = radioDefaults(null, null);
    return `Theoretical: ${r.assumed.length === 2 ? 'both ends are points' : `${r.assumed[0]} is a point`} on the ground, priced as a `
      + `field station — ${d.tx_w} W, a ${d.gain_dbi} dBi antenna ${d.agl_m} m up — unless you type other figures.`;
  }

  // The row itself. The band is the link budget's own (lbMarginClass), so the
  // colour here and the colour there cannot disagree about the same number —
  // and neither can the map, which bands against the operator's thresholds and
  // says so in its own legend.
  function marginCellHtml(an, a, b) {
    const r = profileMargin(an, a, b);
    if (r.m == null) {
      const why = r.why === 'ends'
        ? 'both ends need a radio — a point on the ground has none, unless a finder proposed a mast there'
        : r.why === 'system'
          ? 'no radio system on file at one end'
          : r.why === 'loss'
            ? 'no path loss to take it off'
            : `no figure on file for ${esc(fmtTermList(r.missing))}`;
      return `<span class="txt-warn">not computed</span> <span class="small">${why}</span>`;
    }
    // The line of sight is the geometry and the margin is what the model says
    // is left after paying for it, so the figure is in its own band's colour
    // whatever the line of sight is. The box over the readout leads with this
    // band and says the line of sight under it, and that the path loss allows
    // for it (verdictHtml); the figure here said "line of sight obstructed,
    // priced in" beside it when the box led with the line of sight.
    const cls = lbMarginClass(r.m);
    const note = assumedNote(r);
    return `<span class="txt-${cls.cls}">${r.m > 0 ? '+' : ''}${r.m.toFixed(1)} dB</span>
      <span class="small">${esc(cls.label.toLowerCase())} · ${esc(a.name)} → ${esc(b.name)}</span>${
      note ? ` <span class="small path-assumed">${esc(note)}</span>` : ''}`;
  }

  // "a, b and c" — the budget card's fmtList, which lives inside its IIFE.
  function fmtTermList(list) {
    if (list.length === 1) return list[0];
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }

  // ── the signal, along the line ──────────────────────────────────────────────
  // The fade margin is one number at the far end. The chart above it shows the
  // ground that number was paid to, and until now nothing joined the two: where
  // along the way the signal went, and what took it. So the chart carries the
  // transmission itself — a wavefront leaving A and running down the line of
  // sight to B, over and over — and paints the sky behind it in the colour of
  // the margin left at each point. One way, A → B: the chart is drawn A → B,
  // the budget's transmitter is A, and ⇄ Flip direction is the other way round.
  // The same figure rides the hover cursor, on the chart and on the map.
  //
  // What it is priced with is the readout's own pathAnalyse, run again from the
  // transmitter to each point on the line: the ground between, the cover where
  // the model prices cover, the knife-edge floor, the field allowance — and a
  // receiver like the far end's (its gain, its line loss, its threshold)
  // standing on the line there, at the line's height above the ground. The line
  // from A to a point on the line A–B is the same line, and the curvature drops
  // out of that (the d1·d2 bulge terms cancel, to within the k the shorter
  // path's own mean height gives it), so every intermediate point sees the
  // ground clearances the chart draws. Which means the
  // colours do what the physics does: fade slowly with distance in clear air,
  // drop where ground or cover reaches into the Fresnel zone, stay dark in the
  // shadow behind a ridge and fill back in as the shadow widens — and arrive at
  // B in exactly the colour of the A→B fade margin, because the last point is
  // the readout's own path loss and not a re-run of it.
  //
  // A margin is linear in the loss, so the radios are read once: the margin at
  // a point is the end's margin plus the loss the end paid that this point did
  // not. Only the losses are priced, and they are priced in slices off the main
  // thread's back (a hundred and more model runs is a visible hitch in one go),
  // then poured into the chart already on screen — not a re-render, which would
  // throw the hover cursor away mid-reading.
  //
  // Stations only, as for the margin itself: a line on bare ground has no radio
  // at either end, and a signal along it would be this card inventing one.
  const SIG_STATIONS = 128;   // points along the line the loss is priced at
  const SIG_SLICE_MS = 8;     // work per slice before yielding to the page
  const SIG_RUN  = 2400;      // ms the wavefront takes end to end
  const SIG_HOLD = 1100;      // …then the arrival, held
  const SIG_FADE = 500;       // …faded
  const SIG_GAP  = 350;       // …and a breath before the next
  const SIG_CYCLE = SIG_RUN + SIG_HOLD + SIG_FADE + SIG_GAP;

  let sigCache = { key: null, rows: null };   // the losses for one chart's settings
  let sigJob = null;                          // the pricing in progress
  // What the animation and the cursor read — the scales the chart was drawn
  // to, the margin at B, the Fresnel zone's outline — rebuilt by every chartSvg() and null without
  // a chart, which is what stops a frame painting onto a chart that went.
  let sigGeom = null;
  let sigRaf = 0, sigT0 = 0, sigPhaseKey = null, sigObs = null, sigInView = true, sigTagWas = '';

  // Everything that moves a loss along the line. The path loss stands in for
  // most of it — the model, its settings, the cover, the heights — and the
  // rest is named so that none of it can pass under it.
  function signalKey(an) {
    return [cur.sig, an.fMhz, an.aglA, an.aglB, an.groundA, an.groundB, an.pathLoss_db,
            an.model, an.coverUsed, cur.coverStatus, JSON.stringify(an.prop)].join('|');
  }

  // The loss from A to the point on the line of sight over sample i.
  function lossOnLine(prof, opt, an, i) {
    const p = an.pts[i];
    if (!p || p.bulged == null) return null;
    // The ray's height over the bare ground there, which is the receiver's. A
    // line already under the ground is a point on the face of whatever cut it,
    // and the model's own floor of half a metre stands it on that face.
    const h = Math.min(3000, Math.max(0.5, p.los - p.bulged));
    const take = arr => (Array.isArray(arr) && arr.length === prof.distance_m.length ? arr.slice(0, i + 1) : null);
    const dist = prof.distance_m.slice(0, i + 1);
    const sub = pathAnalyse({ distance_m: dist, terrain_m: take(prof.terrain_m), partial: prof.partial }, {
      ...opt, elevB: null, aglA: an.aglA, aglB: h,
      cover: take(opt.cover), canopy: take(opt.canopy),
    });
    if (sub.ok && sub.pathLoss_db != null) return sub.pathLoss_db;
    // Too close to the transmitter for a profile (two samples have no interior
    // to clear): free space, and the field allowance where the model carries one.
    const d = dist[dist.length - 1];
    return d > 0 ? fsplDb(d / 1000, an.fMhz) + an.allowance_db : null;
  }

  // The losses for this chart, or null while they are priced — in which case
  // the pricing is started, and pours itself into the chart when it is done.
  function signalRows(an, prof, opt, key) {
    if (sigCache.key === key) return sigCache.rows;
    if (sigJob && sigJob.key === key) return null;
    const n = prof.distance_m.length, last = n - 1;
    const idx = pickIdx(n, SIG_STATIONS).filter(i => i > 0 && i < last);
    const job = sigJob = { key, k: 0, rows: [] };
    const step = () => {
      if (sigJob !== job) return;                   // a newer chart took over
      const until = performance.now() + SIG_SLICE_MS;
      while (job.k < idx.length && performance.now() < until) {
        const i = idx[job.k++];
        const loss = lossOnLine(prof, opt, an, i);
        if (loss != null) job.rows.push({ d1: prof.distance_m[i], loss });
      }
      if (job.k < idx.length) { setTimeout(step, 0); return; }
      sigJob = null;
      // B is the readout's own path loss — the figure the fade margin row is
      // taken off — so the two cannot differ by a re-run.
      sigCache = { key, rows: [...job.rows, { d1: an.D, loss: an.pathLoss_db }] };
      sigFill();
    };
    setTimeout(step, 0);
    return null;
  }

  // A margin's colour. The fade margin's own three tokens — --ok, --warn and
  // --bad, the bands lbMarginClass paints the number in — blended in OKLCH, so
  // the walk from one to the next goes through the hues between them: green,
  // yellow, amber, orange, red. Each band keeps to its own stretch of that walk
  // and steps at its edge, where the number changes band: Good runs from green
  // to a yellow-green, Marginal from a yellow-amber through amber to orange,
  // Poor from red-orange to red — red outright at the RX threshold and under
  // it. The stretches stop short of the even mixes on purpose: an even mix of
  // two tokens can look like either, and every colour on the line has to look
  // nearer its own band's token than any other's (test/terrainkit.mjs measures
  // it, in OKLab, in each theme), or the line and the number disagree.
  // Read lazily: LB_MARGIN is link-budget.js's, which loads after this file.
  function sigTone(m) {
    if (m == null || Number.isNaN(m)) return 0;
    const G = LB_MARGIN[0].min, M = LB_MARGIN[1].min, mid = (G + M) / 2;
    const run = (v0, v1, t0, t1) => t0 + (t1 - t0) * Math.min(1, Math.max(0, (m - v0) / (v1 - v0)));
    if (m >= G) return run(G + (G - M) / 2, G, 0, 0.3);
    if (m >= M) return m >= mid ? run(G, mid, 0.62, 1) : run(mid, M, 1, 1.38);
    return run(M, 0, 1.7, 2);
  }
  function sigColour(m) {
    const t = sigTone(m);
    if (t <= 0) return 'var(--ok)';
    if (t >= 2) return 'var(--bad)';
    if (t === 1) return 'var(--warn)';
    return t < 1
      ? `color-mix(in oklch, var(--warn) ${Math.round(t * 100)}%, var(--ok))`
      : `color-mix(in oklch, var(--bad) ${Math.round((t - 1) * 100)}%, var(--warn))`;
  }

  // The margin at a distance along the path, between the priced points. Short
  // of the first one is the transmitter's own neighbourhood, which is as strong
  // as the first priced point at least, and is drawn so.
  function sigMarginAt(rows, d) {
    if (!rows.length) return null;
    if (d <= rows[0].d1) return rows[0].m;
    const last = rows[rows.length - 1];
    if (d >= last.d1) return last.m;
    let lo = 0, hi = rows.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (rows[mid].d1 <= d) lo = mid; else hi = mid; }
    const a = rows[lo], b = rows[hi];
    return a.m + (b.m - a.m) * (d - a.d1) / (b.d1 - a.d1 || 1);
  }

  // The margin at a distance along the path, for the cursor: on the chart's tag
  // and on the map's marker both, since both are painted from one place
  // (paintCursor). Null until the line is priced, and then the tag simply has
  // no figure yet rather than a guess at one.
  function sigAt(d) {
    const g = sigGeom;
    return g && g.m ? sigMarginAt(g.m, d) : null;
  }

  const sigX = (g, d) => g.L + (g.D > 0 ? d / g.D : 0) * g.iw;
  const sigY = (g, m) => g.T + (1 - (m - g.lo) / (g.hi - g.lo)) * g.ih;
  const sigLos = (g, d) => g.txZ + (g.rxZ - g.txZ) * (g.D > 0 ? d / g.D : 0);
  const sigDb = m => `${m > 0 ? '+' : ''}${m.toFixed(1)} dB`;

  // Under the ground: the wash — the wave, which a few kilometres out is taller
  // than the whole column of sky the chart has room for — with the Fresnel zone
  // a little stronger over it, as the part of the wave B hears, and the line
  // itself solid; painted with the margins' gradient and revealed by a clip
  // the wavefront drags along; and the wavefront. The zone was once the
  // strong fill and the wavefront only as tall as it, which drew the signal
  // as a lens that swelled out of A and narrowed into B — the opposite of what
  // a wave leaving an antenna does. Under the ground on purpose: where the
  // line goes into a hill, so does the signal.
  //
  // The clip is the wavefront itself: a sphere round A's antenna, which the
  // chart's scales — metres up, kilometres along — draw as an ellipse many
  // times taller than it is wide (the key says how many: chartSvg's stretch). So it is a burst at A that fills the sky
  // within a few pixels and sweeps on to B as a wall, which is the honest
  // picture at this exaggeration rather than a stylised one.
  function sigUnderHtml(g) {
    return `
      <defs>
        <linearGradient id="path-sig-grad" gradientUnits="userSpaceOnUse"
                        x1="${g.L}" y1="0" x2="${g.L + g.iw}" y2="0">${g.m.map(r => `
          <stop offset="${(g.D > 0 ? r.d1 / g.D : 0).toFixed(4)}" style="stop-color:${sigColour(r.m)}"/>`).join('')}
        </linearGradient>
        <clipPath id="path-sig-clip">
          <ellipse id="path-sig-reveal" cx="${g.L}" cy="${sigY(g, g.txZ).toFixed(1)}" rx="0" ry="0"/>
        </clipPath>
      </defs>
      <g id="path-sig-run" clip-path="url(#path-sig-clip)" style="display:none">
        <rect x="${g.L}" y="${g.T}" width="${g.iw}" height="${g.ih}" fill="url(#path-sig-grad)" opacity=".2"/>
        <path d="${g.zone}" fill="url(#path-sig-grad)" opacity=".24"/>
        <line x1="${g.L}" y1="${sigY(g, g.txZ).toFixed(1)}" x2="${g.L + g.iw}" y2="${sigY(g, g.rxZ).toFixed(1)}"
              stroke="url(#path-sig-grad)" stroke-width="3" stroke-linecap="round"/>
      </g>
      <g id="path-sig-front" style="display:none">
        ${[0, 1, 2].map(k => `<path id="path-sig-wave-${k}" fill="none" stroke-width="${(1.4 - k * 0.3).toFixed(1)}"/>
        <path id="path-sig-ripple-${k}" fill="none" stroke-width="${2.6 - k * 0.5}" stroke-linecap="round"/>`).join('')}
        <circle id="path-sig-glow" r="9" opacity=".3"/>
        <circle id="path-sig-dot" r="4.5" stroke="var(--panel)" stroke-width="1"/>
      </g>`;
  }

  // A stretch of the wavefront `dk` metres out from A, between two heights on
  // the chart (pixels, top first): the sphere round A's antenna, at the chart's
  // own two scales. Sampled in angle, so the burst at A is round and the wall
  // it becomes is straight; clamped to the plot, so it never runs over the axes.
  function sigFrontPath(g, dk, yTop, yBot) {
    const rx = dk * (g.D > 0 ? g.iw / g.D : 0), ry = dk * g.ih / (g.hi - g.lo);
    if (!(rx > 0) || !(ry > 0)) return '';
    const cy = sigY(g, g.txZ);
    const a0 = Math.asin(Math.max(-1, Math.min(1, (Math.max(yTop, g.T) - cy) / ry)));
    const a1 = Math.asin(Math.max(-1, Math.min(1, (Math.min(yBot, g.T + g.ih) - cy) / ry)));
    if (!(a1 > a0)) return '';
    const out = [];
    for (let i = 0; i <= 16; i++) {
      const a = a0 + (a1 - a0) * i / 16;
      out.push(`${(g.L + rx * Math.cos(a)).toFixed(1)},${(cy + ry * Math.sin(a)).toFixed(1)}`);
    }
    return `M${out.join(' L')}`;
  }

  // Over everything but the cursor: the arrival at the receiving antenna — a
  // ring in the margin's colour, or a cross under the threshold — and a tag
  // saying in figures what the colours are saying.
  function sigOverHtml() {
    return `
      <g id="path-sig-arrive" style="display:none">
        <circle id="path-sig-ring" r="6" fill="none" stroke-width="2.2"/>
        <path id="path-sig-cross" fill="none" stroke="var(--bad)" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <g id="path-sig-tag" style="display:none">
        <rect id="path-sig-tag-box" rx="3" height="18" fill="var(--panel)" stroke="var(--border)" stroke-width="1" opacity=".94"/>
        <circle id="path-sig-tag-dot" r="4.5"/>
        <text id="path-sig-tag-text" font-size="11" style="fill:var(--text)"></text>
      </g>`;
  }

  function sigPlaying() {
    const s = P().signal;
    if (s === 'play') return true;
    if (s === 'still') return false;
    try { return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (_) { return true; }
  }

  // The key's entry: a ramp in the three tokens, the bands in words, and the
  // switch. While the line is priced it says so; with no margin it says why
  // there is no signal, rather than leaving the reader to wonder.
  function sigKeyHtml(phase) {
    if (phase === 'none') {
      return '<i class="path-key-sig is-off"></i> No signal drawn — it needs the fade margin above';
    }
    if (phase === 'pending') return '<i class="path-key-sig"></i> Signal — pricing the line…';
    const G = LB_MARGIN[0].min, M = LB_MARGIN[1].min;
    return `<i class="path-key-sig"></i> Signal over the RX threshold — green ≥ ${G} dB, amber ${M}–${G}, red under ${M}
      <button type="button" class="lb-link path-sig-toggle" id="path-sig-toggle"
              onclick="PathProfile.signalToggle()">${sigPlaying() ? '⏸ Pause' : '▶ Play'}</button>`;
  }

  // The losses, once priced, into the chart on screen. Called at the end of
  // every re-render (the losses are cached, so a chart redrawn for any other
  // reason has them at once) and by the pricing when it finishes.
  function sigFill() {
    const g = sigGeom;
    if (!g || sigCache.key !== g.key) return;
    const under = document.getElementById('path-sig-under');
    const over  = document.getElementById('path-sig-over');
    if (!under || !over) return;
    g.m = sigCache.rows.map(r => ({ d1: r.d1, m: g.end + g.loss - r.loss }));
    under.innerHTML = sigUnderHtml(g);
    over.innerHTML = sigOverHtml();
    const key = document.getElementById('path-sig-key');
    if (key) key.innerHTML = sigKeyHtml('ready');
    sigTagWas = '';
    sigStart();
  }

  function sigStop() {
    if (sigRaf) cancelAnimationFrame(sigRaf);
    sigRaf = 0;
    if (sigObs) { sigObs.disconnect(); sigObs = null; }
  }

  // Play or hold, by the switch. Playing runs only while the chart is on
  // screen — a closed card or a chart scrolled away costs no frames — and keeps
  // its place in the cycle across a re-render, so the card redrawing for an
  // unrelated reason does not send the wave back to the start.
  function sigStart() {
    sigStop();
    const g = sigGeom;
    const root = document.getElementById('path-sig-front');
    if (!g || !g.m || !root) return;
    if (!sigPlaying()) { sigStill(); return; }
    if (sigPhaseKey !== g.key) { sigPhaseKey = g.key; sigT0 = performance.now(); }
    sigInView = true;
    const svg = root.ownerSVGElement;
    if (svg && typeof IntersectionObserver !== 'undefined') {
      sigObs = new IntersectionObserver(es => {
        sigInView = es.some(e => e.isIntersecting);
        if (sigInView && !sigRaf && sigPlaying()) sigRaf = requestAnimationFrame(sigFrame);
      });
      sigObs.observe(svg);
    }
    sigRaf = requestAnimationFrame(sigFrame);
  }

  function sigFrame(now) {
    sigRaf = 0;
    const g = sigGeom;
    // Not the switch: ⏸ goes through sigStart, which stops this loop itself.
    if (!g || !g.m || !sigInView || !document.getElementById('path-sig-front')) return;
    // A frame's timestamp is when the frame began, which can be a moment
    // before the clock was started from performance.now().
    const u = Math.max(0, now - sigT0) % SIG_CYCLE;
    const alpha = u < SIG_RUN + SIG_HOLD ? 1
      : u < SIG_RUN + SIG_HOLD + SIG_FADE ? 1 - (u - SIG_RUN - SIG_HOLD) / SIG_FADE : 0;
    sigShow(g, Math.min(1, u / SIG_RUN), alpha, u < SIG_RUN ? null : Math.min(1, (u - SIG_RUN) / SIG_HOLD));
    sigRaf = requestAnimationFrame(sigFrame);
  }

  // Held: the run whole, arrived.
  function sigStill() {
    const g = sigGeom;
    if (!g || !g.m) return;
    sigShow(g, 1, 1, 0.35);
  }

  // One frame. `f` is how far the wavefront has run (0–1), `alpha` the run's
  // opacity as it fades, `arrive` null while it travels and 0–1 through the
  // arrival.
  function sigShow(g, f, alpha, arrive) {
    const $ = id => document.getElementById(id);
    const run = $('path-sig-run'), reveal = $('path-sig-reveal');
    const front = $('path-sig-front'), arr = $('path-sig-arrive');
    if (!run || !reveal || !front || !arr) return;
    run.style.display = alpha > 0 ? '' : 'none';
    run.setAttribute('opacity', alpha.toFixed(3));
    // The wave's reach from A. Arrived, it has gone on past B, so the sphere is
    // let run three path lengths out: far enough that even a short steep hop,
    // a chart taller than it is long, has no corner of sky left uncovered.
    const reach = (arrive == null ? f : 3) * g.D;
    reveal.setAttribute('rx', (reach * (g.D > 0 ? g.iw / g.D : 0)).toFixed(1));
    reveal.setAttribute('ry', (reach * g.ih / (g.hi - g.lo)).toFixed(1));

    const d = f * g.D;
    const m = sigMarginAt(g.m, d);

    if (arrive == null) {
      front.style.display = '';
      // Three ripples, the front one brightest. Each is the wavefront itself,
      // the reveal's sphere at its own distance — spreading as a wave does,
      // taller than the chart a few pixels out of A — and over it, brighter,
      // the stretch of it inside the 60% Fresnel zone: the part of the wave
      // that reaches B in step. So the zone is traced out on the wave, swelling
      // mid-path and pinching in to the far antenna, rather than being the
      // wave. Each in the colour of where it is.
      const gapD = 22 / g.iw * g.D;
      for (let k = 0; k < 3; k++) {
        const wave = $(`path-sig-wave-${k}`), el = $(`path-sig-ripple-${k}`);
        const dk = d - k * gapD;
        if (!el || !wave) continue;
        if (dk <= 0 || dk > g.D) { el.setAttribute('d', ''); wave.setAttribute('d', ''); continue; }
        const los = sigLos(g, dk);
        const r = 0.6 * fresnelR1(dk, g.D - dk, g.fMhz);
        const yMid = sigY(g, los);
        const half = Math.max(3, Math.abs(sigY(g, los + r) - yMid));
        const mk = sigMarginAt(g.m, dk);
        const fade = mk < 0 ? 0.55 : 1;
        wave.setAttribute('d', sigFrontPath(g, dk, -Infinity, Infinity));
        wave.style.stroke = sigColour(mk);
        wave.setAttribute('opacity', ((0.5 - k * 0.14) * fade).toFixed(2));
        el.setAttribute('d', sigFrontPath(g, dk, yMid - half, yMid + half));
        el.style.stroke = sigColour(mk);
        el.setAttribute('opacity', ((1 - k * 0.32) * fade).toFixed(2));
      }
      // The pulse on the line: as big as the signal is strong, and faint once
      // it is under the threshold.
      const cx = sigX(g, d), cy = sigY(g, sigLos(g, d));
      const r = 3 + Math.max(0, Math.min(30, m)) / 10;
      const dot = $('path-sig-dot'), glow = $('path-sig-glow');
      dot.setAttribute('cx', cx.toFixed(1)); dot.setAttribute('cy', cy.toFixed(1));
      dot.setAttribute('r', r.toFixed(1));
      dot.style.fill = sigColour(m);
      dot.setAttribute('opacity', m < 0 ? '.6' : '1');
      glow.setAttribute('cx', cx.toFixed(1)); glow.setAttribute('cy', cy.toFixed(1));
      glow.setAttribute('r', (r * 2.3).toFixed(1));
      glow.style.fill = sigColour(m);
      arr.style.display = 'none';
    } else {
      front.style.display = 'none';
      const end = g.end;
      const ex = sigX(g, g.D), ey = sigY(g, g.rxZ);
      const ring = $('path-sig-ring'), cross = $('path-sig-cross');
      arr.style.display = alpha > 0 ? '' : 'none';
      arr.setAttribute('opacity', alpha.toFixed(3));
      if (end >= 0) {
        ring.style.display = '';
        cross.setAttribute('d', '');
        ring.setAttribute('cx', ex.toFixed(1)); ring.setAttribute('cy', ey.toFixed(1));
        ring.setAttribute('r', (5 + 12 * arrive).toFixed(1));
        ring.style.stroke = sigColour(end);
        ring.setAttribute('opacity', (1 - 0.75 * arrive).toFixed(2));
      } else {
        ring.style.display = 'none';
        cross.setAttribute('d', `M${ex - 5},${ey - 5} L${ex + 5},${ey + 5} M${ex + 5},${ey - 5} L${ex - 5},${ey + 5}`);
      }
    }

    // The tag, top left of the plot: how far the wavefront has got and what is
    // left over the threshold there — and on arrival B's margin and its band,
    // which is the fade margin row's A→B figure.
    const end = g.end;
    const text = arrive == null
      ? `A → B · ${fmtKm(d / 1000)} · ${sigDb(m)}`
      : end >= 0
        ? `A → B arrives ${sigDb(end)} over B’s threshold · ${lbMarginClass(end).label}`
        : `A → B arrives ${Math.abs(end).toFixed(1)} dB under B’s threshold · not heard`;
    const tag = $('path-sig-tag'), box = $('path-sig-tag-box'), txt = $('path-sig-tag-text'), tdot = $('path-sig-tag-dot');
    if (!tag || !box || !txt || !tdot) return;
    tag.style.display = '';
    tdot.style.fill = sigColour(arrive == null ? m : end);
    if (text !== sigTagWas) {
      sigTagWas = text;
      txt.textContent = text;
      const tw = txt.getComputedTextLength ? txt.getComputedTextLength() : text.length * 6;
      const x0 = (g.PL != null ? g.PL : g.L) + 6, y0 = g.T + 6;
      box.setAttribute('x', x0); box.setAttribute('y', y0);
      box.setAttribute('width', (tw + 26).toFixed(1));
      tdot.setAttribute('cx', x0 + 10); tdot.setAttribute('cy', y0 + 9);
      txt.setAttribute('x', x0 + 19); txt.setAttribute('y', y0 + 13);
    }
  }

  // One radio figure written to a site, and every card that prices from it
  // drawn again. Blank deletes it, and the site's own figure is back.
  function writeRadio(key, k, v) {
    if (!['tx_w', 'gain_dbi', 'loss_db', 'agl_m', 'rx_dbm'].includes(k)) return;
    const n = String(v).trim() === '' ? null : Number(v);
    const o = radioOver(key);
    if (n != null && isFinite(n)) o[k] = n; else delete o[k];
    committed = document.activeElement;
    radioChanged();
  }

  // ── the panel ──

  // The box over the figures: the answer, before any of the numbers.
  //
  // It leads with the fade margin, because that is what says whether the link
  // works, and says the line of sight under it. It led with the line of sight
  // until a VHF path with ground inside its Fresnel zone, as nearly every long
  // one has, showed "Marginal" in amber over a +23 dB fade margin: the
  // geometry was being read as the verdict on the link, and its cost is
  // already in the path loss the margin is worked out after. With no margin to
  // lead with — a point on the ground at one end, or no radio on file — the
  // line of sight is the only answer there is, and it leads.
  function verdictHtml(an, a, b) {
    const V = PATH_VERDICT[an.verdict] || { label: an.verdict, cls: '', note: '', meaning: '' };
    const los = text => termHtml(text, V.meaning);
    const r = profileMargin(an, a, b);
    if (r.m == null) {
      return `
        <div class="path-verdict ${V.cls}">
          <strong>${los(V.label)} line of sight</strong>
          <span class="small">${esc(V.note)}</span>
        </div>`;
    }
    const band = lbMarginClass(r.m);
    const note = V.note ? V.note[0].toLowerCase() + V.note.slice(1) : '';
    return `
        <div class="path-verdict ${band.cls}">
          <strong>${esc(band.label)} ${termHtml('fade margin', pathMarginMeaning())}</strong>
          <span class="small">${esc(band.note)}</span>
          <span class="small path-verdict-los">Line of sight ${los(V.label.toLowerCase())}: ${esc(note)}${
            an.verdict !== 'clear' ? ' The path loss already allows for what that costs.' : ''}</span>
        </div>`;
  }

  // The words over the figures, for a finger or a keyboard that cannot hover
  // (CLAUDE.md, "Plain words"): the same meanings the box's titles carry.
  function wordsHtml() {
    const rows = [['Fade margin', pathMarginMeaning()],
      ...['clear', 'marginal', 'obstructed'].map(k => [`${PATH_VERDICT[k].label} line of sight`, PATH_VERDICT[k].meaning]),
      ['Ground past each end', PATH_BEYOND_MEANING]];
    return pathMoreHtml('path-words', 'What the words over the figures mean',
      `<dl class="path-words">${rows.map(([t, m]) => `<dt>${esc(t)}</dt><dd>${esc(m)}</dd>`).join('')}</dl>`);
  }

  // `ends` false leaves the Path row out: on a radio path the rows over the
  // readout name the two ends already, each a link to its station.
  function readoutHtml(an, a, b, ends = true) {
    const w = an.worst;
    const worstWhat = w.clearance < 0 ? (w.cover != null && w.los - w.bulged >= 0 ? 'cover' : 'ground') : null;
    const itm = an.itm;
    return `
      <div class="path-readout">
        ${verdictHtml(an, a, b)}
        <dl class="path-stats">
          <!-- Two lines, always, whatever the names are. It read
               "{A} → {B}" on one line and wrapped where the names happened to
               run out, so the row under it — and everything below that — sat at
               a different height for every path. One name per line is the same
               information in a box whose size does not depend on its contents;
               a name too long for the column is clipped rather than allowed to
               push the layout about, and the title attribute has it in full. -->
          ${ends ? `<div><dt>Path</dt><dd class="path-ends" title="${escAttr(`${a.name} → ${b.name}`)}"><span>${
            esc(a.name)}</span><span>${esc(b.name)}</span></dd></div>` : ''}
          <div><dt>Distance</dt><dd>${fmtKm(an.D / 1000)}</dd></div>
          <div><dt>${termHtml('Fade margin', pathMarginMeaning())}</dt><dd>${marginCellHtml(an, a, b)}</dd></div>
          <div><dt>Path loss</dt><dd>${an.pathLoss_db != null
            ? `${an.pathLoss_db.toFixed(1)} dB <span class="small">${esc(itm.modeLabel.toLowerCase())}, ${(an.pathLoss_db - an.fspl_db).toFixed(1)} dB over free space</span>`
            : `<span class="txt-warn">not computed</span> <span class="small">${esc(an.itmError || '')}</span>`}</dd></div>
          <div><dt>Obstructions</dt><dd>${an.obstructions.length
            ? an.obstructions.slice(0, 3).map(o => `${o.byCover ? 'cover' : 'ground'} +${Math.round(-o.peak.clearance)} m at ${fmtKm(o.peak.d1 / 1000)}`).join(', ')
              + (an.obstructions.length > 3 ? ` and ${an.obstructions.length - 3} more` : '')
            : 'none above the line'}</dd></div>
        </dl>
        <!-- The geometry the verdict is read off, for whoever wants to see it
             read: the verdict above already says what it came to. -->
        ${pathMoreHtml('path-figures', 'More figures — Fresnel clearance, elevation angles, frequency', `
          <dl class="path-stats">
            <div><dt>Worst Fresnel</dt><dd>${w.clearance >= 0
              ? `${Math.round(w.clearance)} m under the line · ${w.ratio.toFixed(2)}&nbsp;F1`
              : `<span class="txt-bad">${worstWhat} ${Math.round(-w.clearance)} m above the line</span>`}
              <span class="small">at ${fmtKm(w.d1 / 1000)}</span></dd></div>
            <div><dt>Into 60% zone</dt><dd>${an.intrusion_m > 0
              ? `${Math.round(an.intrusion_m)} m` : 'nothing'}</dd></div>
            <div><dt>Elevation angle</dt><dd>${an.elevA_deg.toFixed(3)}° / ${an.elevB_deg.toFixed(3)}°
              <span class="small">A→B / B→A</span></dd></div>
            <div><dt>Frequency</dt><dd>${an.fMhz.toFixed(3)} MHz</dd></div>
          </dl>`)}
        ${wordsHtml()}
      </div>`;
  }

  // The ground-cover switch, and what the cover layer has to say about this
  // path: which year's map, how many samples it could not classify, or why
  // there is none — the loud-failure rule, so a bare profile is never mistaken
  // for a clear one.
  function coverStatusHtml(an) {
    const fieldModel = pathPropOf().model !== 'cover';
    if (!P().cover) {
      return fieldModel
        ? `<span class="txt-warn">Off — the chart is bare ground, and a bare chart reads clear through a forest.</span>
           The fade margin is the field model's either way: it prices the bare terrain and carries the cover's average cost in its allowance.`
        : `<span class="txt-warn">Off — the profile is bare ground, and a bare profile reads clear through a forest.</span>`;
    }
    switch (cur.coverStatus) {
      case 'lidar':   return 'Not drawn on the LiDAR ground — at 5 m it would be thousands of samples, and the field model '
                           + 'prices the bare terrain either way. The ~30 m ground setting draws it.';
      case 'loading': return 'Sampling land cover along the path…';
      case 'failed':  return `<span class="txt-bad">Unavailable — ${esc(cur.coverError)}</span> The profile is drawn bare and the budget has no cover terms.`;
      case 'ready': {
        const c = cur.cover;
        const bits = [`${esc(LandCover.attribution)}${c.year !== 'seeded' ? `, ${c.year} map` : ''}`];
        bits.push(c.canopyOk
          ? 'Tree heights are the canopy map’s where it has one, the table’s where it does not.'
          : '<span class="txt-warn">Canopy map unavailable — every tree stands at the table’s height.</span>');
        if (c.missing) bits.push(`<span class="txt-warn">${c.missing} of ${c.cls.length} samples unclassified (cloud or no pixel) — drawn bare there</span>`);
        if (an && an.coverUsed) {
          const ends = [['A', an.coverA, an.R_A, an.aglA, an.clutterA_db], ['B', an.coverB, an.R_B, an.aglB, an.clutterB_db]]
            .map(([tag, cls, R, agl, db]) => cls == null ? `${tag}: unclassified`
              : `${tag}: ${esc(LandCover.CLASSES[cls].label)}${R > 0 ? ` ${R} m` : ''}${
                  db > 0 ? ` — antenna at ${agl} m is <strong>under it</strong>, ${db.toFixed(1)} dB terminal loss` : ''}`);
          bits.push(`At the ends — ${ends.join(' · ')}.`);
        }
        if (fieldModel) {
          bits.push('The cover is drawn on the chart and read into the verdict; the fade margin is the field model’s, '
            + 'which prices the bare terrain and carries the cover’s average cost in its allowance — switch the model '
            + 'to land cover in the link budget’s propagation settings to price it here instead.');
        }
        return bits.join(' ');
      }
      default: return '';
    }
  }

  // The class → height table, editable. Radio Mobile's Land cover dialog, in
  // effect: the representative height each class is stood at, remembered
  // across sessions, with the P.1812-style defaults one click away.
  function coverTableHtml() {
    const rows = LandCover.table().map(r => `
      <tr class="${r.edited ? 'is-over' : ''}">
        <th scope="row"><i class="cover-swatch" style="--dot:${LandCover.colourVar(r.code)}"></i>${esc(r.label)}</th>
        <td>${r.def == null
          ? '<span class="small txt-muted">no height — treated as missing</span>'
          : `<input type="number" min="0" step="0.5" value="${r.h}" aria-label="${escAttr(r.label)} height in metres"
                    onchange="PathProfile.setCoverHeight(${r.code}, this.value)"> m`}</td>
        <td class="small">${r.edited ? `edited · default ${r.def} m` : esc(r.note)}</td>
      </tr>`).join('');
    return `
      <details class="path-cover-table" ${state.link.coverOpen ? 'open' : ''}
               ontoggle="state.link.coverOpen = this.open">
        <summary class="small">Cover heights — what each class is stood at on the profile</summary>
        <div class="table-wrap">
          <table class="cover-table">
            <caption class="sr-only">Representative height of each land-cover class, in metres, editable</caption>
            <thead><tr><th scope="col">Class</th><th scope="col">Height</th><th scope="col"><span class="sr-only">Source</span></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="filter-hint">Representative heights — ITU-R P.1812's term: one figure stands for every pixel
          of its class. Trees and built area start from P.1812-6's defaults (15 m, 10 m suburban); the others
          are field estimates. Where the canopy map has measured a height, that height is used instead of the
          table's — except on crops and rangeland, where the map reads a few metres over bare paddock and open
          grass: there it counts only from ${LandCover.TREE_MIN} m up, as a tree standing in the field, and is
          drawn as Trees. Edit the table
          for the country you are in; it is remembered.
          <button type="button" class="lb-link" onclick="PathProfile.resetCoverHeights()">Reset to defaults</button></p>
      </details>`;
  }

  // The radio figures this card lets you change, each one the figure its site
  // keeps for every card (state.radio): a TX power typed here is the one the
  // link budget below shows for the same station, and one typed there shows up
  // here, and both margins and the radio-path card's follow. TX power at A,
  // the transmitter, then the antenna heights and the frequency; the gains,
  // line losses and threshold are edited in the budget, and are in this card's
  // margin all the same.
  function endsFormHtml(a, b, an) {
    // Where a value came from, under the box it is in — so an antenna height
    // that arrived from the station's own system says so, and one that was
    // typed (in either card) doesn't pretend to have.
    const src = (e, k) => `<b class="path-src">${
      radioIsOver(e.key, k) ? 'edited'
        : e.hasRadio && e.sys ? `default · ${esc(e.sys.name)}`
        : 'default'}</b>`;
    const box = (tag, e, k, label, step, value) => `
        <label class="draw-field">
          <span>${esc(e.name)} ${label}</span>
          <input type="number" step="${step}" min="0" id="path-f-${tag}-${k}"
                 value="${value == null ? '' : value}" placeholder="not set"
                 onchange="PathProfile.typed('${tag}', '${k}', this.value)">
          ${src(e, k)}
        </label>`;
    // The margin is A → B (profileMargin), so the TX power that moves it is
    // A's and A's alone: B gets no box to change nothing with, and neither
    // does a point on the ground get one it cannot use. ⇄ Flip direction
    // makes B the transmitter, and the box follows it.
    const tx = (tag, e) => (e.hasRadio
      ? box(tag, e, 'tx_w', 'TX power (W)', '0.1', radioVal(e.key, e.def, 'tx_w')) : '');
    return `
      <div class="path-form">
        ${tx('A', a)}
        ${box('A', a, 'agl_m', 'antenna (m AGL)', '0.5', an.aglA)}
        ${box('B', b, 'agl_m', 'antenna (m AGL)', '0.5', an.aglB)}
        <label class="draw-field">
          <span>Frequency (MHz)</span>
          <input type="number" step="0.1" min="1" id="path-freq" value="${an.fMhz}"
                 onchange="radioCommit(PathProfile.setFreq, this.value)">
          <b class="path-src">${state.radio.freqMhz != null ? 'edited'
            : (a.station && a.station.repeater) || (b.station && b.station.repeater)
              ? 'default · repeater channel' : 'default · network band'}</b>
        </label>
      </div>
      <p class="filter-hint">Shared with the link budget — a change in either card shows in both. Blank a box for its default.</p>
      <label class="filter-check">
        <input type="checkbox" id="path-cover-switch" ${P().cover ? 'checked' : ''}
               onchange="PathProfile.setCover(this.checked)">
        Ground cover — trees, buildings and crops stood on the terrain
      </label>
      ${pathMoreHtml('path-cover', coverSummaryHtml(), `
        <p class="small path-cover-note" id="path-cover-status">${coverStatusHtml(an)}</p>
        ${P().cover ? coverTableHtml() : ''}`)}`;
  }

  // The cover layer's state in a few words — the summary of the disclosure
  // that holds what it says in full and the heights each class stands at.
  function coverSummaryHtml() {
    if (!P().cover) return '<span class="txt-warn">Cover off — the chart is bare ground</span>';
    switch (cur.coverStatus) {
      case 'lidar':   return 'Cover not drawn on the LiDAR ground';
      case 'loading': return 'Sampling land cover…';
      case 'failed':  return '<span class="txt-bad">Cover unavailable — drawn bare</span>';
      case 'ready':   return `Cover drawn${cur.cover && cur.cover.missing ? ', with gaps' : ''} — what it says, and the heights`;
      default:        return 'Cover';
    }
  }

  // What the chart needs for the signal along the line: the A→B margin, the
  // settings the readout ran on and the key they are cached under — or,
  // with no margin to colour by, why not.
  function signalIn(an, a, b) {
    const r = profileMargin(an, a, b);
    if (r.m == null) return { why: r.why };
    return { end: r.m, opt: mainOpts(a, b), key: signalKey(an) };
  }

  // `rp` is the radio path's part of the card (MapBackbone.section) when the
  // line is a path clicked on the map: its rows go at the head of the body,
  // and until the readout is there to say the distance and the fade margin,
  // its interim rows say them — the budget's figure or a free-space one, and
  // labelled as such.
  function bodyHtml(rp) {
    const sh = target();
    if (!sh) return '';
    const a = endpoint(sh, 0), b = endpoint(sh, 1);
    const multi = sh.pts.length > 2;
    const head = rp ? rp.rows : '';
    const interim = () => (rp ? rp.interim() + rp.note : '');

    if (cur.status === 'loading') {
      return `${rlEndsBareHtml(a, b)}${head}${interim()}<p class="filter-note">Sampling terrain along ${fmtKm(MapDraw.lineKm(sh.pts))} of path…</p>`;
    }
    if (cur.status === 'failed') {
      return `${rlEndsBareHtml(a, b)}${head}${interim()}
        <div class="path-fail">
          <strong>Terrain data unavailable.</strong>
          <span class="small">${esc(cur.error)}</span>
          <span class="small">No profile is drawn rather than a flat one — flat ground would read as a clear path.</span>
          <button onclick="PathProfile.refresh()">Try again</button>
        </div>`;
    }
    if (cur.status !== 'ready' || !cur.prof) return rlEndsBareHtml(a, b) + head + interim();

    const prof = cur.prof;
    const warn = prof.partial ? `
      <p class="path-warn small">${prof.missing} of ${prof.terrain_m.length} samples had no tile —
        the profile is drawn with gaps rather than guessed through them.</p>` : '';

    // A dog-leg is a distance profile and nothing more. Drawing a line of sight
    // end to end across a corner would be describing a radio path that isn't
    // the one drawn.
    if (multi) {
      const an = pathAnalyse(prof, { elevA: a.elev, elevB: b.elev, aglA: 0, aglB: 0, ...coverFor() });
      const legs = `
        <p class="path-warn small">This line has ${sh.pts.length - 1} legs, so it is a
          <strong>distance profile only</strong> — no line of sight and no Fresnel zone.
          A dog-leg is not a radio path. Draw a two-point line to analyse a hop.</p>
        ${warn}`;
      // Where each corner of the drawn line falls along the profile, for
      // the pins chartSvg stands on the ground there.
      if (an.ok) prof.corners = pathCorners(sh.pts, an.D);
      if (an.ok) shown = { an, prof, a, b, flat: true, sig: null, warn: legs, datum: '' };
      return `${head}${legs}
        ${an.ok ? chartHere() : `<p class="filter-note">${esc(an.error)}</p>`}
        ${rlEndsBareHtml(a, b)}`;
    }

    const an = pathAnalyse(prof, mainOpts(a, b));
    if (!an.ok) return `${rlEndsBareHtml(a, b)}${head}${interim()}<p class="filter-note">${esc(an.error)}</p>`;

    const lifted = [[an.liftA_m, a], [an.liftB_m, b]].filter(([m]) => m > 0.5)
      .map(([m, e]) => `${esc(e.name)} ${m.toFixed(1)} m`);
    const datumText = (a.elev != null || b.elev != null) ? `
      <p class="filter-hint">Ends use the station's surveyed <code>elevation_ahd</code> (AHD), or the
        5 m LiDAR (also AHD) where it is on; the ground between comes from tiles referenced to the EGM96
        geoid. They are not the same datum: across Australia a height on AHD reads 2.1 m less to 0.6 m
        more than the same point's on EGM96 — inside the tiles' own error, but there. The radio link
        names each end's datum. Treat every height here as indicative.${lifted.length ? ` Where a survey is below
        the tile under it, the end is stood on the tile instead (${lifted.join(', ')} higher) — the
        tiles round it are a surface, and an antenna below it would start the path in a pit.` : ''}</p>` : `
      <p class="filter-hint">All heights are sampled from tiles (EGM96 geoid, not AHD), or the 5 m
        LiDAR (AHD) where it is on — neither end is snapped to a station with a surveyed elevation.</p>`;
    const datum = pathMoreHtml('path-heights', 'About the heights — survey and terrain datums', datumText);

    shown = { an, prof, a, b, flat: false, sig: signalIn(an, a, b), warn, datum };
    shown.rep = reportOf();
    // The top of the card is the radio link, laid out as Radio Mobile's
    // window (rlWindowHtml); everything else the card says about the path is
    // under it, its explaining open (pathMoreHtml) until somebody shuts it.
    return `
      ${shown.rep ? rlWindowHtml(shown.rep) : `${warn}${chartHere()}`}
      <section class="rl-more" aria-labelledby="rl-more-h">
        <h4 class="rl-more-h" id="rl-more-h">More about this path</h4>
      ${head}
      ${readoutHtml(an, a, b, !rp)}
      ${shown.rlAfter || ''}
      ${rp ? rp.note : ''}
      ${endsFormHtml(a, b, an)}
      ${datum}
      ${elvisHtml(an)}
      <div class="path-actions">
        <!-- Which end is A decides the chart's direction, the transmitter the
             fade margin is priced from, the A→B / B→A order of the angles, and
             the budget's transmitter; this swaps them without redrawing the
             line (MapDraw.flipLine). -->
        <button id="path-flip" onclick="PathProfile.flip()"
                aria-label="Flip direction: make ${escAttr(b.name)} end A and ${escAttr(a.name)} end B"
                title="Turn the line round — ${escAttr(b.name)} becomes A, ${escAttr(a.name)} becomes B">⇄ Flip direction</button>
        <button onclick="LinkBudget.fromProfile()">Link budget for this path →</button>
        <button onclick="PathProfile.askElvis()"
                ${cur.elvisStatus === 'loading' ? 'disabled' : ''}
                title="Re-sample this path against the best elevation model Geoscience Australia holds — 1 m LiDAR over most of settled Queensland. One path at a time; about twenty seconds.">${
          cur.elvisStatus === 'loading' ? 'Asking Elvis…'
          : cur.elvisStatus === 'ready' ? 'Check again with Elvis'
          : 'Check this path against 1 m data'}</button>
      </div>
      </section>`;
  }

  // ── 〽️ the radio link, at the top of the card ────────────────────────────
  // Whoever checks a path here has Radio Mobile's Radio Link window in their
  // head, if not open beside them — so the top of the card is laid out the
  // way 🗒️ Copy like RM lays its picture out, which is that window's: the
  // path and its fade margin in a band, three rows of five figures, the
  // chart, the transmitter and the receiver side by side under their signal
  // meters, and the net, the frequency and the model's settings at the foot.
  // Drawn in the page rather than as a picture, so it reflows with the pane:
  // the cells of a row wrap under each other when there is no room for five,
  // and the receiver goes under the transmitter when there is no room for two
  // side by side. Everything else the card says is under it (bodyHtml).
  //
  // Each end's name has the link budget's own search box under it
  // (LinkBudget.findHtml — the same box, the same matcher, the same arming),
  // so another station is picked where its name is: two ends picked there
  // draw the line, and the card follows it.

  // The words the window uses, and what each means here — one list for the
  // hover and for the fold under the window that a finger can read. Radio
  // Mobile's words, kept as Radio Mobile writes them.
  function rlWords() {
    return [
      ...summaryWords(),
      ['Azimuth', 'The compass bearing from A to B, in degrees clockwise from true north.'],
      ['Elev. angle', 'How far above or below level A has to look to see B, allowing for the curve of the earth.'],
      ['Obstruction at', 'How far from A the worst point on the path is: where the ground or cover comes closest to the line between the antennas.'],
      ['Free space', 'What the distance alone costs, with nothing in the way.'],
      ['Path loss', 'Everything the path costs between the two antennas: free space, the ground, the statistics and Flood-Net’s own ✦ terms.'],
      ['Rx level', 'The signal arriving at the receiver, after its antenna and cable — in dBm, and as the voltage it puts across 50 Ω.'],
      ['Mode', 'How Longley–Rice reckons the signal gets there: line of sight, diffraction (bending over the ground) or troposcatter.'],
      ['Climate', 'Longley–Rice’s radio climate, which sets how much the signal wanders over time.'],
      ['Variability', 'Which kind of reliability the statistics are worked for: Spot is one message at one time and place.'],
      ['Time / locations / situations', 'The share of time, of places and of situations the figure is held to hold for.'],
      ['Refractivity', 'How much the air bends radio waves over the curve of the earth (N-units); 301 is the usual figure.'],
      ['Conductivity', 'How well the ground conducts, in siemens per metre — it matters for the ground reflection.'],
      ['Permittivity', 'The ground’s relative permittivity — with the conductivity, what the ground does to a signal reflected off it.'],
      ['Terrain', 'The elevation data the profile is drawn from, and how far apart its points are.'],
      ['Required E field', 'The weakest field strength in the air the receiver can use, with its antenna and cable.'],
      ['Rx sensitivity', 'The weakest signal the receiver can decode: the threshold the fade margin is measured from.'],
      ['Radiated power', 'The power the antenna sends out: EIRP against an antenna that radiates equally every way, ERP against a dipole (2.15 dB less).'],
    ];
  }

  // The window's heading: which path, and its answer. The <summary> of the
  // card, so a click on it folds the card as the heading always did; the
  // card's title (#path-card-title, which focus announces) is the small
  // capitals over the path's two ends.
  function bandHtml(sh, rp) {
    const rep = shown && !shown.flat ? shown.rep : null;
    const a = endpoint(sh, 0), b = endpoint(sh, 1);
    const fig = rep && rep.margin != null ? `${signed(rep.margin, 1)} dB` : '—';
    const band = rep && rep.band;
    return `
      <summary class="rl-band">
        <div class="rl-band-l">
          <h3 id="path-card-title" class="rl-kick">${rp ? esc(rp.title) : 'Elevation profile'}</h3>
          <span class="rl-band-path">${esc(a.name)} → ${esc(b.name)}</span>
          <span class="rl-band-sub">${esc(MapDraw.measure(sh))}${rep ? ` · ${rep.an.fMhz.toFixed(3)} MHz · Flood-Net, ${esc(rep.stamp)}` : ''}</span>
        </div>
        <div class="rl-band-r">
          <span class="rl-kick">${termHtml('Fade margin', pathMarginMeaning())}</span>
          <b class="rl-band-fm">${esc(fig)}</b>
          ${band ? `<span class="rl-chip tone-${band.cls}">${esc(band.label)}</span>` : ''}
        </div>
      </summary>`;
  }

  // An end's search box, from the link budget, in a host of its own: the
  // budget repaints the host's insides (its syncFinds), this card's repaint
  // carries the host across whole (rerender).
  function findHostHtml(which) {
    return typeof LinkBudget !== 'undefined' && LinkBudget.findHtml
      ? `<div class="rl-find" data-lb-find="${which}">${LinkBudget.findHtml(which)}</div>` : '';
  }

  // A signal meter: Radio Mobile's thirteen segments, S1 to S9 in green and
  // +10 to +40 over it in red, as many lit as the signal reaches.
  function rlMeterHtml(m) {
    const segs = Array.from({ length: S_SEGMENTS }, (_, i) =>
      `<i class="${i >= 9 ? 'is-over' : ''}${m && i < m.lit ? ' is-lit' : ''}"></i>`).join('');
    return `<span class="rl-meter" role="img" aria-label="Signal meter: ${escAttr(m ? m.label : 'no reading')}">${segs}</span>`;
  }

  // The two ends with nothing worked out yet — the ground on its way, a
  // dog-leg, no line at all: the names and the boxes to pick another, so a
  // station can be picked whatever the card is waiting on.
  function rlEndsBareHtml(a, b) {
    const end = (which, tag, e) => `
      <section class="rl-end" aria-label="${tag === 'TX' ? 'Transmitter' : 'Receiver'} — end ${which.toUpperCase()}">
        <div class="rl-end-head"><span class="rl-kick">${tag}</span> <b class="rl-end-name${e.name && e.name !== 'not set' ? ' is-set' : ''}">${esc(e.name)}</b></div>
        ${findHostHtml(which)}
      </section>`;
    return `<div class="rl-win rl-win-bare"><div class="rl-ends">${end('a', 'TX', a)}${end('b', 'RX', b)}</div></div>`;
  }

  // ── a figure of your own, from the window ──
  // Every row of TX and RX the fade margin is worked from is a button: press
  // it and a box comes up over the card with that end's figures in it, the
  // one pressed under the caret. What is typed goes where the boxes under
  // "More about this path" and the link budget's put it — the site's own
  // overrides in state.radio (writeRadio) — so it is the figure every card
  // prices that station at, for the session, and blanking a box, or "Back to
  // its own figures", gives the station's radio system back. The rows worked
  // out from others (Radiated power, Required E field) open the box on the
  // figure that moves them, and the system's name on a list of the other
  // systems, to start from one. A point on the ground has no radio, so only
  // its antenna height is offered. The frequency in the foot is a button too.

  // The window's row → the figure it opens on.
  const RL_EDIT = {
    'Tx power': 'tx_w', 'Line loss': 'loss_db', 'Antenna gain': 'gain_dbi', 'Antenna height': 'agl_m',
    'Rx sensitivity': 'rx_dbm', 'Radiated power': 'tx_w', 'Required E field': 'rx_dbm',
    'Tx system name': 'sys', 'Rx system name': 'sys',
  };
  // What each end's box offers: the figures the window shows at that end. The
  // margin is A → B, so A's receiver and B's transmitter move nothing here
  // (⇄ Flip direction swaps the two).
  const RL_FIELDS = { A: ['tx_w', 'loss_db', 'gain_dbi', 'agl_m'], B: ['gain_dbi', 'loss_db', 'rx_dbm', 'agl_m'] };
  const RL_FIELD = {
    tx_w:     { label: 'TX power', unit: 'W', step: '0.1', min: '0.001' },
    loss_db:  { label: 'Line loss', unit: 'dB', step: '0.1', min: '0' },
    gain_dbi: { label: 'Antenna gain', unit: 'dBi', step: '0.05' },
    rx_dbm:   { label: 'Rx sensitivity', unit: 'dBm', step: '0.5', max: '0' },
    agl_m:    { label: 'Antenna height', unit: 'm AGL', step: '0.5', min: '0' },
  };
  const RL_WHY = {
    'Radiated power': 'Worked out from the TX power, the line loss and the antenna gain — press to change those',
    'Required E field': 'Worked out from the Rx sensitivity, the antenna gain and the line loss — press to change those',
    'Tx system name': 'Start from another radio system\'s figures, or type your own',
    'Rx system name': 'Start from another radio system\'s figures, or type your own',
  };

  function rlEditable(e, k) { return !!k && (k === 'agl_m' || e.hasRadio); }

  // A figure as a box shows it: no float dust (0.1 + 0.2), nothing for none.
  const rlNum = v => (v == null || !isFinite(v) ? '' : String(+Number(v).toFixed(4)));

  function rlEndOf(which) {
    const sh = target();
    return sh ? endpoint(sh, which === 'B' ? 1 : 0) : null;
  }

  // What the box's figures would make of the rows worked out from them.
  function rlPreview(which, v, fMhz) {
    const has = (...xs) => xs.every(x => x != null && isFinite(x));
    if (which === 'A') {
      const tx = v.tx_w > 0 ? wattsToDbm(v.tx_w) : null;
      if (!has(tx, v.gain_dbi, v.loss_db)) return 'Radiated power: — (it needs the TX power, line loss and antenna gain)';
      const eirp = tx + v.gain_dbi - v.loss_db;
      return `Radiated power: EIRP ${fmtW(wattsOf(eirp))} · ERP ${fmtW(wattsOf(eirp - LB_DIPOLE_DBI))}`;
    }
    if (!has(v.rx_dbm, v.gain_dbi, v.loss_db)) return 'Required E field: — (it needs the Rx sensitivity, antenna gain and line loss)';
    return `Rx sensitivity ${uvOf(v.rx_dbm)} · Required E field ${fx(eFieldOf(v.rx_dbm - v.gain_dbi + v.loss_db, fMhz), 1, 'dBµV/m')}`;
  }

  function editEnd(which, focusK) {
    const e = rlEndOf(which);
    if (!e) return;
    const fields = e.hasRadio ? RL_FIELDS[which] : ['agl_m'];
    const fMhz = shown && shown.rep ? shown.rep.an.fMhz : radioFreq(e.station, null);
    const own = k => (e.def[k] == null ? 'none on file' : `${rlNum(e.def[k])} ${RL_FIELD[k].unit}`);
    const from = e.placed ? `the radio ${e.placed.by || 'a finder'} proposed${e.placed.sysName ? `, ${e.placed.sysName}` : ''}`
      : e.isStation ? (e.sys ? `its own, ${e.sys.name}` : 'none on file') : 'a field station\'s, assumed for a point on the ground';
    const box = k => {
      const F = RL_FIELD[k];
      return `
        <label class="rl-e-field">
          <span>${esc(F.label)}</span>
          <input type="number" id="rl-e-${k}" data-k="${k}" step="${F.step}"${F.min ? ` min="${F.min}"` : ''}${F.max ? ` max="${F.max}"` : ''}
                 value="${rlNum(radioVal(e.key, e.def, k))}" placeholder="${escAttr(rlNum(e.def[k]) || 'not set')}">
          <b class="rl-e-unit">${esc(F.unit)}</b>
          <span class="rl-e-own">${radioIsOver(e.key, k) ? '✎ yours · ' : ''}${esc(e.placed ? 'proposed' : e.isStation && e.sys ? 'its own' : 'default')}: ${esc(own(k))}</span>
        </label>`;
    };
    const systems = e.hasRadio ? ((state.data && state.data.rm_systems) || []) : [];
    const pick = systems.length ? `
        <label class="rl-e-field rl-e-sys">
          <span>Start from</span>
          <select id="rl-e-sys">
            <option value="">The figures below</option>
            ${systems.map(r => `<option value="${esc(String(r.id))}">${esc(r.name)}${e.sys && r.id === e.sys.id ? ' — its own' : ''}</option>`).join('')}
          </select>
        </label>` : '';
    Modal.ask({
      title: `${which === 'A' ? 'TX' : 'RX'} — ${e.name}`,
      role: 'dialog',
      describedBy: 'rl-e-desc',
      html: `
        <p id="rl-e-desc" class="ask-text">${e.hasRadio
          ? `Type your own figures over ${esc(e.name)}'s (${esc(from)}). Leave a box blank for its own figure.`
          : 'A point on the ground has no radio, so its antenna height is the one figure to set. Leave it blank for the default.'}</p>
        <form class="ask-form rl-e-form" novalidate>
          ${pick}
          ${fields.map(box).join('')}
          <p class="small rl-e-preview" id="rl-e-preview" aria-live="polite"></p>
          <p class="small txt-bad" id="rl-e-err" role="alert" hidden></p>
          <p class="filter-hint">For this session, and shared: the link budget and every path with ${esc(e.name)} at either end
            price from the same figures. Nothing is saved to the station's record.</p>
          <div class="modal-foot">
            <button type="button" data-ask="own"${fields.some(k => radioIsOver(e.key, k)) ? '' : ' disabled'}>Back to its own figures</button>
            <button type="button" data-ask="no">Cancel</button>
            <button type="submit" class="primary">Use these figures</button>
          </div>
        </form>`,
      focus: focusK === 'sys' ? '#rl-e-sys' : `#rl-e-${fields.includes(focusK) ? focusK : fields[0]}`,
      wire: (card, answer) => {
        const input = k => card.querySelector(`#rl-e-${k}`);
        const read = () => Object.fromEntries(fields.map(k => {
          const s = input(k).value.trim();
          return [k, s === '' ? e.def[k] : Number(s)];
        }));
        const preview = () => {
          const p = card.querySelector('#rl-e-preview');
          if (p) p.textContent = e.hasRadio ? rlPreview(which, read(), fMhz) : '';
        };
        preview();
        card.querySelectorAll('input[data-k]').forEach(i => i.addEventListener('input', preview));
        const sel = card.querySelector('#rl-e-sys');
        if (sel) {
          sel.addEventListener('change', () => {
            const sys = systems.find(r => String(r.id) === sel.value);
            if (!sys) return;
            const vals = { tx_w: sys.tx_power_w, loss_db: sys.line_loss_db, gain_dbi: sys.antenna_gain_dbi,
                           rx_dbm: sys.rx_threshold_dbm, agl_m: stationAntenna(e.station, sys).agl };
            for (const k of fields) input(k).value = rlNum(vals[k]);
            preview();
          });
        }
        card.querySelector('[data-ask="no"]').addEventListener('click', () => answer(undefined));
        card.querySelector('[data-ask="own"]').addEventListener('click', () => answer({ own: true }));
        card.querySelector('form').addEventListener('submit', ev => {
          ev.preventDefault();
          const out = {}, bad = [];
          for (const k of fields) {
            const s = input(k).value.trim();
            const n = s === '' ? null : Number(s);
            if (n != null && !isFinite(n)) bad.push(`${RL_FIELD[k].label} is not a number.`);
            else if (k === 'tx_w' && n != null && !(n > 0)) bad.push('TX power has to be more than 0 W.');
            else if (k === 'agl_m' && n != null && n < 0) bad.push('Antenna height cannot be below the ground.');
            else out[k] = n;
          }
          const err = card.querySelector('#rl-e-err');
          if (bad.length) { err.textContent = bad.join(' '); err.hidden = false; return; }
          answer({ vals: out });
        });
      },
      // Told once focus is back on the row that opened it, so the repaint
      // after the write puts it back there (rerender, by the row's id).
      done: v => {
        if (!v) return;
        const o = radioOver(e.key);
        for (const k of fields) {
          const n = v.own ? null : v.vals[k];
          // The station's own figure typed back in is the station's own, not
          // an override of it: no ✎ for a figure nobody changed.
          if (n == null || (e.def[k] != null && Math.abs(n - e.def[k]) < 1e-9)) delete o[k]; else o[k] = n;
        }
        radioChanged();
        // The page's announcer — this file's own announce() is the profile's
        // news to the other cards.
        if (typeof window.announce === 'function') window.announce(v.own ? `${e.name} is back on its own figures.` : `${e.name}'s figures changed.`);
      },
    });
  }

  // The frequency in the foot: one for every card, as the box under "More
  // about this path" sets it (setFreq). Blank, or "Back to the default", is
  // the repeater on either end, else the network's band.
  function editFreq() {
    const sh = target();
    if (!sh) return;
    const a = endpoint(sh, 0), b = endpoint(sh, 1);
    const rep = [a.station, b.station].map(st => st && st.repeater && st.repeater.rx_mhz > 0 ? st.repeater.rx_mhz : null).find(Boolean);
    const def = rep || PATH_DEFAULT_MHZ;
    const now = state.radio.freqMhz > 0 ? state.radio.freqMhz : def;
    Modal.ask({
      title: 'Frequency',
      role: 'dialog',
      describedBy: 'rl-e-desc',
      html: `
        <p id="rl-e-desc" class="ask-text">The frequency every card prices this path at. Leave it blank for the default:
          ${esc(rlNum(def))} MHz, ${rep ? 'the repeater\'s channel' : 'the network\'s band'}.</p>
        <form class="ask-form rl-e-form" novalidate>
          <label class="rl-e-field">
            <span>Frequency</span>
            <input type="number" id="rl-e-freq" step="0.0125" min="1" value="${rlNum(now)}" placeholder="${escAttr(rlNum(def))}">
            <b class="rl-e-unit">MHz</b>
          </label>
          <p class="small txt-bad" id="rl-e-err" role="alert" hidden></p>
          <p class="filter-hint">For this session, and shared with the link budget.</p>
          <div class="modal-foot">
            <button type="button" data-ask="own"${state.radio.freqMhz != null ? '' : ' disabled'}>Back to the default</button>
            <button type="button" data-ask="no">Cancel</button>
            <button type="submit" class="primary">Use this frequency</button>
          </div>
        </form>`,
      focus: '#rl-e-freq',
      wire: (card, answer) => {
        card.querySelector('[data-ask="no"]').addEventListener('click', () => answer(undefined));
        card.querySelector('[data-ask="own"]').addEventListener('click', () => answer({ v: '' }));
        card.querySelector('form').addEventListener('submit', ev => {
          ev.preventDefault();
          const s = card.querySelector('#rl-e-freq').value.trim();
          if (s !== '' && !(Number(s) > 0)) {
            const err = card.querySelector('#rl-e-err');
            err.textContent = 'The frequency has to be a number of MHz above 0.';
            err.hidden = false;
            return;
          }
          answer({ v: s !== '' && Math.abs(Number(s) - def) < 1e-9 ? '' : s });
        });
      },
      done: v => { if (v) PathProfile.setFreq(v.v); },
    });
  }

  function rlWindowHtml(rep) {
    askGeoid(rep.an);
    const S = compactOf(rep);
    const words = new Map(rlWords());
    const mean = k => words.get(k) || '';
    const cell = c => {
      const tone = c.tone && (c.hot || c.tone !== 'ok') ? ` tone-${c.tone}` : '';
      // A model warning is said on the cell itself, as Radio Mobile's (3) is;
      // the other notes are the cell's title.
      const warn = /^⚠/.test(c.n) ? c.n : '';
      return `
          <div class="rl-cell${c.hot ? ' is-hot' : ''}${tone}"${c.n && !warn ? ` title="${escAttr(c.n)}"` : ''}>
            <span class="rl-k">${termHtml(c.k, mean(c.k))}${c.flag
              ? ` <b class="rl-flag term" title="${escAttr(mean('✦'))}">${c.flag}</b>` : ''}</span>
            <b class="rl-v">${esc(c.v)}</b>
            ${warn ? `<span class="rl-cell-warn txt-warn">${esc(warn)}</span>` : ''}
          </div>`;
    };
    const grid = `<div class="rl-grid" data-tour="path-rl-figures">${
      S.grid.map(r => `<div class="rl-row">${r.map(cell).join('')}</div>`).join('')}</div>`;
    // A row that opens the box (editEnd) is a button in its figure's place,
    // and the whole row takes the press: a label is as likely to be aimed at.
    const row = (W, E) => ([k, v1, v2, v2Means]) => {
      const f = rlEditable(E, RL_EDIT[k]) ? RL_EDIT[k] : null;
      const id = `rl-edit-${W}-${k.toLowerCase().replace(/[^a-z]+/g, '-')}`;
      const tip = RL_WHY[k] || `Type your own ${f ? RL_FIELD[f].label : k} for ${E.name} — for this card, the link budget and every path with it`;
      const val = f ? `<button type="button" class="rl-edit" id="${id}" title="${escAttr(tip)}">${esc(v1)}</button>` : esc(v1);
      return `
          <div${f ? ` class="is-edit" onclick="PathProfile.editEnd('${W}', '${f}')"` : ''}><dt>${termHtml(k, mean(k))}</dt><dd>${val}</dd>${
            v2 ? `<dd class="rl-v2">${termHtml(v2, v2Means)}</dd>` : ''}</div>`;
    };
    const end = (which, tag, P) => `
      <section class="rl-end" aria-label="${tag === 'TX' ? 'Transmitter' : 'Receiver'} — end ${which.toUpperCase()}">
        <div class="rl-end-head">
          <span class="rl-kick">${tag}</span>
          <b class="rl-end-name is-set">${esc(P.name)}</b>
          <span class="rl-end-role">${esc(P.role)}</span>
          <b class="rl-end-s" title="${escAttr(P.meterNote)}">${esc(P.meter ? P.meter.label : '—')}</b>
        </div>
        ${rlMeterHtml(P.meter)}
        ${findHostHtml(which)}
        <dl class="rl-end-rows">${P.rows.map(row(which.toUpperCase(), which === 'a' ? rep.a : rep.b)).join('')}
        </dl>
      </section>`;
    const rmLine = S.rm == null ? ''
      : S.own > 0.05
        ? `Radio Mobile has no ✦ terms (${S.own.toFixed(1)} dB here), so its <b>Rx relative</b> should read about <b>${signed(S.rm, 1)} dB</b>.`
        : `Radio Mobile runs the same Longley–Rice: its <b>Rx relative</b> should read about <b>${signed(S.rm, 1)} dB</b>.`;
    const foot = `
      <div class="rl-foot">
        <p class="rl-netfreq">
          <span><span class="rl-kick">Net</span> <b>${esc(S.net)}</b></span>
          <span><span class="rl-kick">Frequency</span> <button type="button" class="rl-edit" id="rl-edit-freq" onclick="PathProfile.editFreq()"
            title="Type your own frequency — for this card and the link budget">${esc(S.freq[0])}</button> <span class="rl-faint">${esc(S.freq[1])}</span></span>
        </p>
        <p class="rl-settings">${S.settings.map(([k, v]) =>
          `<span>${termHtml(k, mean(k))} <b>${esc(v)}</b></span>`).join(' · ')}</p>
        <p class="rl-rm">${rmLine} ${S.marks.map(m => esc(m.replace(/[.\s]*$/, '.'))).join(' ')} ✦ Flood-Net only. Indicative only.</p>
        <p class="rl-heights">${S.heights.map(r => {
          const t = r.term ? termHtml(r.t, DATUM_MEANS[r.term]) : esc(r.t);
          return r.b ? `<b>${t}</b>` : t;
        }).join('')}</p>
      </div>`;
    const chart = chartHere(true);
    // What goes under the window, in the card's "More about this path": the
    // chart's notes and the key to the window's words.
    shown.rlAfter = `${keptNotes}${pathMoreHtml('rl-words', 'What the words in the radio link mean',
      `<dl class="path-words">${rlWords().map(([t, m]) => `<dt>${esc(t)}</dt><dd>${esc(m)}</dd>`).join('')}</dl>`)}`;
    return `
      <div class="rl-win" data-tour="path-rl">
        ${grid}
        ${shown.warn}
        ${chart}
        <div class="rl-ends">${end('a', 'TX', S.tx)}${end('b', 'RX', S.rx)}</div>
        <p class="rl-edit-hint">✎ Press a figure in TX or RX, or the frequency, to type your own.</p>
        ${foot}
      </div>`;
  }

  // ── the copy bar, over the pane ──
  // The two copies and the chart's own, in a bar of their own at the head of
  // the path tools — kept at the top of the side panel's pane as it scrolls
  // (styles.css), so a copy is one press from anywhere in a long card. They
  // hand the path on to somebody else: 🗒️ Copy like RM is the radio link
  // above as one picture, which lands as it looks anywhere it is pasted, and
  // 📄 Copy for a report the same window as a document with every figure
  // behind the margin under it and how Flood-Net works it out.
  function toolbarHtml() {
    return `
      <div class="path-copy path-toolbar" id="path-toolbar" role="toolbar" aria-label="Start a new radio link, or copy this one">
        <button type="button" id="path-start-new" onclick="PathProfile.startNew()"
                title="Start a new radio link from nothing: the path, both ends, the frequency, every figure typed at either end and the propagation settings all go back to how they start. Your other drawings (pins, circles, text) stay on the map">🆕 Start new</button>
        <button type="button" id="path-copy-compact" onclick="PathProfile.copyCompact()" disabled
                title="Copy the radio link as one picture laid out like Radio Mobile's Radio Link window — its figures in its places, a short chart, the transmitter and the receiver side by side, the settings and what Radio Mobile's Rx relative should read. A picture keeps its layout wherever it is pasted: Teams, Word, an email">🗒️ Copy like RM</button>
        <button type="button" id="path-copy-brief" onclick="PathProfile.copySummary()" disabled
                title="Copy the radio link as a document for Word or an email — the Radio Link window with its chart, then every figure behind the fade margin: the two ends, the path, the model and its settings, the budget term by term, what this models next to Radio Mobile and what the words mean">📄 Copy for a report</button>
        <span class="small path-toolbar-chart">Chart:
          <button type="button" class="lb-link" id="path-copy-chart" onclick="PathProfile.copyChart()" disabled>copy</button> ·
          <button type="button" class="lb-link" id="path-save-chart" onclick="PathProfile.downloadChart()" disabled>save as PNG</button></span>
      </div>`;
  }

  // ── 🆕 Start new ──
  // The radio link back to how it starts, for a fresh model: no path on the
  // card (every drawn line goes — the card profiles the last line drawn when
  // none is selected, so leaving one would just bring it back), both ends
  // empty, and the what-ifs in state.radio and the link budget's propagation
  // settings back to the network's own. All of it is held for the session
  // only — nothing in the address or in storage — so a reload cannot bring
  // the old link back; the cover and signal switches are standing choices,
  // remembered on purpose, and stay. Pins, circles and text are left: they
  // are not the link. One drawn line and nothing typed goes without a
  // question, as MapDraw.clearAll does (one click to draw again); more than
  // that asks first, because there is no undo.
  function startWork() {
    const lines = state.draw.shapes.filter(s => s.kind === 'line').length;
    const typed = state.radio.freqMhz != null
      || Object.values(state.radio.ends || {}).some(o => o && Object.keys(o).some(k => o[k] != null))
      || Object.keys(state.radio.placed || {}).length > 0;
    const D = RM_NET_DEFAULTS, F = FN_MODEL_DEFAULTS, p = state.link.prop;
    const set = p.climate !== D.Climate || p.N0 !== D.Refractivity || p.epsilon !== D.Permittivity
      || p.sigma !== D.Conductivity || p.pol !== D.Polarization || p.mdvar !== D['Stat. mode']
      || p.time !== D['%Time'] || p.location !== D['%Location'] || p.situation !== D['%Situation']
      || p.model !== F.model || p.ground !== F.ground || p.allowance !== F.allowance || p.mastAgl !== F.mastAgl;
    const ends = !!(state.link.a || state.link.b);
    return { lines, typed, set, ends, any: lines > 0 || typed || set || ends };
  }

  async function startNew() {
    const w = startWork();
    if (!w.any) { Toast.show('Already a fresh start: no path, nothing typed.'); return; }
    if (w.lines > 1 || w.typed || w.set) {
      const lost = [
        w.lines ? (w.lines === 1 ? 'the line on the map' : `all ${w.lines} lines on the map`) : '',
        w.typed ? 'the figures and frequency you typed' : '',
        w.set ? 'the propagation settings you changed' : '',
      ].filter(Boolean);
      const list = lost.length > 1 ? `${lost.slice(0, -1).join(', ')} and ${lost[lost.length - 1]}` : lost[0];
      if (!(await confirmDialog({
        title: 'Start a new radio link?',
        message: `This clears ${list}. It cannot be undone. Pins, circles and text stay.`,
        confirm: 'Start new', danger: true }))) return;
    }
    if (full && typeof Modal !== 'undefined') Modal.close();
    if (state.draw.tool === 'line') MapDraw.setTool('');
    MapBackbone.closeCard(false);
    const sel = state.draw.shapes.find(s => s.id === state.draw.selectedId);
    state.draw.shapes = state.draw.shapes.filter(s => s.kind !== 'line');
    if (sel && sel.kind === 'line') state.draw.selectedId = null;
    state.radio.freqMhz = null;
    state.radio.ends = {};
    state.radio.placed = {};
    LinkBudget.setPicking(false);
    LinkBudget.reset();
    LinkBudget.resetProp();
    MapDraw.render();
    MapDraw.rerenderPanel();
    radioChanged();
    Toast.show('New radio link: find a station at each end, draw a line, or click a radio path.', { kind: 'done' });
    // The button stays where it was, so focus does too; the card under it says
    // how to start.
  }

  // Each press is there only while there is a one-hop profile to copy.
  function syncToolbar() {
    const ready = !!(shown && !shown.flat);
    for (const id of ['path-copy-compact', 'path-copy-brief', 'path-copy-chart', 'path-save-chart']) {
      const b = document.getElementById(id);
      if (b) b.disabled = !ready;
    }
  }

  // ── full screen ──
  // The chart on the card is drawn at the width its column gives it (fitCard)
  // — in the side panel about half of the window's, which puts the ridges of a
  // 13 km path a few pixels apart. A click on it, or ⛶ in its key, draws it again at the window's own
  // size, in Modal's shell (Escape, the Tab walls and focus handed back are
  // Modal's): the readout over it, the key and the notes under it — everything
  // the card says about this path but the form that changes it.
  //
  // One chart at a time. Its parts are found by id — the cursor, the signal's
  // layers, the gradient its signal is painted with — so while it is full screen
  // the card says where it went rather than drawing a second. Every repaint of
  // the card repaints this too (rerender), so the ground or the cover landing,
  // a flip or another line selected shows up in either place.

  // `apart` keeps the chart's notes back for the caller (chartNotes).
  function chartHere(apart = false) {
    keptNotes = '';
    if (full) {
      return `<p class="filter-note path-full-away">The chart is open full screen.
        <button type="button" class="lb-link" onclick="Modal.close()">Bring it back here</button></p>`;
    }
    notesApart = apart;
    try { return chartSvg(shown.an, shown.prof, shown.flat, shown.sig); } finally { notesApart = false; }
  }

  // The plot's size: the width of its box, and the height the window has left
  // under the readout for it and a line or two of key — never taller than 0.6
  // of its width, or a phone held upright would get a tall thin strip of sky.
  function fullSize(slot) {
    const W = Math.max(620, Math.floor(slot.clientWidth || 920));
    // Where the box starts with nothing scrolled: the body scrolls on a wide
    // screen, the overlay on a phone.
    const body = slot.closest('.modal-body'), over = slot.closest('.modal-overlay');
    const top = slot.getBoundingClientRect().top + (body ? body.scrollTop : 0) + (over ? over.scrollTop : 0);
    const room = window.innerHeight - top - 96;
    return { W, H: Math.round(Math.max(300, Math.min(room, W * 0.6))) };
  }

  function fullPaint() {
    const host = document.getElementById('path-full');
    if (!host) return;
    const sh = target();
    if (!sh) { Modal.close(); return; }      // the line went, and its picture with it
    const s = shown;
    const title = document.getElementById('app-modal-title');
    if (title) title.textContent = s ? `Elevation profile — ${s.a.name} → ${s.b.name}` : 'Elevation profile';
    // Focus goes back to the control it was on, as it does on the card.
    const f = document.activeElement;
    const back = f && host.contains(f) && f.id ? f.id : '';
    if (!s) {
      host.innerHTML = `<p class="filter-note">${cur.status === 'loading'
        ? `Sampling terrain along ${fmtKm(MapDraw.lineKm(sh.pts))} of path…`
        : cur.status === 'failed' ? `Terrain data unavailable — ${esc(cur.error)}`
        : 'No profile to draw for this line.'}</p>
        <div class="path-actions">
          <button type="button" id="path-full-card" onclick="PathProfile.toCard()">Open in 〽️ Path tools →</button>
          <button type="button" onclick="Modal.close()">Close</button>
        </div>`;
    } else {
      host.innerHTML = `
        <p class="small path-full-sub">${esc(MapDraw.measure(sh))} ·
          <button type="button" class="lb-link" id="path-full-card" onclick="PathProfile.toCard()"
                  title="Close this window and open this path on the Elevation profile card, in 〽️ Path tools — its radios, antenna heights, link budget and report are there">Open in 〽️ Path tools →</button></p>
        ${s.flat ? s.warn : readoutHtml(s.an, s.a, s.b) + s.warn}
        <div class="path-full-chart" id="path-full-chart"></div>
        ${s.flat ? '' : `<p class="small path-cover-note">${coverStatusHtml(s.an)}</p>${s.datum}${elvisHtml(s.an)}`}
        <div class="path-actions">
          ${s.flat ? '' : `<button type="button" id="path-full-flip" onclick="PathProfile.flip()"
                  aria-label="Flip direction: make ${escAttr(s.b.name)} end A and ${escAttr(s.a.name)} end B"
                  title="Turn the line round — ${escAttr(s.b.name)} becomes A, ${escAttr(s.a.name)} becomes B">⇄ Flip direction</button>`}
          <button type="button" onclick="PathProfile.toCard()">Open in 〽️ Path tools →</button>
          <button type="button" onclick="Modal.close()">Close</button>
        </div>`;
      const slot = document.getElementById('path-full-chart');
      slot.innerHTML = chartSvg(s.an, s.prof, s.flat, s.sig, fullSize(slot));
    }
    if (back) {
      const to = document.getElementById(back) || host.closest('.modal-card');
      if (to) to.focus({ preventScroll: true });
    }
  }

  // A path still being sampled opens too: the finders' small pictures put
  // their path in and open it in one press, before its ground has landed.
  // fullPaint() says it is sampling meanwhile, and the chart comes in with the
  // ground (rerender repaints this too).
  //
  // `back`, when given, answers the control focus should return to when the
  // window closes — the opener itself has usually been redrawn by then.
  function openFull(back) {
    if (full || !target()) return;
    full = { t: 0, onResize: null, back: typeof back === 'function' ? back : null };
    // Redrawn to the new size once the window has stopped moving.
    full.onResize = () => {
      if (!full) return;
      clearTimeout(full.t);
      full.t = setTimeout(() => { if (full) rerender(); }, 150);
    };
    window.addEventListener('resize', full.onResize);
    Modal.open({ title: 'Elevation profile', wide: true, onClose: closedFull,
                 html: '<div id="path-full" class="path-full"></div>' });
    rerender();
  }

  // However it closed — Escape, ×, Close, the backdrop, another dialog in its
  // place — the chart goes back on the card. Modal hands focus back to what
  // opened it, but that ⛶ went with the card's repaint when this opened, so a
  // focus left on nothing goes to the new one.
  function closedFull() {
    if (!full) return;
    clearTimeout(full.t);
    window.removeEventListener('resize', full.onResize);
    const back = full.back;
    full = null;
    rerender();
    const f = document.activeElement;
    if (f && f !== document.body && f.isConnected) return;
    const from = back ? back() : null;
    const btn = from && from.getClientRects().length ? from : document.getElementById('path-full-open');
    if (btn) btn.focus({ preventScroll: true });
  }

  // From the full-screen view on to the card itself: the window shuts, the
  // card is opened and its pane brought up (the side panel's 〽️, or under the
  // map where the cards are there), and focus goes to the card's header.
  function toCard() {
    if (full) full.back = null;
    Modal.close();
    if (state.mapFullscreen && typeof toggleMapFullscreen === 'function') toggleMapFullscreen(false);
    P().open = true;
    rerender();
    const el = document.getElementById('path-profile-panel');
    if (!el) return;
    if (typeof dockReveal === 'function') dockReveal(el);
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const to = el.querySelector('summary');
    if (to) to.focus({ preventScroll: true });
  }

  // ── copy for a report ──
  // The path as somebody writing it up needs it: the chart with the line of
  // sight drawn on it, and every figure that goes into the fade margin — where
  // the two ends are, how high, what radio each carries, the model and every
  // setting it ran on, and the budget term by term down to the margin — so the
  // figure can be justified on paper, and the same path set up in Radio Mobile
  // (or anything else that runs Longley–Rice) to come out the same. One press
  // puts it on the clipboard three ways — a document (HTML, with the chart in
  // it as a picture), plain text, and the picture alone — and whatever it is
  // pasted into takes the richest one it can: Word and the mail programs the
  // document, a plain editor the text, a paint program the picture.
  // 📄 Copy a summary beside it puts the path on the clipboard laid out as
  // Radio Mobile's Radio Link window (see "the summary" below), so the two can
  // be held against each other.
  //
  // The picture is drawn again for paper rather than lifted off the card: at
  // one size whatever the column is, in the light theme's colours whatever the
  // screen is wearing (a dark chart on a white page is a black box), with the
  // two ends named over it and the key and the source under it — none of which
  // the card's chart carries inside its SVG. And without the signal running
  // along the line: that is a moment of an animation, and the line of sight and
  // the Fresnel zone it runs over say more on paper.
  //
  // Everything is written from one list of rows (reportOf), so the document
  // and the plain text cannot say different things.

  const PAPER = { W: 1200, H: 440, head: 100 };

  // The light theme's colours, read off the stylesheet's own :root rules. The
  // page may be wearing another theme, and swapping the attribute to read them
  // would repaint everything that watches it.
  function paperTokens() {
    const map = {};
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch (_) { continue; }
      for (const r of rules || []) {
        if (!r.style || !r.selectorText || !r.selectorText.split(',').some(t => t.trim() === ':root')) continue;
        for (let i = 0; i < r.style.length; i++) {
          const k = r.style[i];
          if (k.startsWith('--')) map[k] = r.style.getPropertyValue(k).trim();
        }
      }
    }
    return map;
  }

  // Every var(--token) in a piece of markup as the colour it stands for — an
  // SVG drawn as a picture has no stylesheet to look them up in.
  function paperColours(markup, tokens) {
    const re = /var\((--[\w-]+)(?:\s*,\s*([^()]*))?\)/g;
    const look = (name, fb, depth) => {
      const v = tokens[name] != null ? tokens[name] : cssVar(name, '');
      const out = depth > 6 ? v : v.replace(re, (_, n, f) => look(n, f, depth + 1));
      return out || String(fb || '').trim();
    };
    return markup.replace(re, (_, n, f) => look(n, f, 0) || '#000000');
  }

  // Markup the card already writes (the radio path's rows, the cover's status,
  // the LiDAR note), as text. Parsed inert: nothing in it loads or runs.
  function plainOf(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    doc.querySelectorAll('br').forEach(n => n.replaceWith('; '));
    return doc.body.textContent.replace(/\s+/g, ' ').trim();
  }

  // The label/value rows (.acma-row) of the radio path's part of the card,
  // and a warning among them (two repeaters on one delay) as a row of its own.
  function pairsOf(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    doc.querySelectorAll('br').forEach(n => n.replaceWith('; '));
    const text = n => n.textContent.replace(/\s+/g, ' ').trim();
    return [...doc.querySelectorAll('.acma-row, .mn-pop-warn')]
      .map(r => (r.classList.contains('mn-pop-warn') ? ['Warning', text(r).replace(/^⚠️\s*/, '')] : [...r.children].map(text)))
      .filter(r => r.length >= 2 && r[0]);
  }

  const signed = (v, dp) => (v == null || !isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(dp)}`);
  const microvolts = dbm => {
    if (dbm == null || !isFinite(dbm)) return '';
    const uv = Math.pow(10, (dbm + 107) / 20);
    return `${uv < 1 ? Number(uv.toPrecision(2)) : uv < 10 ? uv.toFixed(2) : uv.toFixed(1)} µV into 50 Ω`;
  };
  // 24° 07' 24.40" S — the form Radio Mobile's unit properties take it in.
  function dmsOf(v, pos, neg) {
    const x = Math.abs(v);
    let d = Math.floor(x), m = Math.floor((x - d) * 60), s = ((x - d) * 60 - m) * 60;
    if (s >= 59.995) { s = 0; m++; }
    if (m >= 60) { m = 0; d++; }
    return `${d}° ${String(m).padStart(2, '0')}' ${s.toFixed(2).padStart(5, '0')}" ${v < 0 ? neg : pos}`;
  }
  const slugOf = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'end';

  // Everything the report says, as rows of plain text. Null with no single-hop
  // profile drawn — there is nothing to report until the ground has landed.
  function reportOf() {
    const s = shown;
    const sh = target();
    if (!s || s.flat || !sh) return null;
    const { an, prof, a, b } = s;
    const itm = an.itm;
    const P_ = an.prop;
    const rp = typeof MapBackbone !== 'undefined' ? MapBackbone.section() : null;
    const ra = endRadio(a), rb = endRadio(b);
    const pm = profileMargin(an, a, b);
    // The light theme's colours, for the copies only — asked on the first
    // use: the card asks for the rest of this on every paint (rlWindowHtml).
    let tokens = null;

    // Where each end is: the line's own point, or — on the LiDAR ground — where
    // a mast was stood on the highest ground within its position's rounding.
    const posOf = end => {
      const e = cur.ends && cur.ends[end === 0 ? 'a' : 'b'];
      const p = sh.pts[end === 0 ? 0 : sh.pts.length - 1];
      return e && e.lat != null ? { lat: e.lat, lon: e.lon, stood: e.stood_m || 0 } : { lat: p[0], lon: p[1], stood: 0 };
    };
    const pa = posOf(0), pb = posOf(1);
    const azAB = bearingDeg(pa.lat, pa.lon, pb.lat, pb.lon), azBA = bearingDeg(pb.lat, pb.lon, pa.lat, pa.lon);
    const deg3 = v => `${String(Math.floor(v)).padStart(3, '0')}${(v % 1).toFixed(1).slice(1)}°`;

    const edited = (e, k) => (radioIsOver(e.key, k) ? ' — edited on the card' : '');
    const groundOf = (e, end) => {
      const E = groundOfEnd(an, prof, end);
      if (E.src === 'survey') return `${E.ground.toFixed(1)} m AHD — surveyed elevation`;
      const what = E.src === 'lidar' ? '5 m LiDAR'
        : `terrain tile (EGM96 geoid${E.ahd != null ? `; ${E.ahd.toFixed(1)} m AHD` : ''})`;
      return `${E.ground.toFixed(1)} m ${E.datum} — ${what}${E.lift > 0.5 && e.elev != null
        ? `: the survey (${e.elev.toFixed(1)} m AHD) is ${E.lift.toFixed(1)} m under it, so the end stands on it` : ''}`;
    };
    const aglOf = (e, agl) => `${agl.toFixed(1)} m AGL — ${radioIsOver(e.key, 'agl_m') ? 'edited on the card'
      : e.station && stationAntenna(e.station, e.sys).recorded ? 'recorded on the station'
      : e.station && stationAntenna(e.station, e.sys).mast ? `the repeater/base mast minimum (its radio system says ${stationAntenna(e.station, e.sys).sysAgl} m)`
      : e.sys ? 'its radio system' : 'default'}`;
    const coverAt = (cls, R, agl, db) => {
      if (cls == null) return 'unclassified';
      const c = LandCover.CLASSES[cls];
      return `${c.label}${R > 0 ? `, ${Math.round(R)} m` : ''}${db > 0 ? ` — the ${agl} m antenna is under it: ${db.toFixed(1)} dB terminal clutter (ITU-R P.2108)` : ''}`;
    };
    const endCol = (e, end, r, p, agl, z, az, elev) => [
      `${e.name}${e.station && e.station.station_number ? ` (station ${e.station.station_number})` : ''}`,
      e.station ? (e.station.roles || []).join(', ') || 'station' : 'a point on the ground — no station',
      `${p.lat.toFixed(6)}°, ${p.lon.toFixed(6)}°${p.stood > 1 ? ` (stood ${p.stood.toFixed(0)} m from its registered position, on the highest LiDAR ground within its rounding)` : ''}`,
      `${dmsOf(p.lat, 'N', 'S')}, ${dmsOf(p.lon, 'E', 'W')}`,
      groundOf(e, end),
      aglOf(e, agl),
      `${z.toFixed(1)} m`,
      e.sys ? `${e.sys.name}${e.sys.antenna_type ? ` (${e.sys.antenna_type})` : ''}` : (e.assumed ? 'assumed — a field station' : e.hasRadio ? 'none on file' : '—'),
      r.txW != null ? `${r.txW} W (${wattsToDbm(r.txW).toFixed(2)} dBm)${edited(e, 'tx_w')}` : 'not on file',
      r.gain != null ? `${+r.gain.toFixed(2)} dBi (${lbDbd(r.gain)} dBd)${edited(e, 'gain_dbi')}` : 'not on file',
      r.loss != null ? `${+r.loss.toFixed(2)} dB${edited(e, 'loss_db')}` : 'not on file',
      r.thr != null ? `${+r.thr.toFixed(3)} dBm (${microvolts(r.thr)})${edited(e, 'rx_dbm')}` : 'not on file',
      `${deg3(az)} true`,
      `${elev.toFixed(3)}°`,
    ];
    const endLabels = ['Station', 'Role', 'Position (WGS84, decimal)', 'Position (WGS84, DMS)', 'Ground elevation',
      'Antenna height', 'Antenna height above datum', 'Radio system', 'TX power', 'Antenna gain', 'Line loss',
      'RX threshold', 'Azimuth to the other end', 'Elevation angle to the other end'];
    const colA = endCol(a, 0, ra, pa, an.aglA, an.txZ, azAB, an.elevA_deg);
    const colB = endCol(b, 1, rb, pb, an.aglB, an.rxZ, azBA, an.elevB_deg);
    const ends = endLabels.map((l, i) => [l, colA[i], colB[i]]);
    if (an.coverUsed) {
      ends.push(['Land cover at the antenna', coverAt(an.coverA, an.R_A, an.aglA, an.clutterA_db), coverAt(an.coverB, an.R_B, an.aglB, an.clutterB_db)]);
    }

    const v = PATH_VERDICT[an.verdict];
    const w = an.worst;
    const worstWhat = w.clearance < 0 ? (w.cover != null && w.los - w.bulged >= 0 ? 'cover' : 'ground') : null;
    const sag = an.pts.reduce((mx, p) => (p.bulge > mx ? p.bulge : mx), 0);
    const freqSrc = state.radio.freqMhz != null ? 'edited on the card'
      : (a.station && a.station.repeater) || (b.station && b.station.repeater) ? 'the repeater’s channel' : 'the network’s band';
    const step = prof.distance_m.length > 1 ? prof.distance_m[1] - prof.distance_m[0] : 0;
    const path = [
      ['Distance', `${(an.D / 1000).toFixed(3)} km`],
      ['Azimuth', `${deg3(azAB)} A → B, ${deg3(azBA)} B → A (true)`],
      ['Frequency', `${an.fMhz.toFixed(3)} MHz — ${freqSrc}`],
      ['Line of sight', `${v.label} — ${v.note}`],
      ['Worst Fresnel clearance', w.clearance >= 0
        ? `${Math.round(w.clearance)} m under the line (${w.ratio.toFixed(2)} F1) at ${fmtKm(w.d1 / 1000)} from A`
        : `${worstWhat} ${Math.round(-w.clearance)} m above the line (${w.ratio.toFixed(2)} F1) at ${fmtKm(w.d1 / 1000)} from A`],
      ['Into the 60% Fresnel zone', an.intrusion_m > 0 ? `${Math.round(an.intrusion_m)} m` : 'nothing'],
      ['Obstructions above the line', an.obstructions.length
        ? an.obstructions.map(o => `${o.byCover ? 'cover' : 'ground'} +${Math.round(-o.peak.clearance)} m at ${fmtKm(o.peak.d1 / 1000)}${
            fmtKm(o.from / 1000) !== fmtKm(o.to / 1000) ? ` (${fmtKm(o.from / 1000)}–${fmtKm(o.to / 1000)})` : ''}`).join('; ')
        : 'none'],
      ['Earth curvature', `k = ${an.k.toFixed(3)} — surface refractivity ${Math.round(an.N_s)} N-units at the path’s mean height of ${Math.round(an.hSys)} m; the earth bulges ${sag.toFixed(1)} m at mid-path`],
      ['Terrain', `${prof.attribution} — ${prof.terrain_m.length} samples, every ${step.toFixed(1)} m, ~${prof.resolution_m} m tiles at zoom ${prof.zoom}${
        prof.partial ? `; ${prof.missing} samples had no tile and were bridged for the model` : ''}.${plainOf(lidarNote()) ? ` ${plainOf(lidarNote())}` : ''}`],
      ['Land cover', plainOf(coverStatusHtml(an)) || 'not used'],
    ];

    const pct = `${P_.mdvar === 0 ? '' : `${P_.time}% of time, `}${P_.mdvar === 3 ? `${P_.location}% of locations, ` : ''}${P_.situation}% of situations`;
    const model = [
      ['Propagation model', 'Longley–Rice (ITS Irregular Terrain Model), point-to-point — NTIA’s reference code v1.3, functionally Hufford’s v1.2.2, the model Radio Mobile runs'],
      ['How Flood-Net prices it', an.model === 'field'
        ? `Field model — Longley–Rice over the bare terrain, less a ${an.allowance_db} dB field allowance calibrated against path margins measured on site`
        : 'Land-cover model — the land cover stood on the profile, and ITU-R P.2108 terminal clutter at each end'],
      ['Ground', P_.ground === 'lidar' ? '5 m LiDAR at the ends and the obstacles, ~30 m terrain tiles between' : '~30 m terrain tiles'],
      ['Surface refractivity (N0)', `${P_.N0} N-units`],
      ['Ground conductivity', `${P_.sigma} S/m`],
      ['Ground relative permittivity', `${P_.epsilon}`],
      ['Climate', `${P_.climate} — ${ITM.CLIMATE[P_.climate] || ''}`],
      ['Polarization', P_.pol === 1 ? 'Vertical' : 'Horizontal'],
      ['Mode of variability', `${P_.mdvar} — ${ITM.MDVAR[P_.mdvar % 10] || ''}`],
      ['% of time / locations / situations', `${P_.time} / ${P_.location} / ${P_.situation}`],
      ['Repeater and base mast minimum', `${P_.mastAgl} m`],
    ];
    if (itm) {
      model.push(
        ['Propagation mode', itm.modeLabel],
        ['Terrain irregularity (Δh)', `${itm.delta_h_m.toFixed(1)} m`],
        ['Effective antenna heights', `${itm.h_e_m[0].toFixed(1)} m at A, ${itm.h_e_m[1].toFixed(1)} m at B`],
        ['Horizon distances', `${(itm.d_hzn_m[0] / 1000).toFixed(2)} km from A, ${(itm.d_hzn_m[1] / 1000).toFixed(2)} km from B`],
        ['Model warnings', itm.warnings.length ? itm.warnings.join('; ') : 'none'],
      );
    } else {
      model.push(['Model', `did not run${an.itmError ? ` — ${an.itmError}` : ''}`]);
    }

    // The budget, term by term: the link budget card's own rows, off this
    // card's analysis, so the column adds up to the margin the card quotes.
    const txDbm = wattsToDbm(ra.txW);
    const eirp = txDbm == null || ra.gain == null || ra.loss == null ? null : txDbm + ra.gain - ra.loss;
    const rx = eirp == null || an.pathLoss_db == null || rb.gain == null || rb.loss == null ? null
      : eirp - an.pathLoss_db + rb.gain - rb.loss;
    const knife = an.model === 'field' ? an.diffractionBare_db : an.diffraction_db;
    const budget = [
      ['TX power', txDbm, 'dBm', ra.txW != null ? `${ra.txW} W at ${a.name}` : 'not on file'],
      ['TX antenna gain', ra.gain, 'dBi', ra.gain != null ? `${lbDbd(ra.gain)} dBd` : 'not on file'],
      ['TX line loss', ra.loss == null ? null : -ra.loss, 'dB', ''],
      ['= EIRP', eirp, 'dBm', '', 'sub'],
    ];
    if (itm) {
      budget.push(
        ['Free-space loss', -itm.A_fs_db, 'dB', `${an.fMhz.toFixed(3)} MHz over ${(itm.d_m / 1000).toFixed(2)} km`],
        ['Terrain', -itm.A_ref_db, 'dB', `Longley–Rice reference attenuation, ${itm.modeLabel.toLowerCase()} regime, Δh ${Math.round(itm.delta_h_m)} m${
          an.model === 'field' ? ', over the bare terrain' : an.coverUsed ? ', cover stood on the profile' : ', bare ground'}`],
        ['Statistics', -itm.A_var_db, 'dB', `Longley–Rice variability — ${ITM.CLIMATE[P_.climate] || ''} climate, ${ITM.MDVAR[P_.mdvar % 10] || ''} mode, ${pct}`],
      );
      if (an.floor_db > 0.05) {
        budget.push(['Obstruction floor', -an.floor_db, 'dB', `the line is cut, and one knife edge over the worst obstruction${
          an.v != null && an.model !== 'field' ? ` (v = ${an.v.toFixed(2)})` : ''} costs ${knife.toFixed(1)} dB — more than the model’s regime prices it at, so the loss is held to it`]);
      }
      if (an.model === 'field') {
        budget.push(['Field allowance', -an.allowance_db, 'dB', 'what Longley–Rice over bare terrain was found to read above path margins measured on site']);
      } else if (an.coverUsed) {
        budget.push(['Ground cover at A', -an.clutterA_db, 'dB', `ITU-R P.2108 terminal clutter at ${a.name}`],
                    ['Ground cover at B', -an.clutterB_db, 'dB', `ITU-R P.2108 terminal clutter at ${b.name}`]);
      }
      budget.push(['= Path loss', -an.pathLoss_db, 'dB', `${(an.pathLoss_db - itm.A_fs_db).toFixed(1)} dB over free space`, 'sub']);
    } else {
      budget.push(['= Path loss', null, 'dB', `not computed — the model did not run${an.itmError ? `: ${an.itmError}` : ''}`, 'sub']);
    }
    budget.push(
      ['RX antenna gain', rb.gain, 'dBi', rb.gain != null ? `${lbDbd(rb.gain)} dBd` : 'not on file'],
      ['RX line loss', rb.loss == null ? null : -rb.loss, 'dB', ''],
      ['= Received signal', rx, 'dBm', rx != null ? `at ${b.name} — ${microvolts(rx)}` : '', 'sub'],
      ['RX threshold', rb.thr, 'dBm', `receiver sensitivity at ${b.name}`],
    );
    const band = pm.m == null ? null : lbMarginClass(pm.m);
    const why = pm.m != null ? '' : pm.why === 'ends' ? 'both ends need a radio — a point on the ground has none, unless a finder proposed a mast there'
      : pm.why === 'system' ? 'no radio system on file at one end'
      : pm.why === 'loss' ? `no path loss to take it off — the model did not run${an.itmError ? `: ${an.itmError}` : ''}`
      : `no figure on file for ${fmtTermList(pm.missing)}`;
    budget.push(['Fade margin', pm.m, 'dB', band ? `${band.label} — the received signal less the RX threshold, at ${pct}` : `not computed — ${why}`, 'result']);

    const notes = [];
    if (pm.m != null) {
      const n = x => (x < 0 ? `(${x.toFixed(2)})` : x.toFixed(2));
      notes.push(`Fade margin = (TX power + TX gain − TX line loss) − path loss + RX gain − RX line loss − RX threshold = (${n(txDbm)} + ${n(ra.gain)} − ${
        n(ra.loss)}) − ${n(an.pathLoss_db)} + ${n(rb.gain)} − ${n(rb.loss)} − ${n(rb.thr)} = ${signed(pm.m, 1)} dB.`);
      // What Radio Mobile leaves out, so the figure it shows can be held
      // against this one: it runs Longley–Rice and nothing else.
      const extra = [];
      if (an.model === 'field' && an.allowance_db > 0) extra.push(['the field allowance', an.allowance_db]);
      if (an.floor_db > 0.05) extra.push(['the obstruction floor', an.floor_db]);
      if (an.model !== 'field' && an.clutterA_db > 0) extra.push([`the ground cover at ${a.name}`, an.clutterA_db]);
      if (an.model !== 'field' && an.clutterB_db > 0) extra.push([`the ground cover at ${b.name}`, an.clutterB_db]);
      const add = extra.reduce((t, [, x]) => t + x, 0);
      notes.push(extra.length
        ? `Radio Mobile runs Longley–Rice alone, without ${fmtTermList(extra.map(([l, x]) => `${l} (${x.toFixed(1)} dB)`))}: set up with the figures above, its “Rx relative” for this path should read about ${
            signed(pm.m + add, 1)} dB. Differences of a few dB beyond that come from the terrain data itself.`
        : `Radio Mobile runs the same Longley–Rice: set up with the figures above, its “Rx relative” for this path should read about ${signed(pm.m, 1)} dB, give or take what its own terrain data differs by.`);
    }
    notes.push(`Bands: ${LB_MARGIN.map(m => (isFinite(m.min) ? `${m.label} ${m.min} dB or more` : `${m.label} below that`)).join(', ')} — at the reliability asked for.`);
    notes.push('Indicative only. The ends are surveyed heights or 5 m LiDAR (both AHD) where there are any, and the ground between is terrain tiles on the EGM96 geoid — not the same datum: across Australia a height on AHD reads 2.1 m less to 0.6 m more than the same point’s on EGM96. Antenna patterns are not modelled.');

    const stamp = new Date().toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
    const title = rp ? rp.title : 'Elevation profile';
    return {
      title, heading: `${title} — ${a.name} → ${b.name}`,
      sub: `${fmtKm(an.D / 1000)} @ ${String(Math.round(azAB) % 360).padStart(3, '0')}° · ${an.fMhz.toFixed(3)} MHz · Flood-Net, ${stamp}`,
      stamp, a, b, an, prof,
      get tokens() { return tokens || (tokens = paperTokens()); },
      margin: pm.m, band, why, pct,
      ra, rb, azAB, azBA, freqSrc,
      verdict: v,
      radio: rp ? pairsOf(rp.rows) : [],
      ends, path, model, budget, notes,
      file: `floodnet-path-${slugOf(a.name)}-to-${slugOf(b.name)}`,
    };
  }

  // The chart for paper, as SVG markup, with the ends named over it and the
  // key and the source under it. chartSvg() is the card's own drawing; it
  // leaves the cursor's scales behind, which belong to the chart on screen and
  // are put back.
  // `opts.bare` leaves the heading off — the summaries say it over the chart
  // already — and keeps the two ends named over it; `opts.W` and `opts.H` draw
  // it at another size (the compact summary's shorter chart).
  function paperSvg(rep, opts = {}) {
    const s = shown;
    const bare = !!opts.bare;
    const W = opts.W || PAPER.W, H = opts.H || PAPER.H;
    const named = opts.ends !== false;
    const head = !named ? 8 : bare ? 50 : PAPER.head;
    const keep = hoverGeom;
    let chart;
    try { chart = chartSvg(s.an, s.prof, false, null, { W, H }); } finally { hoverGeom = keep; }
    const m = /<svg[\s\S]*?<\/svg>/.exec(chart || '');
    if (!m) return null;
    const inner = m[0]
      .replace(/<g id="path-cursor"[\s\S]*?<\/g>/, '')
      .replace(/<rect[^>]*fill="transparent"[^>]*\/>/, '')
      .replace(/^<svg /, `<svg x="0" y="${head}" width="${W}" height="${H}" `);
    const an = rep.an, a = rep.a, b = rep.b;
    const T = rep.tokens;
    const ink = 'var(--text)', muted = 'var(--muted)';
    const fit = (t, px, size) => {
      const max = Math.max(4, Math.floor(px / (size * 0.56)));
      return t.length > max ? `${t.slice(0, max - 1)}…` : t;
    };
    const endText = (e, end, agl, role, x, anchor) => {
      const G = groundOfEnd(an, rep.prof, end);
      return `
      <text x="${x}" y="${head - 24}" font-size="13" font-weight="700" text-anchor="${anchor}" fill="${ink}">${esc(fit(`${role} · ${e.name}`, W / 2 - 70, 13))}</text>
      <text x="${x}" y="${head - 7}" font-size="12" text-anchor="${anchor}" fill="${muted}">${esc(`ground ${G.ground.toFixed(1)} m ${G.datum} · antenna ${agl.toFixed(1)} m AGL`)}</text>`;
    };
    // The key, wrapped to the width: a swatch drawn as the chart draws the thing.
    const items = [
      ['los', 'Line of sight, A → B'], ['fres', '60% Fresnel zone'], ['gnd', `Ground (earth curvature included, k = ${an.k.toFixed(2)})`],
      ['earth', 'Earth curvature'], ['obs', 'Inside the Fresnel zone'], ['mast', 'Antennas'],
    ];
    if (an.worst && an.worst.ratio < 0.6) items.push(['worst', 'Worst point']);
    if (rep.prof.lidar && rep.prof.lidar.some(Boolean)) items.push(['lidar', '5 m LiDAR']);
    if (/class="path-beyond"/.test(chart)) items.push(['beyond', 'Ground past each end, for context']);
    if (an.coverUsed) {
      const seen = [];
      for (const p of an.pts) if (p.cls != null && !seen.includes(p.cls)) seen.push(p.cls);
      for (const c of seen) items.push([`cover:${c}`, LandCover.CLASSES[c].label]);
    }
    const swatch = (k, x, y) => {
      if (k === 'los')   return `<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="var(--accent)" stroke-width="2"/>`;
      if (k === 'fres')  return `<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="var(--accent)" stroke-width="1.2" stroke-dasharray="4 3"/>`;
      if (k === 'gnd')   return `<rect x="${x}" y="${y - 6}" width="22" height="12" fill="var(--terrain-fill)" stroke="var(--terrain-line)"/>`;
      if (k === 'earth') return `<rect x="${x}" y="${y - 6}" width="22" height="12" fill="var(--profile-earth)" stroke="var(--profile-earth-line)"/>`;
      if (k === 'obs')   return `<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="var(--bad)" stroke-width="2.5"/>`;
      if (k === 'mast')  return `<line x1="${x + 11}" y1="${y - 7}" x2="${x + 11}" y2="${y + 7}" stroke="var(--map-repeater)" stroke-width="2.5"/>`;
      if (k === 'worst') return `<circle cx="${x + 11}" cy="${y}" r="4" fill="var(--bad)"/>`;
      if (k === 'lidar') return `<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="var(--profile-lidar)" stroke-width="2.5"/>`;
      if (k === 'beyond') return `<rect x="${x}" y="${y - 6}" width="22" height="12" fill="var(--terrain-fill)" stroke="var(--terrain-line)"/>
        <rect x="${x}" y="${y - 6}" width="22" height="12" fill="var(--panel)" opacity=".45"/>`;
      return `<rect x="${x}" y="${y - 6}" width="22" height="12" fill="${LandCover.colourVar(Number(k.slice(6)))}" opacity=".85"/>`;
    };
    let kx = 52, ky = head + H + 20;
    const key = items.map(([k, label]) => {
      const w = 30 + label.length * 12 * 0.52 + 22;
      if (kx + w > W - 14) { kx = 52; ky += 22; }
      const out = `${swatch(k, kx, ky)}<text x="${kx + 30}" y="${ky + 4}" font-size="12" fill="${ink}">${esc(label)}</text>`;
      kx += w;
      return out;
    }).join('');
    const stretch = (/Heights drawn ×([\d.]+)/.exec(chart) || [])[1];
    const foot = [
      stretch ? `Heights drawn ×${stretch} against distances` : '',
      rep.prof.attribution,
      an.coverUsed ? LandCover.attribution : '',
      `Flood-Net, ${rep.stamp}`,
    ].filter(Boolean).join(' · ');
    const total = ky + 40;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${total}" width="${W}" height="${total}"
      font-family="Segoe UI, Calibri, Arial, Helvetica, sans-serif">
      <rect x="0" y="0" width="${W}" height="${total}" fill="#ffffff"/>
      ${bare ? '' : `<text x="16" y="28" font-size="19" font-weight="700" fill="${ink}">${esc(fit(rep.heading, W - 32, 19))}</text>
      <text x="16" y="50" font-size="13" fill="${muted}">${esc(fit(rep.sub, W - 32, 13))}</text>`}
      ${named ? endText(a, 0, an.aglA, 'A, transmitter', 52, 'start') : ''}
      ${named ? endText(b, 1, an.aglB, 'B, receiver', W - 14, 'end') : ''}
      ${inner}
      ${key}
      <text x="16" y="${total - 10}" font-size="11" fill="${muted}">${esc(fit(foot, W - 32, 11))}</text>
    </svg>`;
    return { svg: paperColours(svg, T), W, H: total };
  }

  // The paper chart as a PNG, at twice its size so it prints sharp:
  // { blob, url, w, h } — the blob for the clipboard and a download, the data
  // URL for the document, which carries the picture inside it.
  function paperPicture(rep, opts) {
    return new Promise((resolve, reject) => {
      const p = paperSvg(rep, opts);
      if (!p) { reject(new Error('There is no chart to copy.')); return; }
      const img = new Image();
      img.onload = () => {
        const k = 2;
        const c = document.createElement('canvas');
        c.width = p.W * k; c.height = p.H * k;
        const g = c.getContext('2d');
        if (!g) { reject(new Error('This browser cannot draw the chart as a picture.')); return; }
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        let url;
        try { url = c.toDataURL('image/png'); } catch (e) { reject(e); return; }
        c.toBlob(blob => (blob ? resolve({ blob, url, w: p.W, h: p.H })
          : reject(new Error('This browser cannot draw the chart as a picture.'))), 'image/png');
      };
      img.onerror = () => reject(new Error('This browser cannot draw the chart as a picture.'));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.svg)}`;
    });
  }

  // The report as a document: inline styles only, because that is all Word
  // and the mail programs keep of a pasted page. `pic` may be null — the
  // figures go without the chart rather than not at all.
  function reportHtml(rep, pic) {
    const T = rep.tokens;
    const tone = { ok: T['--ok'] || '#107c10', warn: T['--warn'] || '#9e5e00', bad: T['--bad'] || '#c7401a' };
    const font = 'font-family:Calibri,Arial,Helvetica,sans-serif;';
    const cell = 'border:1px solid #c8d1db;padding:3pt 6pt;vertical-align:top;text-align:left;';
    const headCell = `${cell}background:#eef3f8;font-weight:bold;`;
    const h = t => `<h3 style="${font}font-size:12pt;color:#0b5cab;margin:14pt 0 4pt">${esc(t)}</h3>`;
    const pairs = rows => `<table style="border-collapse:collapse;${font}font-size:9.5pt" width="100%">${
      rows.map(([l, val]) => `<tr><th style="${headCell}width:32%">${esc(l)}</th><td style="${cell}">${esc(val)}</td></tr>`).join('')}</table>`;
    const ends = `<table style="border-collapse:collapse;${font}font-size:9.5pt" width="100%">
      <tr><th style="${headCell}width:24%"></th><th style="${headCell}">A — transmitter</th><th style="${headCell}">B — receiver</th></tr>
      ${rep.ends.map(([l, x, y]) => `<tr><th style="${headCell}">${esc(l)}</th><td style="${cell}">${esc(x)}</td><td style="${cell}">${esc(y)}</td></tr>`).join('')}
    </table>`;
    const budget = `<table style="border-collapse:collapse;${font}font-size:9.5pt" width="100%">
      <tr><th style="${headCell}">Term</th><th style="${headCell}text-align:right">Value</th><th style="${headCell}">Unit</th><th style="${headCell}">Note</th></tr>
      ${rep.budget.map(([l, val, unit, note, kind]) => {
        const strong = kind ? 'font-weight:bold;' : '';
        const bg = kind === 'result' ? 'background:#f4f7fa;' : '';
        const col = kind === 'result' && rep.band ? `color:${tone[rep.band.cls]};` : '';
        return `<tr><th style="${cell}${strong}${bg}">${esc(l)}</th><td style="${cell}${strong}${bg}${col}text-align:right;white-space:nowrap">${
          esc(kind === 'result' ? signed(val, 1) : signed(val, 2))}</td><td style="${cell}${bg}">${esc(unit)}</td><td style="${cell}${bg}">${esc(note)}</td></tr>`;
      }).join('')}
    </table>`;
    const fig = rep.margin == null ? 'not computed' : `${signed(rep.margin, 1)} dB`;
    // 600 px is 6.25 in at Word's 96 dpi: inside the text width of an A4 or a
    // Letter page at its default margins, so it pastes without being rescaled.
    const imgW = 600, imgH = pic ? Math.round(pic.h * imgW / pic.w) : 0;
    return `<div style="${font}font-size:10.5pt;color:#16202a">
      <h2 style="${font}font-size:15pt;margin:0 0 2pt">${esc(rep.heading)}</h2>
      <p style="${font}font-size:9.5pt;color:#4f6478;margin:0 0 8pt">${esc(rep.sub)}</p>
      <p style="${font}font-size:12pt;margin:0 0 2pt"><b>Fade margin:</b>
        <b style="color:${rep.band ? tone[rep.band.cls] : tone.warn}">${esc(fig)}</b>
        ${esc(rep.band ? `— ${rep.band.label}, ${rep.a.name} → ${rep.b.name}, at ${rep.pct}` : `— ${rep.why}`)}</p>
      <p style="${font}font-size:10.5pt;margin:0 0 8pt"><b>Line of sight:</b>
        <b style="color:${tone[rep.verdict.cls] || tone.warn}">${esc(rep.verdict.label)}</b> — ${esc(rep.verdict.note)}${
          rep.an.verdict === 'obstructed' && rep.margin != null ? ' The model has priced the obstruction; the margin is what is left after it.' : ''}</p>
      ${pic ? `<p style="margin:0 0 6pt"><img src="${pic.url}" width="${imgW}" height="${imgH}" alt="${escAttr(`Elevation profile, ${rep.a.name} to ${rep.b.name}, with the line of sight and the 60% Fresnel zone`)}"></p>` : ''}
      ${rep.radio.length ? h(rep.title) + pairs(rep.radio) : ''}
      ${h('The two ends')}${ends}
      ${h('The path')}${pairs(rep.path)}
      ${h('Propagation model and settings')}${pairs(rep.model)}
      ${h('Link budget — how the fade margin is worked out')}${budget}
      ${rep.notes.map(n => `<p style="${font}font-size:9.5pt;margin:6pt 0 0">${esc(n)}</p>`).join('')}
    </div>`;
  }

  // The same, as plain text: tab between columns, so a table pasted into a
  // spreadsheet lands in cells.
  function reportText(rep) {
    const L = [];
    const sec = t => { L.push('', t.toUpperCase()); };
    L.push(rep.heading, rep.sub, '');
    L.push(`Fade margin: ${rep.margin == null ? `not computed — ${rep.why}` : `${signed(rep.margin, 1)} dB — ${rep.band.label}, ${rep.a.name} → ${rep.b.name}, at ${rep.pct}`}`);
    L.push(`Line of sight: ${rep.verdict.label} — ${rep.verdict.note}`);
    if (rep.radio.length) { sec(rep.title); rep.radio.forEach(([l, v]) => L.push(`${l}\t${v}`)); }
    sec('The two ends');
    L.push('\tA — transmitter\tB — receiver');
    rep.ends.forEach(([l, x, y]) => L.push(`${l}\t${x}\t${y}`));
    sec('The path');
    rep.path.forEach(([l, v]) => L.push(`${l}\t${v}`));
    sec('Propagation model and settings');
    rep.model.forEach(([l, v]) => L.push(`${l}\t${v}`));
    sec('Link budget — how the fade margin is worked out');
    rep.budget.forEach(([l, v, unit, note, kind]) => L.push(`${l}\t${kind === 'result' ? signed(v, 1) : signed(v, 2)}\t${unit}\t${note}`));
    L.push('');
    rep.notes.forEach(n => L.push(n));
    return L.join('\n');
  }

  // ── 📄 the summary, laid out as Radio Mobile's Radio Link window ──
  // Whoever checks a path here against the same path in Radio Mobile has its
  // Radio Link window open beside them, so the summary is laid out the way
  // that window is: three rows of five figures — where the far end is, what
  // the path costs, what arrives — over the chart; under it the transmitter
  // and the receiver side by side, each under its signal meter; and the net
  // and the frequency at the foot. The same figures in the same places and
  // the same units, to at least the same decimals, so the two can be read
  // across cell by cell.
  //
  // Flood-Net prices two things Radio Mobile does not — the ground cover at the
  // ends and the field allowance — and they stand where Radio Mobile keeps its
  // own two extras, Urban and Forest, marked ✦. The obstruction floor, the
  // third, is said under Obstruction, the term it tops up. The note under the
  // window says what Radio Mobile's Rx relative should read without them.
  //
  // The transmitter's meter is the signal the other way — B transmitting on
  // its own radio, A listening — as Radio Mobile's is, over the same path loss
  // (every term in it is the same both ways).
  //
  // Word keeps inline styles and tables of a pasted page and not much else, so
  // it is tables all the way down — no grid, no flex, no rounded corners — and
  // every colour is written out.

  // A receiver's S-meter: S9 is −93 dBm (5 µV into 50 Ω) above 30 MHz and
  // −73 dBm below it (IARU Region 1), six decibels a unit down to S1, and over
  // S9 in tens. { label, lit } — lit of the meter's 13 segments, S1 to S9 and
  // then +10 to +40.
  const S_SEGMENTS = 13;
  function sMeterOf(dbm, fMhz) {
    if (dbm == null || !isFinite(dbm)) return null;
    const s9 = fMhz > 30 ? -93 : -73;
    if (dbm >= s9) {
      const over = Math.floor((dbm - s9) / 10) * 10;
      return { label: over ? `S9+${over}` : 'S9', lit: Math.min(S_SEGMENTS, 9 + over / 10) };
    }
    const s = 9 - Math.ceil((s9 - dbm) / 6);
    return { label: s >= 1 ? `S${s}` : 'under S1', lit: Math.max(0, s) };
  }

  // The field strength that puts `dbm` into an isotropic antenna — Radio
  // Mobile's "E field": E (dBµV/m) = P (dBm) + 20 log f (MHz) + 77.2.
  const eFieldOf = (dbm, fMhz) => (dbm == null || !isFinite(dbm) ? null : dbm + 20 * Math.log10(fMhz) + 77.21);
  const wattsOf = dbm => Math.pow(10, (dbm - 30) / 10);
  const fmtW = w => `${w >= 100 ? w.toFixed(0) : w >= 10 ? w.toFixed(1) : w.toFixed(2)} W`;
  const uvOf = dbm => {
    const uv = Math.pow(10, (dbm + 107) / 20);
    return `${uv < 1 ? uv.toFixed(4) : uv < 100 ? uv.toFixed(2) : uv.toFixed(0)} µV`;
  };
  const fx = (v, dp, unit) => (v == null || !isFinite(v) ? '—' : `${v.toFixed(dp)}${unit ? ` ${unit}` : ''}`);

  // What the summary's words mean, for the key under it: a pasted page has no
  // hover. The Radio Mobile words kept as Radio Mobile writes them, so the two
  // windows read the same. Asked for, not built at load: the bands are the
  // link budget's, and link-budget.js loads after this file.
  const summaryWords = () => [
    ['Rx relative', `The fade margin: how far the received signal is above the weakest the receiver can use (its Rx sensitivity). ${
      LB_MARGIN.map(m => (isFinite(m.min) ? `${m.label} ${m.min} dB or more` : `${m.label} below that`)).join(', ')}.`],
    ['Worst Fresnel', 'The tightest room under the straight line between the antennas, in radii of the first Fresnel zone (F1). 0.6 F1 or more is clear; below 0 the ground or cover is above the line.'],
    ['Obstruction', 'What the ground costs beyond free space, as the Longley–Rice model prices it — with the way the signal gets there: line of sight, diffraction (bending over) or troposcatter.'],
    ['Statistics', 'What is held back so the figure holds for the share of time and situations asked for.'],
    ['E field', 'The strength of the signal in the air at the receiving antenna. Required E field is the least the receiver can use.'],
    ['EIRP / ERP', 'The power the antenna sends out, counted against an antenna that radiates equally every way (EIRP) or against a dipole (ERP, 2.15 dB less).'],
    ['S9, S9+10', 'The signal meter on a radio: S9 is −93 dBm (5 µV) at VHF, each S-unit below it 6 dB, and above it +10, +20 dB over S9.'],
    ['✦', 'Flood-Net’s own: Radio Mobile has no such term. Its Urban and Forest stand in these two places.'],
    // The chart names each end's ground with its datum (groundOfEnd).
    ...Object.entries(DATUM_MEANS),
  ];

  // The summary's figures, in the window's places. Strings to show, and the
  // numbers behind the ones a check wants to add up.
  function summaryOf(rep) {
    const { an, a, b, prof } = rep;
    // A radio only where there is a station, or a finder's proposed site: a
    // point on the ground is priced as an assumed field station and says so
    // (profileMargin).
    const none = { txW: null, gain: null, loss: null, thr: null };
    const ra = a.hasRadio ? rep.ra : none, rb = b.hasRadio ? rep.rb : none;
    const noRadio = !a.hasRadio ? 'A' : !b.hasRadio ? 'B' : null;
    const itm = an.itm, P_ = an.prop, w = an.worst, f = an.fMhz;
    const has = (...xs) => xs.every(x => x != null && isFinite(x));
    const L = an.pathLoss_db;
    const txA = wattsToDbm(ra.txW), txB = wattsToDbm(rb.txW);
    const eirpA = has(txA, ra.gain, ra.loss) ? txA + ra.gain - ra.loss : null;
    const eirpB = has(txB, rb.gain, rb.loss) ? txB + rb.gain - rb.loss : null;
    const rx = has(eirpA, L, rb.gain, rb.loss) ? eirpA - L + rb.gain - rb.loss : null;
    const back = has(eirpB, L, ra.gain, ra.loss) ? eirpB - L + ra.gain - ra.loss : null;
    const eRx = has(eirpA, L) ? eFieldOf(eirpA - L, f) : null;
    const eReq = has(rb.thr, rb.gain, rb.loss) ? eFieldOf(rb.thr - rb.gain + rb.loss, f) : null;
    const cover = an.model === 'field' ? 0 : an.clutterA_db + an.clutterB_db;
    const allowance = an.model === 'field' ? an.allowance_db : 0;
    const floor = an.floor_db > 0.05 ? an.floor_db : 0;
    const ed = (e, k) => (radioIsOver(e.key, k) ? ' ✎' : '');
    const edited = [[a, ra], [b, rb]].some(([e]) => ['tx_w', 'gain_dbi', 'loss_db', 'rx_dbm', 'agl_m'].some(k => radioIsOver(e.key, k)))
      || state.radio.freqMhz != null;
    const cell = (k, v, n, extra) => ({ k, v, n: n || '', ...extra });
    const grid = [
      [cell('Azimuth', `${rep.azAB.toFixed(2)}°`, 'true, A → B'),
       cell('Elev. angle', `${an.elevA_deg.toFixed(3)}°`, 'A to B'),
       cell('Obstruction at', `${(w.d1 / 1000).toFixed(2)} km`, 'worst point, from A'),
       cell('Worst Fresnel', `${w.ratio.toFixed(2)} F1`, `line of sight ${rep.verdict.label.toLowerCase()}`, { tone: rep.verdict.cls }),
       cell('Distance', `${(an.D / 1000).toFixed(2)} km`)],
      [cell('Free space', fx(itm && itm.A_fs_db, 1, 'dB')),
       cell('Obstruction', fx(itm && itm.A_ref_db, 1, 'dB'),
            itm ? `${itm.modeLabel}${floor ? ` · ✦ floor +${floor.toFixed(1)} dB` : ''}` : 'the model did not run'),
       cell('Ground cover', fx(cover, 1, 'dB'), an.model === 'field' ? 'not in the field model'
            : an.coverUsed ? `${an.clutterA_db.toFixed(1)} at A · ${an.clutterB_db.toFixed(1)} at B` : 'land cover off', { flag: '✦' }),
       cell('Field allowance', fx(allowance, 1, 'dB'), an.model === 'field' ? 'measured on site' : 'not in the cover model', { flag: '✦' }),
       cell('Statistics', fx(itm && itm.A_var_db, 1, 'dB'), `${P_.situation}% of situations`)],
      [cell('Path loss', fx(L, 1, 'dB'), itm && itm.warnings.length
            ? `⚠ ${itm.warnings.length} model warning${itm.warnings.length === 1 ? '' : 's'}` : ''),
       cell('E field', fx(eRx, 1, 'dBµV/m'), 'at B'),
       cell('Rx level', fx(rx, 1, 'dBm'), 'into the receiver'),
       cell('Rx level', rx == null ? '—' : uvOf(rx), 'into 50 Ω'),
       cell('Rx relative', rep.margin == null ? '—' : `${signed(rep.margin, 1)} dB`,
            rep.band ? rep.band.label : 'not computed', { tone: rep.band ? rep.band.cls : null, hot: true })],
    ];
    const roleOf = e => (e.station
      ? (e.station.roles || []).map(r => ({ field: 'Field station', repeater: 'Repeater', base: 'Base station' }[r] || r)).join(', ') || 'Station'
      : e.placed ? `Proposed${e.placed.by ? ` by ${e.placed.by}` : ''}` : 'A point on the ground');
    const subOf = e => (e.station && e.station.station_number ? `Station ${e.station.station_number}` : '');
    const sysOf = e => (e.sys ? e.sys.name : e.placed && e.placed.sysName ? e.placed.sysName : e.isStation ? 'none on file' : '—');
    const gainRow = (e, r) => ['Antenna gain', r.gain == null ? '—' : `${+r.gain.toFixed(2)} dBi${ed(e, 'gain_dbi')}`,
      r.gain == null ? '' : `${lbDbd(r.gain)} dBd`];
    const lossRow = (e, r) => ['Line loss', r.loss == null ? '—' : `${+r.loss.toFixed(2)} dB${ed(e, 'loss_db')}`, ''];
    const tx = {
      head: 'TRANSMITTER · A', name: a.name, sub: subOf(a), role: roleOf(a),
      meter: sMeterOf(back, f),
      meterNote: back != null ? `${back.toFixed(1)} dBm heard back from ${b.name}`
        : noRadio ? `no radio at ${noRadio} — a point on the ground` : `no figure on file for the signal back from ${b.name}`,
      rows: [
        ['Role', roleOf(a), ''],
        ['Tx system name', sysOf(a), ''],
        ['Tx power', ra.txW == null ? '—' : `${ra.txW} W${ed(a, 'tx_w')}`, txA == null ? '' : `${txA.toFixed(2)} dBm`],
        lossRow(a, ra),
        gainRow(a, ra),
        ['Radiated power', eirpA == null ? '—' : `EIRP ${fmtW(wattsOf(eirpA))}`, eirpA == null ? '' : `ERP ${fmtW(wattsOf(eirpA - LB_DIPOLE_DBI))}`],
        ['Antenna height', `${an.aglA.toFixed(1)} m${ed(a, 'agl_m')}`, ''],
      ],
    };
    const rxp = {
      head: 'RECEIVER · B', name: b.name, sub: subOf(b), role: roleOf(b),
      meter: sMeterOf(rx, f),
      meterNote: rx != null ? `${rx.toFixed(1)} dBm from ${a.name}`
        : noRadio ? `no radio at ${noRadio} — a point on the ground` : `no figure on file for the signal from ${a.name}`,
      rows: [
        ['Role', roleOf(b), ''],
        ['Rx system name', sysOf(b), ''],
        ['Required E field', fx(eReq, 1, 'dBµV/m'), ''],
        gainRow(b, rb),
        lossRow(b, rb),
        ['Rx sensitivity', rb.thr == null ? '—' : `${uvOf(rb.thr)}${ed(b, 'rx_dbm')}`, rb.thr == null ? '' : `${+rb.thr.toFixed(2)} dBm`],
        ['Antenna height', `${an.aglB.toFixed(1)} m${ed(b, 'agl_m')}`, ''],
      ],
    };
    // The net: the radio networks the two ends share, else each end's own.
    const netsOf = e => (e.station && e.station.radio_network_ids) || [];
    const both = netsOf(a).filter(id => netsOf(b).includes(id));
    const net = both.length ? both.map(netName).join(', ')
      : netsOf(a).length || netsOf(b).length
        ? [netsOf(a).length ? `A: ${netsOf(a).map(netName).join(', ')}` : '', netsOf(b).length ? `B: ${netsOf(b).map(netName).join(', ')}` : ''].filter(Boolean).join(' · ')
        : 'none on file';
    const settings = [
      ['Model', `Longley–Rice point-to-point · ${an.model === 'field' ? `field model (−${an.allowance_db} dB allowance)` : 'land-cover model'}`],
      ['Climate', ITM.CLIMATE[P_.climate] || String(P_.climate)],
      ['Polarization', P_.pol === 1 ? 'Vertical' : 'Horizontal'],
      ['Variability', ITM.MDVAR[P_.mdvar % 10] || String(P_.mdvar)],
      ['% time / locations / situations', `${P_.time} / ${P_.location} / ${P_.situation}`],
      ['Refractivity', `${P_.N0} N-units`],
      ['Conductivity', `${P_.sigma} S/m`],
      ['Permittivity', `${P_.epsilon}`],
      ['Ground', `${P_.ground === 'lidar' ? '5 m LiDAR at the ends, ' : ''}${prof.attribution}`],
    ];
    const rm = rep.notes.find(n => n.startsWith('Radio Mobile runs'));
    const notes = [
      rm || '',
      itm && itm.warnings.length ? `Model warnings: ${itm.warnings.join('; ')}.` : '',
      edited ? '✎ typed over on the card, not the station’s own radio system.' : '',
      'Indicative only. Antenna patterns are not modelled.',
    ].filter(Boolean);
    return {
      grid, tx, rx: rxp, net,
      freq: [`${f.toFixed(3)} MHz`, rep.freqSrc],
      settings, notes,
      cls: rep.band ? rep.band.cls : null,
      nums: { fs: itm ? itm.A_fs_db : null, obs: itm ? itm.A_ref_db : null, stats: itm ? itm.A_var_db : null,
              cover, allowance, floor: an.floor_db, pathLoss: L, rx, back, eRx, eReq, margin: rep.margin },
    };
  }

  // The signal meter as a picture. A word processor squashes a row of tiny
  // coloured cells into one block, but keeps a picture as it is. Null where
  // the browser cannot draw one — the reading beside it still says it.
  const METER = { seg: 13, gap: 3, h: 9 };
  function meterPicture(m) {
    const { seg, gap, h } = METER, k = 2;
    const w = S_SEGMENTS * seg + (S_SEGMENTS - 1) * gap;
    try {
      const c = document.createElement('canvas');
      c.width = w * k; c.height = h * k;
      const g = c.getContext('2d');
      if (!g) return null;
      for (let i = 0; i < S_SEGMENTS; i++) {
        const over = i >= 9, lit = !!m && i < m.lit;
        g.fillStyle = lit ? (over ? '#d8463a' : '#2a9d50') : (over ? '#f2d8d4' : '#dfe5ec');
        const x = i * (seg + gap) * k;
        if (g.roundRect) { g.beginPath(); g.roundRect(x, 0, seg * k, h * k, 2 * k); g.fill(); }
        else g.fillRect(x, 0, seg * k, h * k);
      }
      return { url: c.toDataURL('image/png'), w, h };
    } catch (_) { return null; }
  }

  // The summary as a document, for Word and the mail programs. `pic` is the
  // chart drawn bare (no heading over it), or null — the window goes without
  // the chart rather than not at all.
  //
  // One table, a row a part of the window, each part a table of its own. Every
  // cell's inset is said twice, the same: as the table's cellpadding, which is
  // what LibreOffice reads, and as the cell's padding, which is what Word and
  // the browsers read.
  // `more` is 📄 Copy for a report: the window, then every figure behind the
  // margin in the same dress (moreHtml, below) — the two ends, the path, the
  // model and its settings, the budget term by term, what this models next to
  // Radio Mobile — and the key to the words last.
  function summaryHtml(rep, pic, more = false) {
    const S = summaryOf(rep);
    const T = rep.tokens;
    const tone = { ok: T['--ok'] || '#107c10', warn: T['--warn'] || '#9e5e00', bad: T['--bad'] || '#c7401a' };
    const C = { ink: '#16202a', muted: '#566779', faint: '#7f8e9d', line: '#cfd8e2', rule: '#e6ebf1', soft: '#f5f8fb',
                navy: '#0f3a5f', kick: '#9dc1e2', navySub: '#c6d9eb', accent: '#0b5cab' };
    const grid = { ok: ['#f2f9f4', '#d3e8d9', '#dcefe2'], warn: ['#fdf8ee', '#efe0bf', '#f8e8c6'],
                   bad: ['#fdf3f0', '#f0d2c8', '#f7dcd2'], none: ['#f5f8fb', '#dce3ea', '#e9eef3'] }[S.cls || 'none'];
    const font = "font-family:'Segoe UI',Calibri,Arial,Helvetica,sans-serif;";
    const W = 600;
    const td = (style, html, attrs = '') => `<td ${attrs} style="${font}${style}">${html}</td>`;
    const table = (pad, rows, style = '') => `<table width="100%" cellspacing="0" cellpadding="${pad}" border="0" style="border-collapse:collapse;${style}">${rows}</table>`;
    const kickStyle = `font-size:7.5pt;font-weight:bold;letter-spacing:1.4pt;color:${C.accent}`;
    const div = (style, html) => `<div style="${font}margin:0;${style}">${html}</div>`;

    // The heading: which path, and its answer.
    const fig = rep.margin == null ? 'not computed' : `${signed(rep.margin, 1)} dB`;
    const chip = rep.band
      ? `<span style="${font}background:${tone[rep.band.cls]};color:#ffffff;font-size:8pt;font-weight:bold;letter-spacing:.8pt">&nbsp;${esc(rep.band.label.toUpperCase())}&nbsp;</span>`
      : '';
    const kicker = `RADIO LINK${rep.title !== 'Elevation profile' ? ` · ${rep.title.toUpperCase()}` : ''}`;
    const header = table(12, `<tr>
      ${td(`background:${C.navy};padding:12px 14px;vertical-align:middle`, `
        ${div(`font-size:7.5pt;font-weight:bold;letter-spacing:1.4pt;color:${C.kick}`, esc(kicker))}
        ${div('font-size:15pt;font-weight:bold;color:#ffffff;margin:2pt 0 1pt', esc(`${rep.a.name} → ${rep.b.name}`))}
        ${div(`font-size:8.5pt;color:${C.navySub}`, esc(rep.sub))}`, `bgcolor="${C.navy}" valign="middle"`)}
      ${td(`background:${C.navy};padding:12px 14px;vertical-align:middle;text-align:right;white-space:nowrap`, `
        ${div(`font-size:7.5pt;font-weight:bold;letter-spacing:1.4pt;color:${C.kick};text-align:right`, 'FADE MARGIN')}
        ${div('font-size:19pt;font-weight:bold;color:#ffffff;margin:0 0 2pt;text-align:right', esc(fig))}
        ${chip ? div('text-align:right', chip) : ''}`, `bgcolor="${C.navy}" align="right" valign="middle"`)}
    </tr>`, `background:${C.navy}`);

    // Radio Mobile's three rows of five: the figure large, its unit beside it
    // smaller, and a word under it on what it is.
    const gridCell = (c, i) => {
      const bg = c.hot && c.tone ? grid[2] : grid[0];
      const col = c.tone && (c.hot || c.tone !== 'ok') ? tone[c.tone] : C.ink;
      const at = c.v.indexOf(' ');
      const num = at < 0 ? c.v : c.v.slice(0, at), unit = at < 0 ? '' : c.v.slice(at + 1);
      return td(`background:${bg};vertical-align:top;padding:7px 8px;border-top:1px solid ${grid[1]};${i < 4 ? `border-right:1px solid ${grid[1]};` : ''}`, `
        ${div(`font-size:7.5pt;color:${C.muted}`, `${esc(c.k)}${c.flag ? ` <b style="color:${C.accent}">${c.flag}</b>` : ''}`)}
        ${div(`font-size:12pt;font-weight:bold;color:${col};margin:1pt 0 0;white-space:nowrap`, `${esc(num)}${
          unit ? `<span style="${font}font-size:8pt;font-weight:normal;color:${C.muted}">&nbsp;${esc(unit)}</span>` : ''}`)}
        ${c.n ? div(`font-size:7pt;color:${C.faint};margin:1pt 0 0`, esc(c.n)) : ''}`,
      `width="20%" valign="top" bgcolor="${bg}"`);
    };
    const figures = table(7, S.grid.map(r => `<tr>${r.map(gridCell).join('')}</tr>`).join(''), 'table-layout:fixed');

    // 598: the table's width inside its border, so the chart fills it.
    const imgW = W - 2, imgH = pic ? Math.round(pic.h * imgW / pic.w) : 0;
    const chart = pic ? `<img src="${pic.url}" width="${imgW}" height="${imgH}" style="display:block;border:0" alt="${
      escAttr(`Elevation profile, ${rep.a.name} to ${rep.b.name}, with the line of sight and the 60% Fresnel zone`)}">` : '';

    // The transmitter and the receiver side by side, row for row, as one table
    // of six columns — a word processor lines two panels up only if they are
    // the same rows.
    const meterCell = (P, right) => {
      const m = meterPicture(P.meter);
      return td(`padding:3px 8px 0;${right ? `border-left:1px solid ${C.line};` : ''}vertical-align:middle`,
        m ? `<img src="${m.url}" width="${m.w}" height="${m.h}" style="border:0;vertical-align:middle" alt="${escAttr(`Signal meter: ${P.meter ? P.meter.label : 'no reading'}`)}">` : '&nbsp;',
        'colspan="2" valign="middle"')
        + td(`padding:3px 8px 0;text-align:right;white-space:nowrap;vertical-align:middle;font-size:12pt;font-weight:bold;color:${P.meter ? C.ink : C.faint}`,
          esc(P.meter ? P.meter.label : '—'), 'align="right" valign="middle"');
    };
    const side = (right, html, style = '') => td(`padding:3px 8px;${right ? `border-left:1px solid ${C.line};` : ''}vertical-align:top;${style}`, html, 'colspan="3" valign="top"');
    const row = ([k, v1, v2], right) => {
      const edge = `border-top:1px solid ${C.rule};${right ? `border-left:1px solid ${C.line};` : ''}`;
      return td(`padding:3px 4px 3px 8px;${edge}font-size:8.5pt;color:${C.muted};white-space:nowrap;vertical-align:top`, esc(k), 'width="17%" valign="top"')
        + (v2
          ? td(`padding:3px 4px;border-top:1px solid ${C.rule};font-size:9pt;font-weight:bold;color:${C.ink};vertical-align:top`, esc(v1), 'width="19%" valign="top"')
            + td(`padding:3px 8px 3px 4px;border-top:1px solid ${C.rule};font-size:9pt;color:${C.ink};text-align:right;white-space:nowrap;vertical-align:top`, esc(v2), 'width="14%" align="right" valign="top"')
          : td(`padding:3px 8px 3px 4px;border-top:1px solid ${C.rule};font-size:9pt;font-weight:bold;color:${C.ink};vertical-align:top`, esc(v1), 'colspan="2" valign="top"'));
    };
    const ends = table(4, `
      <tr>${side(false, div(kickStyle, esc(S.tx.head)), 'padding-top:9px')}${side(true, div(kickStyle, esc(S.rx.head)), 'padding-top:9px')}</tr>
      <tr>${meterCell(S.tx, false)}${meterCell(S.rx, true)}</tr>
      <tr>${side(false, div(`font-size:7pt;color:${C.faint}`, esc(S.tx.meterNote)))}${side(true, div(`font-size:7pt;color:${C.faint}`, esc(S.rx.meterNote)))}</tr>
      <tr>${[S.tx, S.rx].map((P, i) => side(i === 1, `${div(`font-size:12pt;font-weight:bold;color:${C.ink}`, esc(P.name))}${
        div(`font-size:8pt;color:${C.muted}`, esc(P.sub) || '&nbsp;')}`, 'padding-top:6px')).join('')}</tr>
      ${S.tx.rows.map((r, i) => `<tr>${row(r, false)}${row(S.rx.rows[i], true)}</tr>`).join('')}
      <tr>${side(false, '&nbsp;', 'font-size:3pt;padding:0')}${side(true, '&nbsp;', 'font-size:3pt;padding:0')}</tr>`,
      `border-top:1px solid ${C.line};table-layout:fixed`);

    // The net and the frequency, as the window's foot.
    const foot = (k, v, n, right) => td(`background:${C.soft};padding:8px 9px;${right ? `border-left:1px solid ${C.line};` : ''}vertical-align:top`, `
      ${div(kickStyle, esc(k.toUpperCase()))}
      ${div(`font-size:11pt;font-weight:bold;color:${C.ink};margin:1pt 0 0`, `${esc(v)}${
        n ? `<span style="${font}font-size:8pt;font-weight:normal;color:${C.faint}">&nbsp;&nbsp;${esc(n)}</span>` : ''}`)}`,
      `width="50%" valign="top" bgcolor="${C.soft}"`);
    const footer = table(8, `<tr>${foot('Net', S.net, '', false)}${foot('Frequency', S.freq[0], S.freq[1], true)}</tr>`,
      `border-top:1px solid ${C.line};table-layout:fixed`);
    const settings = table(8, `<tr>${td(`padding:8px 9px;font-size:7.5pt;color:${C.muted};line-height:1.45`, `
      <span style="${font}${kickStyle}">SETTINGS</span>&nbsp;&nbsp;${
        S.settings.map(([k, v]) => `${esc(k)} <b style="color:${C.ink}">${esc(v)}</b>`).join(' &nbsp;·&nbsp; ')}`)}</tr>`,
      `border-top:1px solid ${C.rule}`);

    const part = (html, attrs = '') => `<tr><td ${attrs} style="padding:0">${html}</td></tr>`;
    const notes = S.notes.map(n => `<p style="${font}font-size:8pt;color:${C.muted};margin:5pt 0 0">${esc(n)}</p>`).join('');
    const words = `<table width="${W}" cellspacing="0" cellpadding="2" border="0" style="border-collapse:collapse;margin-top:6pt">
      <tr>${td('padding:2px 0', div(kickStyle, 'WHAT THE WORDS MEAN'), 'colspan="2"')}</tr>
      ${(more ? rlWords() : summaryWords()).map(([k, m]) => `<tr>
        ${td(`padding:2px 8px 2px 0;font-size:7.5pt;font-weight:bold;color:${C.ink};white-space:nowrap;vertical-align:top`, esc(k), 'width="96" valign="top"')}
        ${td(`padding:2px 0;font-size:7.5pt;color:${C.muted};vertical-align:top`, esc(m), 'valign="top"')}
      </tr>`).join('')}
    </table>`;

    return `<div style="${font}color:${C.ink}">
      <table width="${W}" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:${W}px;border:1px solid ${C.line}">
        ${part(header, `bgcolor="${C.navy}"`)}${part(figures)}${pic ? part(chart, 'bgcolor="#ffffff"') : ''}${part(ends)}${part(footer)}${part(settings)}
      </table>
      ${notes}
      ${more ? moreHtml(rep, { font, td, div, kickStyle, C, tone, W }) : ''}
      ${words}
    </div>`;
  }

  // What the report carries under the window, in the window's own dress:
  // small capitals over each part, a label and its figure a row, hairlines
  // between. Tables all the way down, for the summary's reason.
  function moreHtml(rep, { font, td, div, kickStyle, C, tone, W }) {
    const h = t => `<p style="${font}${kickStyle};margin:16pt 0 4pt">${esc(t.toUpperCase())}</p>`;
    const box = rows => `<table width="${W}" cellspacing="0" cellpadding="4" border="0" style="border-collapse:collapse;width:${W}px;border:1px solid ${C.line}">${rows}</table>`;
    const key = (t, w) => td(`padding:4px 8px;border-top:1px solid ${C.rule};font-size:8.5pt;color:${C.muted};vertical-align:top`, t, `${w ? `width="${w}" ` : ''}valign="top"`);
    const val = (t, style = '') => td(`padding:4px 8px;border-top:1px solid ${C.rule};font-size:9pt;color:${C.ink};vertical-align:top;${style}`, t, 'valign="top"');
    const head = (t, style = '') => td(`padding:5px 8px;background:${C.soft};font-size:7.5pt;font-weight:bold;letter-spacing:1pt;color:${C.accent};vertical-align:top;${style}`, t, `bgcolor="${C.soft}" valign="top"`);
    const pairs = rows => box(rows.map(([l, v]) => `<tr>${key(esc(l), '34%')}${val(esc(v))}</tr>`).join(''));
    const ends = box(`<tr>${head('&nbsp;')}${head('A — TRANSMITTER')}${head('B — RECEIVER')}</tr>${
      rep.ends.map(([l, x, y]) => `<tr>${key(esc(l), '24%')}${val(esc(x))}${val(esc(y))}</tr>`).join('')}`);
    const budget = box(`<tr>${head('TERM')}${head('VALUE', 'text-align:right')}${head('UNIT')}${head('NOTE')}</tr>${
      rep.budget.map(([l, v, unit, note, kind]) => {
        const strong = kind ? 'font-weight:bold;' : '';
        const bg = kind === 'result' ? `background:${C.soft};` : '';
        const col = kind === 'result' && rep.band ? `color:${tone[rep.band.cls]};` : '';
        return `<tr>${key(`<span style="${font}${strong}color:${C.ink}">${esc(l)}</span>`, '26%')}${
          val(esc(kind === 'result' ? signed(v, 1) : signed(v, 2)), `${strong}${bg}${col}text-align:right;white-space:nowrap`)}${
          val(esc(unit), bg)}${val(esc(note), `${bg}font-size:8.5pt;color:${C.muted}`)}</tr>`;
      }).join('')}`);
    const cmp = typeof LinkBudget !== 'undefined' && LinkBudget.comparison ? LinkBudget.comparison() : null;
    const compare = cmp ? `${h('What this models, next to Radio Mobile — and what neither does')}
      ${div(`font-size:8.5pt;color:${C.muted};margin:0 0 5pt;width:${W}px`, cmp.intro)}
      ${box(`<tr>${head('&nbsp;')}${head('FLOOD-NET')}${head('RADIO MOBILE')}</tr>${
        cmp.rows.map(([k, mine, rm]) => `<tr>${key(k, '22%')}${val(mine, 'font-size:8.5pt')}${val(rm, 'font-size:8.5pt')}</tr>`).join('')}`)}` : '';
    return `
      ${rep.radio.length ? h(rep.title) + pairs(rep.radio) : ''}
      ${h('The two ends')}${ends}
      ${h('The path')}${pairs(rep.path)}
      ${h('Propagation model and settings')}${pairs(rep.model)}
      ${h('Link budget — how the fade margin is worked out')}${budget}
      ${rep.notes.map(n => div(`font-size:8.5pt;color:${C.muted};margin:5pt 0 0;width:${W}px`, esc(n))).join('')}
      ${compare}`;
  }

  // The summary as plain text, in the window's order: tab between columns, so
  // pasted into a spreadsheet it lands in the same grid of cells.
  function summaryText(rep, more = false) {
    const S = summaryOf(rep);
    const L = [];
    L.push(`RADIO LINK — ${rep.heading}`, rep.sub);
    L.push(`Fade margin: ${rep.margin == null ? `not computed — ${rep.why}` : `${signed(rep.margin, 1)} dB — ${rep.band.label}`} · Line of sight: ${rep.verdict.label}`);
    L.push('');
    S.grid.forEach(r => L.push(r.map(c => `${c.k}${c.flag ? ` ${c.flag}` : ''}\t${c.v}`).join('\t')));
    L.push('');
    L.push(`${S.tx.head}\t\t\t${S.rx.head}`);
    L.push(`Signal\t${S.tx.meter ? S.tx.meter.label : '—'}\t${S.tx.meterNote}\tSignal\t${S.rx.meter ? S.rx.meter.label : '—'}\t${S.rx.meterNote}`);
    L.push(`Name\t${S.tx.name}\t${S.tx.sub}\tName\t${S.rx.name}\t${S.rx.sub}`);
    S.tx.rows.forEach((t, i) => L.push([...t, ...S.rx.rows[i]].join('\t')));
    L.push('');
    L.push(`Net\t${S.net}\t\tFrequency\t${S.freq[0]}\t${S.freq[1]}`);
    L.push(`Settings\t${S.settings.map(([k, v]) => `${k} ${v}`).join(' · ')}`);
    L.push('');
    S.notes.forEach(n => L.push(n));
    if (more) L.push(...moreText(rep));
    L.push('', 'What the words mean');
    (more ? rlWords() : summaryWords()).forEach(([k, m]) => L.push(`${k}\t${m}`));
    return L.join('\n');
  }

  // The report's parts under the window, as plain text: tab between columns.
  function moreText(rep) {
    const L = [];
    const sec = t => { L.push('', t.toUpperCase()); };
    if (rep.radio.length) { sec(rep.title); rep.radio.forEach(([l, v]) => L.push(`${l}\t${v}`)); }
    sec('The two ends');
    L.push('\tA — transmitter\tB — receiver');
    rep.ends.forEach(([l, x, y]) => L.push(`${l}\t${x}\t${y}`));
    sec('The path');
    rep.path.forEach(([l, v]) => L.push(`${l}\t${v}`));
    sec('Propagation model and settings');
    rep.model.forEach(([l, v]) => L.push(`${l}\t${v}`));
    sec('Link budget — how the fade margin is worked out');
    rep.budget.forEach(([l, v, unit, note, kind]) => L.push(`${l}\t${kind === 'result' ? signed(v, 1) : signed(v, 2)}\t${unit}\t${note}`));
    L.push('');
    rep.notes.forEach(n => L.push(n));
    const cmp = typeof LinkBudget !== 'undefined' && LinkBudget.comparison ? LinkBudget.comparison() : null;
    if (cmp) {
      sec('What this models, next to Radio Mobile — and what neither does');
      L.push(plainOf(cmp.intro));
      L.push('\tFlood-Net\tRadio Mobile');
      cmp.rows.forEach(([k, mine, rm]) => L.push(`${plainOf(k)}\t${plainOf(mine)}\t${plainOf(rm)}`));
    }
    return L;
  }

  // ── 🗒️ the compact summary: the same window, in brief ──
  // For a page with room for a paragraph rather than a page. Every figure
  // Radio Mobile's window shows, in its places, and very little else: no word
  // under each figure, no captions to the meters, no key to the words, a
  // shorter chart, and the heading one line. What it keeps besides is what a
  // comparison needs that Radio Mobile keeps elsewhere — the Longley–Rice
  // settings (its network properties) and the propagation mode — and the one
  // sentence that makes the comparison work: what Radio Mobile's Rx relative
  // should read for this path, without Flood-Net's own (✦) terms.
  const COMPACT_CHART = { bare: true, ends: false, W: 900, H: 210 };

  // ── what a ground height is measured from ──
  // A height is a number above something, and the card's ends are above two
  // different things. A station's survey and the 5 m LiDAR are AHD — the
  // Australian Height Datum, the one every gauge zero and flood level in the
  // app is in. The ~30 m tiles are on the EGM96 geoid, a worldwide model of
  // mean sea level, which AHD is not: across Australia a height on AHD reads
  // 2.1 m less to 0.6 m more than the same point's on EGM96 (geoid.js,
  // measured at the stations). So each end's ground says which it is, and a
  // tile height is put into AHD as well where the geoid grid is in. GDA2020
  // is named because it is the name people reach for: it fixes positions,
  // not heights.
  const DATUM_MEANS = {
    AHD: 'The Australian Height Datum: Australia’s official “mean sea level” for heights — the one gauge zeros, flood levels and survey marks are in. A station’s survey and the 5 m LiDAR are in it.',
    EGM96: 'A worldwide model of mean sea level (the EGM96 geoid), which the ~30 m terrain tiles are measured from. It is not AHD: across Australia a height on AHD reads 2.1 m less to 0.6 m more than the same point’s on EGM96.',
    GDA2020: 'The Geocentric Datum of Australia 2020: the datum for positions — latitude and longitude. It says where a point is, not how high it is.',
  };

  // An end's ground and what it is measured from: { src, datum, ground, lift,
  // ahd } — src 'survey', 'lidar' or 'tile' (pathAnalyse's srcA / srcB), and
  // for a tile the same height in AHD, or null while the geoid grid is not in.
  function groundOfEnd(an, prof, end) {
    const src = (end === 0 ? an.srcA : an.srcB) || 'tile';
    const ground = end === 0 ? an.groundA : an.groundB;
    const lift = (end === 0 ? an.liftA_m : an.liftB_m) || 0;
    const datum = src === 'tile' ? 'EGM96' : 'AHD';
    let ahd = null;
    if (datum === 'EGM96' && typeof Geoid !== 'undefined' && prof && prof.lat && prof.lon) {
      const i = end === 0 ? 0 : prof.lat.length - 1;
      const m = Geoid.ahdLessEgm96(prof.lat[i], prof.lon[i]);
      if (m != null) ahd = ground + m;
    }
    return { src, datum, ground, lift, ahd };
  }

  // The geoid grid (geoid.js, ~200 kB), asked for once a session the first
  // time an end's ground is a tile height, and the card drawn again when it
  // is in, so the * line gives that end in AHD as well. A promise that
  // settles when there is nothing more to wait for.
  let geoidAsked = null;
  function askGeoid(an) {
    if (typeof Geoid === 'undefined' || Geoid.loaded() || (an.srcA !== 'tile' && an.srcB !== 'tile')) return Promise.resolve();
    if (!geoidAsked) {
      geoidAsked = Geoid.ensure().then(() => { if (shown && shown.rep) rerender(); }, () => {});
    }
    return geoidAsked;
  }

  // The * under the window: what the two ends' grounds are above, in plain
  // words. Runs of { t, b, term } — b bold, term the word whose meaning a
  // hover gives (DATUM_MEANS) — for the card (as HTML) and the picture alike.
  function heightNote(rep) {
    const ends = [rep.a, rep.b].map((e, i) => ({ e, ...groundOfEnd(rep.an, rep.prof, i) }));
    const res = rep.prof.resolution_m || 30;
    const R = (t, b, term) => ({ t, b: !!b, term: term || null });
    const out = [R('* '), R('AHD', 1, 'AHD'), R(': Australia’s official sea level, the one gauges and flood levels use. ')];
    if (ends.some(x => x.datum === 'EGM96')) out.push(R('EGM96', 1, 'EGM96'), R(': the world sea-level model the terrain tiles use. '));
    ends.forEach((x, i) => {
      out.push(R(`${'AB'[i]}: `, 1));
      if (x.src === 'survey') { out.push(R('surveyed. ')); return; }
      out.push(R(x.src === 'lidar' ? '5 m LiDAR' : `~${res} m tiles`));
      if (x.src === 'tile') out.push(...(x.ahd != null ? [R(', '), R(`${x.ahd.toFixed(1)} m AHD`, 1)] : [R(', within about 2 m of AHD')]));
      out.push(R(x.lift > 0.5 && x.e.elev != null ? `; its survey (${x.e.elev.toFixed(1)} m AHD) is under them. ` : '. '));
    });
    out.push(R('GDA2020', 0, 'GDA2020'), R(' is for positions, not heights.'));
    return out;
  }

  // What the compact summary lays out: the summary's own figures, re-cut.
  function compactOf(rep) {
    const S = summaryOf(rep);
    const n = S.nums, an = rep.an, P_ = an.prop;
    const short = { 'Ground cover': 'Cover', 'Field allowance': 'Allowance' };
    const grid = S.grid.map(r => r.map(c => ({ ...c, k: short[c.k] || c.k })));
    // The ground under each end rides with its antenna height: the chart has
    // no room over it to say so. With its datum, and a * to the foot's line
    // on what that is (heightNote); the fourth item is its meaning on hover.
    const panel = (P, end) => {
      const E = groundOfEnd(an, rep.prof, end);
      return { ...P, rows: P.rows.filter(([k]) => k !== 'Role')
        .map(r => (r[0] === 'Antenna height' ? [r[0], r[1], `ground ${E.ground.toFixed(1)} m ${E.datum}*`, DATUM_MEANS[E.datum]] : r)) };
    };
    // Radio Mobile prices Longley–Rice alone: what it should read here is the
    // margin with Flood-Net's own terms given back (the full report's note).
    const own = n.cover + n.allowance + (n.floor > 0.05 ? n.floor : 0);
    const rm = n.margin == null ? null : n.margin + own;
    const mdvar = (ITM.MDVAR[P_.mdvar % 10] || String(P_.mdvar)).replace(/\s*\(.*\)$/, '');
    const settings = [
      ['Model', an.model === 'field' ? `Longley–Rice, field model (−${an.allowance_db} dB)` : 'Longley–Rice, land-cover model'],
      ['Mode', an.itm ? an.itm.modeLabel : 'did not run'],
      ['Climate', ITM.CLIMATE[P_.climate] || String(P_.climate)],
      ['Polarization', P_.pol === 1 ? 'Vertical' : 'Horizontal'],
      ['Variability', mdvar],
      ['Time / locations / situations', `${P_.time} / ${P_.location} / ${P_.situation}%`],
      ['Refractivity', `${P_.N0}`],
      ['Conductivity', `${P_.sigma} S/m`],
      ['Permittivity', `${P_.epsilon}`],
      ['Terrain', P_.ground === 'lidar' ? '5 m LiDAR + ~30 m tiles' : `~${rep.prof.resolution_m || 30} m tiles`],
    ];
    const marks = [
      n.floor > 0.05 ? `✦ obstruction floor +${n.floor.toFixed(1)} dB in the path loss` : '',
      an.itm && an.itm.warnings.length ? `⚠ ${an.itm.warnings.join('; ')}` : '',
      S.notes.some(x => x.startsWith('✎')) ? '✎ typed over on the card' : '',
    ].filter(Boolean);
    return { ...S, grid, tx: panel(S.tx, 0), rx: panel(S.rx, 1), settings, rm, own, marks, heights: heightNote(rep) };
  }

  // The compact summary as one picture. A document pasted into Teams, a chat
  // or a web mail comes apart — each keeps what it likes of the tables and
  // drops the rest, so the figures slide out from under their labels — but a
  // picture lands as it is, anywhere. So the window in brief is drawn here, on
  // a canvas at twice its size so it stays sharp: a one-line heading (the
  // path, when it was worked out, the fade margin); Radio Mobile's three rows
  // of five, the label at the left of each cell and the figure at its right;
  // the short chart; the two ends side by side, row for row; and the foot —
  // the net, the frequency, the Longley–Rice settings and what Radio Mobile's
  // Rx relative should read. `chart` is the chart drawn bare at the compact
  // size (paperPicture with COMPACT_CHART), or null: the picture goes without
  // it rather than not at all.
  // { blob, w, h, words } — `words` every piece of text drawn, in reading
  // order and as drawn, for anything that wants to check what it says.
  const COMPACT = { W: 900, k: 2, head: 44, row: 30, endHead: 32, meter: 24, endRow: 24, line: 19, pad: 9 };
  const COMPACT_FONT = "'Segoe UI', Calibri, Arial, Helvetica, sans-serif";

  function compactPicture(rep, chart) {
    const loaded = chart ? new Promise(res => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = chart.url;
    }) : Promise.resolve(null);
    const fail = () => new Error('This browser cannot draw the compact summary as a picture.');
    return Promise.all([loaded, askGeoid(rep.an)]).then(([img]) => new Promise((resolve, reject) => {
      let p;
      try { p = drawCompact(rep, img ? { img, w: chart.w, h: chart.h } : null); } catch (e) { reject(e); return; }
      if (!p) { reject(fail()); return; }
      p.canvas.toBlob(blob => (blob ? resolve({ blob, w: p.w, h: p.h, words: p.words }) : reject(fail())), 'image/png');
    }));
  }

  function drawCompact(rep, chart) {
    const S = compactOf(rep);
    const T = rep.tokens;
    const { W, k, head, row, endHead, meter: meterH, endRow, line, pad } = COMPACT;
    const tone = { ok: T['--ok'] || '#107c10', warn: T['--warn'] || '#9e5e00', bad: T['--bad'] || '#c7401a' };
    const C = { ink: '#16202a', muted: '#566779', faint: '#7f8e9d', line: '#cfd8e2', rule: '#e6ebf1', soft: '#f5f8fb',
                navy: '#0f3a5f', kick: '#9dc1e2', navySub: '#c6d9eb', accent: '#0b5cab' };
    const tint = { ok: ['#f2f9f4', '#d3e8d9', '#dcefe2'], warn: ['#fdf8ee', '#efe0bf', '#f8e8c6'],
                   bad: ['#fdf3f0', '#f0d2c8', '#f7dcd2'], none: ['#f5f8fb', '#dce3ea', '#e9eef3'] }[S.cls || 'none'];
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    if (!g) return null;

    // Text, measured and drawn. A kicker (the small capitals over a part) is
    // spaced out where the browser can space a canvas's letters.
    const spaced = 'letterSpacing' in g;
    const setFont = o => {
      g.font = `${o.bold ? 'bold ' : ''}${o.size || 12}px ${COMPACT_FONT}`;
      if (spaced) g.letterSpacing = o.kick ? '1.2px' : '0px';
    };
    const width = (t, o) => { setFont(o); return g.measureText(t).width; };
    const clip = (t, o, max) => {
      if (max == null || width(t, o) <= max) return t;
      let s = t;
      while (s.length > 1 && width(`${s}…`, o) > max) s = s.slice(0, -1);
      return `${s.trimEnd()}…`;
    };
    const words = [];
    // One piece of text, its middle at y, cut with an ellipsis where it would
    // run past `o.max`. The width drawn.
    const put = (t, x, y, o = {}) => {
      const s = clip(String(t), o, o.max);
      setFont(o);
      g.fillStyle = o.col || C.ink;
      g.textAlign = o.align || 'left';
      g.textBaseline = 'middle';
      g.fillText(s, x, y);
      if (!o.quiet) words.push(s);
      return g.measureText(s).width;
    };
    const rect = (x, y, w, h, fill) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
    const hline = (x1, x2, y, col) => rect(x1, y, x2 - x1, 1, col);
    const vline = (x, y1, y2, col) => rect(x, y1, 1, y2 - y1, col);

    // The foot's paragraphs, wrapped to the width: runs of one look each, cut
    // at spaces (a no-break space keeps a setting with its value).
    const nb = s => String(s).replace(/ /g, ' ');
    const muted = { size: 12, col: C.muted }, strong = { size: 12, bold: true, col: C.ink };
    const kicker = t => ({ t, size: 10, bold: true, col: C.accent, kick: true });
    const paras = [
      [kicker('NET'), { t: '  ', ...muted }, { t: S.net, ...strong }, { t: '      ', ...muted },
       kicker('FREQUENCY'), { t: '  ', ...muted }, { t: S.freq[0], ...strong }, { t: ` ${S.freq[1]}`, ...muted }],
      S.settings.flatMap(([key, v], i) => [
        ...(i ? [{ t: ' · ', ...muted }] : []), { t: `${nb(key)} `, ...muted }, { t: nb(v), ...strong }]),
      [
        ...(S.rm == null ? [] : S.own > 0.05
          ? [{ t: `Radio Mobile has no ✦ terms (${S.own.toFixed(1)} dB here), so its `, ...muted }, { t: 'Rx relative', ...strong },
             { t: ' should read about ', ...muted }, { t: `${signed(S.rm, 1)} dB`, ...strong }, { t: '. ', ...muted }]
          : [{ t: 'Radio Mobile runs the same Longley–Rice: its ', ...muted }, { t: 'Rx relative', ...strong },
             { t: ' should read about ', ...muted }, { t: `${signed(S.rm, 1)} dB`, ...strong }, { t: '. ', ...muted }]),
        ...S.marks.map(m => ({ t: `${m.replace(/[.\s]*$/, '.')} `, ...muted })),
        { t: '✦ Flood-Net only. Indicative only.', ...muted },
      ],
      // The datum's line: a figure and its datum kept on one line.
      S.heights.map(r => ({ t: r.b ? nb(r.t) : r.t, ...(r.b ? strong : muted) })),
    ];
    const footW = W - 2 * pad - 2;
    const wrap = runs => {
      const lines = [[]];
      let x = 0;
      for (const r of runs) {
        for (const piece of r.t.split(/( +)/)) {
          if (!piece) continue;
          const w = width(piece, r);
          const blank = /^ +$/.test(piece);
          if (x + w > footW && x > 0 && !blank) { lines.push([]); x = 0; }
          if (blank && x === 0) continue;
          lines[lines.length - 1].push({ ...r, t: piece, x });
          x += w;
        }
      }
      return lines;
    };
    const laid = paras.map(wrap);
    const footH = pad * 2 + laid.reduce((t, ls) => t + ls.length * line, 0) + (laid.length - 1) * 3;

    const chartH = chart ? Math.round(chart.h * W / chart.w) : 0;
    const endsH = endHead + meterH + S.tx.rows.length * endRow + 6;
    const H = head + 3 * row + chartH + endsH + footH + 1;
    c.width = W * k; c.height = H * k;
    g.setTransform(k, 0, 0, k, 0, 0);
    rect(0, 0, W, H, '#ffffff');

    // The heading: the path at the left, the answer at the right — drawn
    // right to left, so the path's names get what is left over.
    rect(0, 0, W, head, C.navy);
    const my = head / 2;
    const fig = rep.margin == null ? 'not computed' : `${signed(rep.margin, 1)} dB`;
    let rx = W - 12;
    if (rep.band) {
      const label = rep.band.label.toUpperCase();
      const o = { size: 10.5, bold: true, kick: true };
      const cw = width(label, o) + 14;
      g.fillStyle = tone[rep.band.cls];
      g.beginPath();
      if (g.roundRect) g.roundRect(rx - cw, my - 10, cw, 20, 3); else g.rect(rx - cw, my - 10, cw, 20);
      g.fill();
      put(label, rx - cw / 2, my + 0.5, { ...o, col: '#ffffff', align: 'center', quiet: true });
      rx -= cw + 9;
    }
    rx -= put(fig, rx, my, { size: 18, bold: true, col: '#ffffff', align: 'right', quiet: true }) + 9;
    rx -= put('FADE MARGIN', rx, my, { size: 10, bold: true, col: C.kick, kick: true, align: 'right', quiet: true });
    let lx = 12;
    lx += put('RADIO LINK', lx, my, { size: 10, bold: true, col: C.kick, kick: true }) + 10;
    const stamp = `Flood-Net, ${rep.stamp}`;
    const stampO = { size: 11, col: C.navySub };
    const room = rx - 24 - lx, stampW = width(stamp, stampO) + 12;
    const nameW = put(`${rep.a.name} → ${rep.b.name}`, lx, my, { size: 16, bold: true, col: '#ffffff', max: room - (room - stampW > 160 ? stampW : 0) });
    if (room - nameW >= stampW) put(stamp, lx + nameW + 12, my + 1, stampO);
    // The answer after the path, in reading order.
    words.push('FADE MARGIN', fig);
    if (rep.band) words.push(rep.band.label.toUpperCase());

    // Radio Mobile's three rows of five.
    const cw = W / 5;
    S.grid.forEach((r, ri) => {
      const y = head + ri * row;
      r.forEach((cell, i) => {
        const x = i * cw;
        rect(x, y, cw, row, cell.hot && cell.tone ? tint[2] : tint[0]);
        if (i) vline(x, y, y + row, tint[1]);
        const vo = { size: 14, bold: true, col: cell.tone && (cell.hot || cell.tone !== 'ok') ? tone[cell.tone] : C.ink };
        const vw = Math.min(width(cell.v, vo), cw - 16);
        const lo = { size: 12, col: C.muted };
        const fw = cell.flag ? width(` ${cell.flag}`, { size: 12, bold: true }) : 0;
        const lw = put(cell.k, x + 8, y + row / 2, { ...lo, max: cw - 16 - vw - 8 - fw });
        if (cell.flag) put(cell.flag, x + 8 + lw + 4, y + row / 2, { size: 12, bold: true, col: C.accent });
        put(cell.v, x + cw - 8, y + row / 2, { ...vo, align: 'right', max: cw - 16 });
      });
      if (ri) hline(0, W, y, tint[1]);
    });
    let y = head + 3 * row;
    hline(0, W, y - 1, tint[1]);

    // The chart, as drawn for the compact summary.
    if (chart) { g.drawImage(chart.img, 0, y, W, chartH); y += chartH; }

    // The two ends, row for row: the name, the meter, then Radio Mobile's rows.
    hline(0, W, y, C.line);
    const hw = W / 2;
    const top = y;
    const meterAt = (m, x, my_) => {
      const { seg, gap, h } = METER;
      for (let i = 0; i < S_SEGMENTS; i++) {
        const over = i >= 9, lit = !!m && i < m.lit;
        g.fillStyle = lit ? (over ? '#d8463a' : '#2a9d50') : (over ? '#f2d8d4' : '#dfe5ec');
        const sx = x + i * (seg + gap);
        g.beginPath();
        if (g.roundRect) g.roundRect(sx, my_ - h / 2, seg, h, 2); else g.rect(sx, my_ - h / 2, seg, h);
        g.fill();
      }
    };
    const ends = [[S.tx, 'TX'], [S.rx, 'RX']];
    ends.forEach(([P, label], s) => {
      const x0 = s * hw, x1 = x0 + hw - 10;
      const hy = top + endHead / 2 + 2;
      let x = x0 + 10;
      x += put(label, x, hy, { size: 10, bold: true, col: C.accent, kick: true }) + 9;
      const roleO = { size: 11, col: C.faint };
      const roleW = P.role ? Math.min(width(P.role, roleO), (x1 - x) * 0.4) + 9 : 0;
      const nw = put(P.name, x, hy, { size: 15, bold: true, max: x1 - x - roleW });
      if (P.role) put(P.role, x + nw + 9, hy + 1, { ...roleO, max: x1 - x - nw - 9 });
      const my_ = top + endHead + meterH / 2;
      meterAt(P.meter, x0 + 10, my_);
      put(P.meter ? P.meter.label : '—', x1, my_, { size: 15, bold: true, col: P.meter ? C.ink : C.faint, align: 'right' });
    });
    const v1At = Math.round(hw * 0.34);
    S.tx.rows.forEach((_, i) => {
      const ry = top + endHead + meterH + i * endRow;
      ends.forEach(([P], s) => {
        const [key, v1, v2] = P.rows[i];
        const x0 = s * hw, x1 = x0 + hw - 10, vx = x0 + v1At;
        hline(x0, x0 + hw, ry, C.rule);
        const cy = ry + endRow / 2;
        put(key, x0 + 10, cy, { size: 12, col: C.muted, max: vx - x0 - 18 });
        const v2W = v2 ? Math.min(width(v2, { size: 13 }), x1 - vx - 60) : 0;
        put(v1, vx, cy, { size: 13, bold: true, max: x1 - vx - (v2 ? v2W + 10 : 0) });
        if (v2) put(v2, x1, cy, { size: 13, align: 'right', max: v2W });
      });
    });
    vline(hw, top, top + endsH, C.line);
    y = top + endsH;

    // The foot.
    hline(0, W, y, C.line);
    rect(0, y + 1, W, footH, C.soft);
    let fy = y + 1 + pad;
    laid.forEach((ls, pi) => {
      words.push(paras[pi].map(r => r.t).join('').replace(/ /g, ' ').trim());
      ls.forEach(pieces => {
        pieces.forEach(p => put(p.t, pad + 1 + p.x, fy + line / 2, { ...p, quiet: true }));
        fy += line;
      });
      fy += 3;
    });

    // A frame round it all, as the window has.
    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    return { canvas: c, w: W, h: H, words };
  }

  // A file, saved — the fallback when the clipboard is refused.
  function saveFile(blob, name) {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: floodnetName(name) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // The clipboard, the old way: a copy event that writes what it is given.
  // For a browser without the asynchronous clipboard, or one that refused it.
  function copyByEvent(html, text) {
    const put = e => {
      e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
    };
    document.addEventListener('copy', put, true);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.removeEventListener('copy', put, true);
    return ok;
  }

  // Built while the press is still the page's gesture: the item takes the
  // picture as a promise, so drawing it does not use the gesture up first.
  function clipboardWrite(parts) {
    if (!(navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined')) {
      return Promise.reject(new Error('no asynchronous clipboard'));
    }
    try { return navigator.clipboard.write([new ClipboardItem(parts)]); } catch (e) { return Promise.reject(e); }
  }

  // The two documents: all of it (the report), and the path laid out as Radio
  // Mobile's Radio Link window (the summary). The summary's chart is drawn
  // bare inside it; the picture alone on the clipboard keeps its heading, for
  // whatever takes only that. The same window in brief is a picture of its own
  // (copyCompact).
  //
  // There were two, 📋 Copy for a report (every figure, in plain tables) and
  // 📄 Copy a summary (the window); the window read better, so 📄 Copy for a
  // report is now the window with every figure under it in its dress, and
  // the plain one has gone. reportHtml and reportText stay, for the check
  // that reads the rows they are written from.
  const COPIES = {
    report: { text: r => summaryText(r, true), html: (r, p) => summaryHtml(r, p, true), chart: { bare: true }, file: '-report', what: 'report',
              done: 'Copied: the report — the Radio Link window and every figure behind the fade margin. Paste it into Word or an email.' },
  };
  function copyReport() {
    const c = COPIES.report;
    const rep = reportOf();
    if (!rep) { Toast.show('Nothing to copy yet — the profile is still being drawn.'); return; }
    const pic = paperPicture(rep);
    const text = c.text(rep);
    const inDoc = c.chart ? paperPicture(rep, c.chart) : pic;
    const html = inDoc.then(p => c.html(rep, p), () => c.html(rep, null));
    const done = () => Toast.show(c.done, { kind: 'done' });
    clipboardWrite({
      'text/html': html.then(h => new Blob([h], { type: 'text/html' })),
      'text/plain': new Blob([text], { type: 'text/plain' }),
      'image/png': pic.then(p => p.blob),
    }).then(done, () => html.then(h => {
      if (copyByEvent(h, text)) { done(); return; }
      // Neither way was allowed: the same document, saved, opens in Word.
      saveFile(new Blob([`<!doctype html><meta charset="utf-8"><title>${esc(rep.heading)}</title>${h}`], { type: 'text/html' }), `${rep.file}${c.file}.html`);
      Toast.show(`The browser would not copy, so the ${c.what} was saved as a file instead — it opens in Word.`, { kind: 'note' });
    }));
  }

  function copySummary() { copyReport(); }
  // 🗒️ The window in brief, as one picture and nothing else: given a document
  // or text beside it, Teams and the chat programs paste those instead, and a
  // document comes apart there. Where the browser will not copy a picture, it
  // is saved as a file.
  function copyCompact() {
    const rep = reportOf();
    if (!rep) { Toast.show('Nothing to copy yet — the profile is still being drawn.'); return; }
    const pic = paperPicture(rep, COMPACT_CHART).catch(() => null).then(chart => compactPicture(rep, chart));
    clipboardWrite({ 'image/png': pic.then(p => p.blob) }).then(
      () => Toast.show('Copied: the compact summary, as a picture. Paste it into Teams, Word or an email — it lands just as it looks.', { kind: 'done' }),
      () => pic.then(p => {
        saveFile(p.blob, `${rep.file}-compact.png`);
        Toast.show('The browser would not copy a picture, so the compact summary was saved as a file instead.', { kind: 'note' });
      }, e => Toast.show(e.message, { kind: 'failed' })));
  }

  function copyChart() {
    const rep = reportOf();
    if (!rep) { Toast.show('Nothing to copy yet — the profile is still being drawn.'); return; }
    const pic = paperPicture(rep);
    clipboardWrite({ 'image/png': pic.then(p => p.blob) }).then(
      () => Toast.show('Copied the chart. Paste it into Word or an email.', { kind: 'done' }),
      () => pic.then(p => {
        saveFile(p.blob, `${rep.file}.png`);
        Toast.show('The browser would not copy a picture, so the chart was saved as a file instead.', { kind: 'note' });
      }, e => Toast.show(e.message, { kind: 'failed' })));
  }

  function downloadChart() {
    const rep = reportOf();
    if (!rep) { Toast.show('Nothing to save yet — the profile is still being drawn.'); return; }
    paperPicture(rep).then(p => saveFile(p.blob, `${rep.file}.png`), e => Toast.show(e.message, { kind: 'failed' }));
  }

  // The card is the radio path's when the line is a path clicked on the map
  // (MapBackbone.section): its title says which kind of path, and the note
  // beside it names the two ends — the way round the profile is drawn now,
  // which ⇄ may have turned from the way it was clicked.
  function panelHtml() {
    const sh = target();
    if (!sh) return '';
    const rp = typeof MapBackbone !== 'undefined' ? MapBackbone.section() : null;
    // The body first: it is what works the margin out, and the band over it
    // quotes it.
    const body = bodyHtml(rp);
    return `
      <details class="path-panel rl" ${P().open ? 'open' : ''}
               ontoggle="PathProfile.setOpen(this.open)">
        ${bandHtml(sh, rp)}
        <div class="path-body">${body}</div>
      </details>`;
  }

  // No line to profile. The card used to not be there at all until there was
  // one, which was tidy under the map and is a mystery in the side panel: a
  // card nobody has seen is a feature nobody knows to ask for, and the way to
  // ask for this one — draw something, or click something — is on the map, not
  // on the card. So it is always there, and with nothing to draw it says how to
  // get something drawn. It says where the line is drawn rather than where the
  // ✏️ is, because where the ✏️ is — the side panel's strip, or a phone's rail —
  // is the side panel's business and can move again.
  function emptyHtml() {
    const lb = typeof LinkBudget !== 'undefined' && LinkBudget.endName ? LinkBudget : null;
    const named = w => ({ name: (lb && lb.endName(w)) || 'not set' });
    return `
      <div class="rl-band path-empty-head">
        <div class="rl-band-l">
          <h3 id="path-card-title" class="rl-kick">Elevation profile</h3>
          <span class="rl-band-path">No path yet</span>
        </div>
      </div>
      ${rlEndsBareHtml(named('a'), named('b'))}
      <p class="small path-empty">
        Find a station at each end above, draw a <strong>Line</strong> on the map with ✏️
        <strong>Draw &amp; measure</strong>, or click a radio path between two stations, and the ground
        between the two ends is drawn here — with the line of sight, the Fresnel zone over it, what
        stands in the way and the fade margin.
      </p>`;
  }

  function rerender() {
    const el = document.getElementById('path-profile-panel');
    if (!el) return;
    const sh = target();
    // The chart about to be thrown away is the one the cursor was reading, and
    // the marker it put on the map would otherwise outlive it — pointing at a
    // distance along a path that may not be the current one any more.
    hoverGeom = null;
    MapDraw.clearProfilePoint();
    sigStop();
    sigGeom = null;
    el.hidden = false;
    // Focus in the card goes with the markup it was on, and the card is
    // redrawn whenever the ground or the cover arrives — so a keyboard user
    // who opened it, or was sent to it, would find themselves on the page.
    // It goes back to the same control, or failing that to the card's header.
    //
    // And what was in that box, if it was one: the boxes commit on `change`,
    // so a figure half-typed when the cover landed would otherwise go back to
    // the old one under the caret (LinkBudget's keepFocus, and its reasons).
    // Not when the repaint is that box's own change being drawn — the box
    // then shows the figure as it was taken, the default back for a blank.
    const f = document.activeElement;
    const back = f && f !== el && el.contains(f) ? (f.id || 'summary') : '';
    const typed = back && f.tagName === 'INPUT' && f !== committed ? f.value : null;
    committed = null;
    shown = null;
    // The two ends' search boxes are the link budget's (LinkBudget.findHtml),
    // kept up to date by it as they are typed in, and a box being typed in is
    // never redrawn under the caret — so the boxes there are now are carried
    // across this repaint whole, into the places the new markup has for them.
    const finds = {};
    for (const h of el.querySelectorAll('[data-lb-find]')) finds[h.dataset.lbFind] = h;
    el.innerHTML = sh ? panelHtml() : emptyHtml();
    for (const h of el.querySelectorAll('[data-lb-find]')) {
      const old = finds[h.dataset.lbFind];
      if (old && old !== h) h.replaceWith(old);
    }
    syncToolbar();
    if (back) {
      const to = (back !== 'summary' && document.getElementById(back)) || el.querySelector('summary');
      if (to && typed != null && to.id === back && to.value !== typed) to.value = typed;
      if (to) to.focus({ preventScroll: true });
    }
    // The full-screen view, from what the card was just drawn from.
    if (full) fullPaint();
    // A flip re-walks the terrain, so the button that was pressed is replaced
    // twice — by the "Sampling…" line and then by the new chart's own button.
    // Focus goes back to it once it exists again, so a keyboard user can flip
    // and flip back without hunting for it — on the card or full screen,
    // whichever it was pressed in.
    if (refocusFlip) {
      const btn = document.getElementById(refocusFlip);
      if (btn) { btn.focus(); refocusFlip = null; }
      else if (cur.status !== 'loading') refocusFlip = null;
    }
    // The signal's losses, if this chart's are priced already; otherwise the
    // pricing chartSvg started pours them in when it finishes.
    sigFill();
    fitCard(el);
    // Draw & measure's rows quote the same settings this card was just drawn
    // from (a radio typed over, the cover switched, the model changed).
    if (typeof MapDraw !== 'undefined' && MapDraw.figuresCheck) MapDraw.figuresCheck();
  }

  // The card's chart is drawn at its column's width, and that is only known
  // once the card is in the page — so a first paint, or a column that has
  // changed width since (the pane dragged, the window turned, the cards moved
  // under the map, the pane shown after the chart was drawn in it hidden),
  // draws it again at the width it now has. Within 24 px it is left as it is:
  // the SVG stretches that far without its labels visibly changing size, and
  // a scrollbar coming and going with the chart's new height is never enough
  // to redraw it again. The observer also fires for every change of height,
  // which costs a measurement and nothing more.
  function fitCard(el) {
    if (typeof ResizeObserver !== 'undefined' && (!cardWatch || cardWatch.el !== el)) {
      if (cardWatch) { cardWatch.ro.disconnect(); clearTimeout(cardWatch.t); }
      const watch = { el, t: 0, ro: null };
      watch.ro = new ResizeObserver(() => {
        clearTimeout(watch.t);
        watch.t = setTimeout(() => { if (el.isConnected) fitCard(el); }, 150);
      });
      watch.ro.observe(el);
      cardWatch = watch;
    }
    const wrap = full ? null : el.querySelector('.path-chart-wrap');
    const w = wrap ? Math.floor(wrap.clientWidth) : 0;
    if (w && Math.abs(w - (cardW || 920)) > 24) { cardW = w; rerender(); }
  }

  return {
    sync, rerender, toolbarHtml, figure, figureKey, toCard,

    // ── the cursor's three doors ──
    // A pointer over the chart. The SVG is drawn in viewBox units and stretched
    // to whatever width the panel gives it, so a client x has to come back
    // through that scale before it can be compared with anything the chart was
    // built from.
    hoverEvent(ev) {
      const g = hoverGeom;
      if (!g) return;
      const svg = ev.target && ev.target.ownerSVGElement;
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const ux = (ev.clientX - r.left) * (g.W / r.width);
      // Measured from A across to B: the plot runs on past both (pathBeyond).
      hoverAt((ux - g.xA) / ((g.xB - g.xA) || 1) * g.D);
    },

    // A distance along the path, in metres. MapDraw calls this when the pointer
    // runs along the line on the map.
    hoverAt,

    hoverOff() { hideCursor(); },

    // The chart, full screen (see "full screen"); Modal.close() puts it back.
    openFull,
    isFull() { return !!full; },

    // The path for a report (see "copy for a report"): all of it, its top
    // (the summary), the chart alone, or the chart saved as a file.
    copyReport, copySummary, copyCompact, copyChart, downloadChart,
    // What a copy would carry, for anything that wants to check it: the plain
    // text, the document without its picture, the same two for the summary
    // with the figures it lays out, the figures the compact picture lays out,
    // the rows all are written from, and the paper chart's SVG. Null with no
    // single-hop profile drawn.
    report() {
      const r = reportOf();
      if (!r) return null;
      const p = paperSvg(r);
      return { text: reportText(r), html: reportHtml(r, null),
               brief: { text: summaryText(r), html: summaryHtml(r, null), rows: summaryOf(r) },
               full: { text: summaryText(r, true), html: summaryHtml(r, null, true) },
               compact: { rows: compactOf(r) },
               rows: r, svg: p ? p.svg : null };
    },
    // The compact picture as 🗒️ would copy it: { w, h, words } — its size in
    // picture points (the PNG is twice that) and every piece of text drawn on
    // it, in reading order. Null with no single-hop profile drawn.
    async compactPicture() {
      const r = reportOf();
      if (!r) return null;
      const chart = await paperPicture(r, COMPACT_CHART).catch(() => null);
      const p = await compactPicture(r, chart);
      return { w: p.w, h: p.h, words: p.words, chart: !!chart };
    },

    // The fade margin the readout is quoting, for anything that wants to
    // check it: A → B, off the path loss the chart was priced with, the
    // obstruction already in it, and `ends` in that order. Null when the card
    // has none to quote — no single-hop profile drawn, an end that is not a
    // station, a term not on file.
    shownMargin() {
      const s = shown;
      if (!s || s.flat) return null;
      const r = profileMargin(s.an, s.a, s.b);
      return r.m == null ? null : {
        margin: r.m, verdict: s.an.verdict,
        // A finder's proposed site has no station behind it (radioPlace).
        ends: [s.a.station ? s.a.station.id : null, s.b.station ? s.b.station.id : null],
        placed: [s.a.placed ? s.a.placed.by : null, s.b.placed ? s.b.placed.by : null],
      };
    },

    setOpen(v) { P().open = !!v; },
    // The signal's ⏸ / ▶. Remembered: an animation somebody stopped stays
    // stopped. With nothing chosen it plays, unless the system asks for less
    // motion — then it holds, and ▶ is still there to ask for it.
    signalToggle() {
      P().signal = sigPlaying() ? 'still' : 'play';
      try { localStorage.setItem('mn-path-signal', P().signal); } catch (_) {}
      const btn = document.getElementById('path-sig-toggle');
      if (btn) btn.textContent = sigPlaying() ? '⏸ Pause' : '▶ Play';
      sigStart();
    },
    // What the signal was priced at, for anything that wants to check it: the
    // margins along the line A → B, or null before they are priced.
    signalState() {
      const g = sigGeom;
      return g && g.m ? { m: g.m.slice(), end: g.end, at: sigAt,
                          playing: sigPlaying(), running: !!sigRaf, inView: sigInView,
                          colour: sigColour } : null;
    },
    // The profiled line, turned round (MapDraw.flipLine has the reasons).
    flip() {
      const sh = target();
      if (!sh) return;
      refocusFlip = full ? 'path-full-flip' : 'path-flip';
      MapDraw.flipLine(sh.id);
    },
    // One of an end's radio figures, typed on this card. It goes to the
    // site's own figures (state.radio) rather than to this card, so the link
    // budget, the radio-path card and this one all price with it at once, and
    // it stays with the site when the line is turned round. Blank deletes it,
    // and the site's own figure is back.
    setRadio(which, k, v) {
      const sh = target();
      if (sh) writeRadio(endpoint(sh, which === 'B' ? 1 : 0).key, k, v);
    },
    // A box's change, from the page: held by the site the box is for now, and
    // written once focus has finished leaving the box (radioCommit), so a
    // press that moves the profile to another line cannot carry it there.
    typed(which, k, v) {
      const sh = target();
      if (sh) radioCommit(writeRadio, endpoint(sh, which === 'B' ? 1 : 0).key, k, v);
    },
    setAgl(which, v) { PathProfile.setRadio(which, 'agl_m', v); },
    // The radio link window's rows and its frequency, pressed: a box over the
    // card to type a figure of your own ("a figure of your own, from the window").
    editEnd,
    editFreq, startNew,
    // The frequency, which is one for every card, as the radio figures are.
    setFreq(v) {
      const n = Number(v);
      state.radio.freqMhz = String(v).trim() !== '' && isFinite(n) && n > 0 ? n : null;
      committed = document.activeElement;
      radioChanged();
    },
    // The ground-cover switch. Turning it on fetches for the profile in hand;
    // turning it off keeps what was fetched (it is cached anyway) and simply
    // stops analysing with it — and says so on the card.
    setCover(on) {
      P().cover = !!on;
      try { localStorage.setItem('mn-path-cover', on ? 'on' : 'off'); } catch (_) {}
      if (on && cur.status === 'ready' && cur.coverStatus !== 'ready') fetchCover(cur.sig);
      rerender();
      announce();
    },
    setCoverHeight(code, v) {
      LandCover.setHeight(code, v);
      rerender();
      announce();
    },
    resetCoverHeights() {
      LandCover.resetHeights();
      rerender();
      announce();
    },
    refresh() { cur.sig = null; sync(); },

    // The second opinion, asked for rather than fetched with the profile.
    askElvis,
    elvisState() { return { status: cur.elvisStatus, error: cur.elvisError, res: cur.elvis }; },
    // The cover layer's state, for anything that wants to say what it saw.
    coverState() { return { status: cur.coverStatus, error: cur.coverError, res: cur.cover }; },
    // What the link budget quotes for its terrain and cover lines: the analysis
    // of the same two points, or null when there isn't one.
    analysisFor(latA, lonA, latB, lonB, opt) {
      if (cur.status !== 'ready' || !cur.prof) return null;
      const sh = target();
      if (!sh || sh.pts.length !== 2) return null;
      const near = (p, lat, lon) => Math.abs(p[0] - lat) < 1e-4 && Math.abs(p[1] - lon) < 1e-4;
      const same = near(sh.pts[0], latA, lonA) && near(sh.pts[1], latB, lonB);
      // The line may have been drawn the other way round to the way the budget
      // named its ends; the profile runs along the line, so the ends' heights
      // and antennas swap with it rather than being applied to the wrong end.
      const flipped = near(sh.pts[0], latB, lonB) && near(sh.pts[1], latA, lonA);
      if (!same && !flipped) return null;
      const cov = coverFor();
      const an = pathAnalyse(cur.prof, flipped
        ? { ...opt, ...cov, elevA: opt.elevB, elevB: opt.elevA, aglA: opt.aglB, aglB: opt.aglA }
        : { ...opt, ...cov });
      if (!an.ok) return null;
      // The caller gets its *own* analysis back — its frequency, its antenna
      // heights — which is the point of passing them in. But the chart on
      // screen is drawn from this panel's form, and the two can disagree about
      // the same hop. So the settings behind the picture ride along, in the
      // caller's A→B order, and a card quoting this can say when they differ
      // rather than printing a verdict the chart above it contradicts.
      //
      // The ground at each end rides along for the same reason, and it is the
      // one that bites hardest: the chart takes a station's surveyed
      // `elevation_ahd` and otherwise the profile's own sample of the terrain,
      // while a caller can hand in a height of its own — a single-point tile
      // sample at a different zoom, say. Two different ground heights are two
      // different lines of sight, so the same hop can come back clear here and
      // obstructed on the picture, with nothing above saying why. Resolved
      // exactly as pathAnalyse resolves it for the chart's own call, so the two
      // agree whenever they should.
      const ea = endpoint(sh, 0), eb = endpoint(sh, 1);
      const g = cur.prof.terrain_m;
      const drawn = {
        fMhz: freqFor(ea, eb),
        aglA: ea.agl,
        aglB: eb.agl,
        groundA: ea.elev != null ? ea.elev : g[0],
        groundB: eb.elev != null ? eb.elev : g[g.length - 1],
      };
      // When the budget's ends are flipped relative to the line, its A is the
      // line's B: the terminal-cover figures come back in the caller's order
      // already (pathAnalyse was called with the swapped heights, and it reads
      // cover off the profile's own ends), so only the drawn settings swap.
      if (flipped) {
        const t = an.coverA; an.coverA = an.coverB; an.coverB = t;
        const r = an.R_A; an.R_A = an.R_B; an.R_B = r;
        const c = an.clutterA_db; an.clutterA_db = an.clutterB_db; an.clutterB_db = c;
        const e = an.elevA_deg; an.elevA_deg = an.elevB_deg; an.elevB_deg = e;
      }
      an.chart = flipped
        ? { fMhz: drawn.fMhz,
            aglA: drawn.aglB, aglB: drawn.aglA,
            groundA: drawn.groundB, groundB: drawn.groundA }
        : drawn;
      an.chartFlipped = flipped;
      return an;
    },
    target,
  };
})();
