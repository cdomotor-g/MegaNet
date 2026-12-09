// MegaNet — multipath.js
//
//   Multipath   the arithmetic behind 〰️ Echoes, the Radio tool that shows a
//               station's signal bouncing off the land on its way to the next
//               hop: where the ground could throw a copy of the signal towards
//               the receiver, how much longer and how much weaker each copy's
//               path is, what the copies do to the signal when they add up at
//               the receiver, and what that would do to ALERT frames.
//
// After core.js. No DOM, no `state`, nothing at load: test/multipath.mjs runs
// this file in Node's vm beside propagation-physics.js and bit-model.js, whose
// frame (BitModel.air, judge, ber) and seeded generator (PropPhysics.rng) the
// packet model reads at call time. map-multipath.js is the tool; this is only
// the sums.
//
// ── What it does ─────────────────────────────────────────────────────────────
// It is a ray tracer of the simplest honest kind, over the ~30 m terrain tiles
// resampled to a lattice a few hundred metres apart (Terrain.grid):
//
//   1. Every lattice point is a small tilted mirror. Its tilt is the slope of
//      the ground there, from its neighbours. Heights are bent down by the
//      earth's bulge as seen from the transmitter (k = 4/3, the standard
//      atmosphere), so a flat-earth sum over them is the curved-earth answer.
//   2. A point is a candidate when the signal from the transmitter, bounced
//      off that mirror as off a real one (the angle in equals the angle out),
//      leaves within a couple of degrees of the receiver. The tolerance is
//      the terrain model's own roughness plus the spread a mirror only a few
//      hundred metres across throws at a 2 m wavelength.
//   3. A candidate stands only if the transmitter can see it and it can see
//      the receiver — each leg's worst obstruction priced as a knife edge
//      (ITU-R P.526's J(v)), and dropped past 20 dB.
//   4. Neighbouring candidates are one patch of ground, one echo: its point
//      is the strongest of them, its size all of them together.
//
// Each echo's strength, against the direct signal, is the product of:
//   * the ground's reflection at that angle — Fresnel's equation for vertical
//     polarisation (the network's antennas stand upright) on average ground,
//     εr 15, σ 0.005 S/m (ITU-R P.527), in the patch's own tilted frame;
//   * how smooth the patch is at that angle (the Rayleigh roughness factor
//     on the heights' scatter round the patch's slope), never below 0.1:
//     rough ground still throws some signal back, scattered;
//   * how much of the first Fresnel zone on the ground the patch fills — a
//     patch smaller than the zone throws back proportionally less;
//   * the longer path (spreading over d1 + d2 rather than d) and both legs'
//     obstruction;
//   * divided by the direct path's own obstruction, so an echo off a hillside
//     can be *stronger* than a direct path that is blocked.
// Every one of those is a model and the panel says so. What is solid is the
// geometry: where the patch is, how much longer the bounce is, and so how late
// its copy arrives — light covers 300 m in a microsecond.
//
// ── What the echoes do ───────────────────────────────────────────────────────
// At 300 baud a bit lasts 3,333 µs, which is light going 1,000 km. An echo off
// a hill tens of kilometres away is tens of microseconds late — about 1% of a
// bit — so it never lands on the tail of the bit before. What it does do is
// add to the direct signal or cancel it, depending on how many half
// wavelengths (a metre at 151.5 MHz) longer its path is. That cannot be known
// from 30 m terrain, and it changes with the weather anyway: the air's bending
// (k) moves the bounce by metres over tens of kilometres. So the fades are
// given as a spread — the signal over every way the echoes could line up —
// and the packet model runs frames across that spread (fades()).
//
// Exposes: C, GROUND, BIT_US, TONES_HZ, K_STD, gammaV, jv, trace, fades,
//          frames, timing, phasorAmp, mulberry, groundAt, delaySpread.

const Multipath = (function () {
  const C = 299792458;                  // m/s
  const R_E = 6371000;                  // m
  const K_STD = 4 / 3;
  const GROUND = { er: 15, sigma: 0.005 };   // ITU-R P.527 "average ground"
  const BIT_US = 1e6 / 300;             // 3,333 µs
  const TONES_HZ = { mark: 1300.8, space: 2109.4 };
  const D2R = Math.PI / 180;

  // ── Small helpers ─────────────────────────────────────────────────────────

  // ITU-R P.526 single knife edge, ~6 dB at grazing. path-profile.js has the
  // same formula (knifeEdgeDb); restated here so this file stands alone.
  function jv(v) {
    if (v <= -0.78) return 0;
    return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
  }

  const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2));
  const unmerc = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / D2R;

  // Complex numbers as [re, im], only as much as Fresnel's equation needs.
  const cMul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cDiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
  function cSqrt(a) {
    const r = Math.hypot(a[0], a[1]);
    const re = Math.sqrt((r + a[0]) / 2);
    const im = Math.sqrt(Math.max(0, (r - a[0]) / 2)) * (a[1] < 0 ? -1 : 1);
    return [re, im];
  }

  // The ground's reflection coefficient for vertical polarisation at a
  // grazing angle psi (radians above the surface): { mag, phase }. 1 at
  // grazing, a dip at the pseudo-Brewster angle (~14° on average ground at
  // VHF), climbing again towards straight down.
  function gammaV(psi, fMhz, g) {
    const G_ = g || GROUND;
    const lam = C / (fMhz * 1e6);
    const ec = [G_.er, -60 * G_.sigma * lam];
    const s = Math.sin(psi), c2 = Math.cos(psi) ** 2;
    const root = cSqrt([ec[0] - c2, ec[1]]);
    const es = [ec[0] * s, ec[1] * s];
    const g_ = cDiv([es[0] - root[0], es[1] - root[1]], [es[0] + root[0], es[1] + root[1]]);
    return { mag: Math.hypot(g_[0], g_[1]), phase: Math.atan2(g_[1], g_[0]) };
  }

  // ── The lattice, in metres round the transmitter ─────────────────────────
  // x east, y north, from the transmitter, by the equirectangular rule at each
  // point's own latitude; z the ground less the earth's bulge as the
  // transmitter sees it. Good to a fraction of a percent over 150 km, and
  // every length that matters is a difference of two lengths measured the
  // same way.
  function lattice(G, tx, k) {
    const { nx, ny, elev, box } = G;
    const yN = merc(box.north), yS = merc(box.south);
    const lats = new Float64Array(ny), lons = new Float64Array(nx);
    for (let j = 0; j < ny; j++) lats[j] = unmerc(yN + (yS - yN) * j / (ny - 1));
    for (let i = 0; i < nx; i++) lons[i] = box.west + (box.east - box.west) * i / (nx - 1);
    const X = new Float64Array(nx * ny), Y = new Float64Array(nx * ny), Z = new Float64Array(nx * ny);
    const curve = 2 * k * R_E;
    for (let j = 0; j < ny; j++) {
      const cl = Math.cos(lats[j] * D2R);
      const y = (lats[j] - tx.lat) * D2R * R_E;
      for (let i = 0; i < nx; i++) {
        const n = j * nx + i;
        const x = (lons[i] - tx.lon) * D2R * R_E * cl;
        X[n] = x; Y[n] = y;
        const e = elev[n];
        Z[n] = Number.isFinite(e) ? e - (x * x + y * y) / curve : NaN;
      }
    }
    // A point's place in the lattice, fractional, from its lat/lon.
    function ij(lat, lon) {
      const fi = (lon - box.west) / (box.east - box.west) * (nx - 1);
      const fj = (merc(lat) - yN) / (yS - yN) * (ny - 1);
      return [fi, fj];
    }
    function llOf(x, y) {
      const lat = tx.lat + y / R_E / D2R;
      const lon = tx.lon + x / (R_E * Math.cos(lat * D2R)) / D2R;
      return [lat, lon];
    }
    // Bilinear ground (bent), at a lat/lon; NaN off the lattice or in a hole.
    function zAt(lat, lon) {
      const [fi, fj] = ij(lat, lon);
      if (!(fi >= 0 && fj >= 0 && fi <= nx - 1 && fj <= ny - 1)) return NaN;
      const i0 = Math.min(nx - 2, Math.floor(fi)), j0 = Math.min(ny - 2, Math.floor(fj));
      const a = fi - i0, b = fj - j0;
      const e = (i, j) => elev[j * nx + i];
      const h = (1 - a) * (1 - b) * e(i0, j0) + a * (1 - b) * e(i0 + 1, j0)
              + (1 - a) * b * e(i0, j0 + 1) + a * b * e(i0 + 1, j0 + 1);
      const x = (lon - tx.lon) * D2R * R_E * Math.cos(lat * D2R);
      const y = (lat - tx.lat) * D2R * R_E;
      return h - (x * x + y * y) / curve;
    }
    // Spacing between neighbours, metres, at the middle of the lattice.
    const mid = Math.floor(ny / 2) * nx + Math.floor(nx / 2);
    const dx = Math.abs(X[mid + 1] - X[mid]) || 1;
    const dy = Math.abs(Y[mid + nx] - Y[mid]) || 1;
    return { X, Y, Z, lats, lons, ij, llOf, zAt, dx, dy, curve };
  }

  // A leg's worst obstruction, as v (Fresnel–Kirchhoff) and J(v) dB. From
  // a = [x, y, z] to b, sampled every `step` metres, the last `skipB` metres
  // before b left out (a leg that ends on the ground meets it there by
  // construction, and that is the reflection, not an obstruction), and the
  // first `skipA` after a: the lattice, a few hundred metres coarse, smooths
  // a summit down, and an antenna on one would otherwise stand in a pit dug
  // by its own neighbours' heights.
  function legLoss(L, a, b, lam, step, skipB, skipA) {
    const skA = skipA > 0 ? skipA : step;
    const dxy = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d = Math.hypot(dxy, b[2] - a[2]);
    if (!(dxy > step)) return { v: -Infinity, db: 0 };
    const n = Math.ceil(dxy / step);
    let vMax = -Infinity;
    for (let s = 1; s < n; s++) {
      const t = s / n;
      const d1 = dxy * t, d2 = dxy - d1;
      if (d2 < skipB || d1 < skA) continue;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const [lat, lon] = L.llOf(x, y);
      const g = L.zAt(lat, lon);
      if (!Number.isFinite(g)) continue;
      const line = a[2] + (b[2] - a[2]) * t;
      const h = g - line;
      const v = h * Math.sqrt(2 * (d1 + d2) / (lam * d1 * d2));
      if (v > vMax) vMax = v;
    }
    return { v: vMax, db: Number.isFinite(vMax) ? jv(vMax) : 0, d };
  }

  // ── The trace ─────────────────────────────────────────────────────────────
  //
  //   G    { nx, ny, elev (Float32Array, NaN for holes), box {west, east,
  //        south, north} } — Terrain.grid's answer with the box it was asked for
  //   tx   { lat, lon, ground, agl }   ground in metres, agl the antenna
  //   rx   { lat, lon, ground, agl }
  //   opt  { fMhz, radiusKm, k, tolDeg, maxPaths, minDb }
  //
  // Resolves nothing and fetches nothing: pure arithmetic over the lattice.
  // Returns { ok, error? , direct, paths[], scanned, candidates, lam, cell }.
  // Each path: { lat, lon, ground, x, y, d1, d2, dP (km from the transmitter
  // along the ground, for the ring), excess_m, delay_us, psi_deg, gamma,
  // rough, fill, legDb, rho, db, cells, turns }.
  function trace(G, tx, rx, opt) {
    const o = opt || {};
    const fMhz = o.fMhz > 0 ? o.fMhz : 151.5;
    const lam = C / (fMhz * 1e6);
    const k = o.k > 0 ? o.k : K_STD;
    const radius = (o.radiusKm > 0 ? o.radiusKm : 100) * 1000;
    const tolDeg = o.tolDeg > 0 ? o.tolDeg : 2;
    const maxPaths = o.maxPaths > 0 ? o.maxPaths : 12;
    const minDb = Number.isFinite(o.minDb) ? o.minDb : -30;
    if (!G || !G.elev || !(G.nx > 4) || !(G.ny > 4) || !G.box) return { ok: false, error: 'No terrain lattice.' };
    if (![tx, rx].every(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Number.isFinite(p.ground))) {
      return { ok: false, error: 'Both ends need a place and a ground height.' };
    }
    const L = lattice(G, tx, k);
    const { nx, ny } = G;
    const { X, Y, Z } = L;
    const cell = Math.max(L.dx, L.dy);
    const T = [0, 0, tx.ground + (tx.agl || 0)];
    const rxX = (rx.lon - tx.lon) * D2R * R_E * Math.cos(rx.lat * D2R);
    const rxY = (rx.lat - tx.lat) * D2R * R_E;
    const R = [rxX, rxY, rx.ground + (rx.agl || 0) - (rxX * rxX + rxY * rxY) / L.curve];
    const d0 = Math.hypot(R[0] - T[0], R[1] - T[1], R[2] - T[2]);
    if (!(d0 > cell)) return { ok: false, error: 'The two ends are too close together for the terrain lattice.' };

    // The direct path's own obstruction: every echo is measured against it.
    const dir = legLoss(L, T, R, lam, cell * 0.7, cell * 1.5, cell * 1.5);
    const a0 = Math.pow(10, -dir.db / 20);

    // The tolerance: the lattice's own slope error plus a patch's lobe.
    const tol = (tolDeg + (lam / cell) / D2R) * D2R;
    const near = 2.5 * cell;
    const cand = new Int32Array(nx * ny).fill(-1);
    const hits = [];
    let scanned = 0;
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const n = j * nx + i;
        const z = Z[n];
        if (!Number.isFinite(z)) continue;
        const x = X[n], y = Y[n];
        const rT = Math.hypot(x, y);
        if (rT > radius || rT < near) continue;
        if (Math.hypot(x - R[0], y - R[1]) < near) continue;
        const zE = Z[n + 1], zW = Z[n - 1], zS = Z[n + nx], zN = Z[n - nx];
        if (!(Number.isFinite(zE) && Number.isFinite(zW) && Number.isFinite(zS) && Number.isFinite(zN))) continue;
        scanned++;
        const gx = (zE - zW) / (X[n + 1] - X[n - 1]);
        const gy = (zN - zS) / (Y[n - nx] - Y[n + nx]);
        let nX = -gx, nY = -gy, nZ = 1;
        const nl = Math.hypot(nX, nY, nZ); nX /= nl; nY /= nl; nZ /= nl;
        let iX = x - T[0], iY = y - T[1], iZ = z - T[2];
        const il = Math.hypot(iX, iY, iZ); iX /= il; iY /= il; iZ /= il;
        const dIn = iX * nX + iY * nY + iZ * nZ;
        if (dIn >= 0) continue;                       // the back of the slope
        let oX = R[0] - x, oY = R[1] - y, oZ = R[2] - z;
        const ol = Math.hypot(oX, oY, oZ); oX /= ol; oY /= ol; oZ /= ol;
        if (oX * nX + oY * nY + oZ * nZ <= 0) continue;  // the receiver behind it
        const rX = iX - 2 * dIn * nX, rY = iY - 2 * dIn * nY, rZ = iZ - 2 * dIn * nZ;
        const cosA = Math.max(-1, Math.min(1, rX * oX + rY * oY + rZ * oZ));
        const ang = Math.acos(cosA);
        if (ang > 2 * tol) continue;
        hits.push({ n, i, j, w: Math.exp(-((ang / tol) ** 2)), psi: Math.asin(Math.min(1, -dIn)), nZ, d1: il, d2: ol });
      }
    }

    // Each candidate seen from both ends, or dropped.
    const skip = cell * 2.2;
    const step = cell * 0.7;
    const kept = [];
    for (const h of hits) {
      const P = [X[h.n], Y[h.n], Z[h.n] + 2];
      const l1 = legLoss(L, T, P, lam, step, skip, cell * 1.5);
      if (l1.db > 20) continue;
      const l2 = legLoss(L, R, P, lam, step, skip, cell * 1.5);
      if (l2.db > 20) continue;
      h.legDb = l1.db + l2.db;
      cand[h.n] = kept.length;
      kept.push(h);
    }

    // Neighbours are one patch.
    const label = new Int32Array(kept.length).fill(-1);
    const patches = [];
    for (let s = 0; s < kept.length; s++) {
      if (label[s] >= 0) continue;
      const id = patches.length, members = [];
      label[s] = id;
      const q = [s];
      while (q.length) {
        const c = q.pop();
        members.push(kept[c]);
        const { i, j } = kept[c];
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue;
            const ii = i + di, jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
            const t = cand[jj * nx + ii];
            if (t >= 0 && label[t] < 0) { label[t] = id; q.push(t); }
          }
        }
      }
      patches.push(members);
    }

    const cellArea = L.dx * L.dy;
    const paths = [];
    for (const members of patches) {
      // The patch's point: its best-aligned, nearest-to-the-line member.
      let best = members[0];
      for (const m of members) if (m.w / (m.d1 + m.d2) > best.w / (best.d1 + best.d2)) best = m;
      const n = best.n;
      const x = X[n], y = Y[n], z = Z[n];
      const d1 = best.d1, d2 = best.d2;
      const psi = best.psi;
      // The patch's tilted area, weighted by how well each member lines up.
      let area = 0;
      for (const m of members) area += cellArea / Math.max(0.2, m.nZ) * m.w;
      const aF1 = Math.PI * lam * d1 * d2 / (d1 + d2) / Math.max(0.01, Math.sin(psi));
      const fill = Math.min(1, area / aF1);
      // Roughness: the heights' scatter round the best member's own slope.
      let ss = 0, sn = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const nn = (best.j + dj) * nx + (best.i + di);
          if (!(nn >= 0 && nn < Z.length) || !Number.isFinite(Z[nn])) continue;
          const plane = z + (Z[n + 1] - Z[n - 1]) / 2 * di + (Z[n + nx] - Z[n - nx]) / 2 * dj;
          ss += (Z[nn] - plane) ** 2; sn++;
        }
      }
      const sigmaH = Math.max(1, Math.sqrt(sn ? ss / sn : 0));
      const rough = Math.max(0.1, Math.exp(-2 * ((2 * Math.PI * sigmaH * Math.sin(psi) / lam) ** 2)));
      const gam = gammaV(psi, fMhz);
      const legDb = best.legDb;
      const amp = gam.mag * rough * fill * (d0 / (d1 + d2)) * Math.pow(10, -legDb / 20);
      const rho = amp / a0;
      const db = 20 * Math.log10(Math.max(rho, 1e-9));
      if (db < minDb) continue;
      const excess = d1 + d2 - d0;
      const [lat, lon] = L.llOf(x, y);
      paths.push({
        kind: 'bounce',
        lat, lon, ground: G.elev[n], x, y,
        dP: Math.hypot(x, y) / 1000,
        d1, d2, excess_m: excess, delay_us: excess / C * 1e6,
        psi_deg: psi / D2R, gamma: gam.mag, rough, fill, sigmaH, legDb,
        rho, db, cells: members.length,
        turns: weatherTurns(tx, rx, { lat, lon, ground: G.elev[n] }, lam, T[2], rx.ground + (rx.agl || 0)),
      });
    }
    paths.sort((a, b) => b.rho - a.rho);

    // ── Scatter: the hillsides both ends can see ──
    // A mirror bounce off a mountainside needs a face standing nearly upright
    // between two antennas far apart and low on it, which ~30 m terrain
    // resampled to a few hundred metres never has. What a hillside in view of
    // both ends does do is scatter: every patch of it throws a little of what
    // falls on it everywhere, Lambert's way (σ0 = γ·sin ψin·sin ψout, γ 0.1,
    // −10 dB, a common figure for wooded hills at VHF), and the receiver gets
    // the sum. Weak — the bistatic radar sum, σ0·A·d²/(4π·d1²·d2²) against the
    // direct path — but late by whatever the detour is, and from exactly the
    // mountains the question is about.
    const visT = viewshed(L, nx, ny, T, radius + d0, cell);
    const visR = viewshed(L, nx, ny, R, radius + d0, cell);
    const GAMMA_S = 0.1;
    const sc = new Float32Array(nx * ny);
    let scMax = 0;
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const n = j * nx + i;
        if (!visT[n] || !visR[n]) continue;
        const x = X[n], y = Y[n], z = Z[n];
        const rT = Math.hypot(x, y);
        if (rT > radius || rT < near || Math.hypot(x - R[0], y - R[1]) < near) continue;
        const zE = Z[n + 1], zW = Z[n - 1], zS = Z[n + nx], zN = Z[n - nx];
        if (!(Number.isFinite(zE) && Number.isFinite(zW) && Number.isFinite(zS) && Number.isFinite(zN))) continue;
        const gx = (zE - zW) / (X[n + 1] - X[n - 1]);
        const gy = (zN - zS) / (Y[n - nx] - Y[n + nx]);
        const nl = Math.hypot(gx, gy, 1);
        const nX = -gx / nl, nY = -gy / nl, nZ = 1 / nl;
        const aX = T[0] - x, aY = T[1] - y, aZ = T[2] - z, d1 = Math.hypot(aX, aY, aZ);
        const bX = R[0] - x, bY = R[1] - y, bZ = R[2] - z, d2 = Math.hypot(bX, bY, bZ);
        const sIn = (aX * nX + aY * nY + aZ * nZ) / d1, sOut = (bX * nX + bY * nY + bZ * nZ) / d2;
        if (sIn <= 0 || sOut <= 0) continue;
        const area = cellArea / Math.max(0.2, nZ);
        const ratio = GAMMA_S * sIn * sOut * area * d0 * d0 / (4 * Math.PI * d1 * d1 * d2 * d2);
        sc[n] = ratio;
        if (ratio > scMax) scMax = ratio;
      }
    }
    const scatter = [];
    if (scMax > 0) {
      // A hillside is the cells within 25 dB of the brightest, joined.
      const floor = scMax * Math.pow(10, -2.5);
      const seen = new Uint8Array(nx * ny);
      for (let n0 = 0; n0 < sc.length; n0++) {
        if (seen[n0] || !(sc[n0] >= floor)) continue;
        let pow = 0, bestN = n0, cells = 0;
        const q = [n0];
        seen[n0] = 1;
        while (q.length) {
          const c = q.pop();
          pow += sc[c]; cells++;
          if (sc[c] > sc[bestN]) bestN = c;
          const ci = c % nx, cj = (c - ci) / nx;
          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              const ii = ci + di, jj = cj + dj;
              if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
              const t = jj * nx + ii;
              if (!seen[t] && sc[t] >= floor) { seen[t] = 1; q.push(t); }
            }
          }
        }
        const x = X[bestN], y = Y[bestN], z = Z[bestN];
        const d1 = Math.hypot(x - T[0], y - T[1], z - T[2]), d2 = Math.hypot(x - R[0], y - R[1], z - R[2]);
        const excess = d1 + d2 - d0;
        const rho = Math.sqrt(pow) / a0;
        const [lat, lon] = L.llOf(x, y);
        scatter.push({
          kind: 'scatter', lat, lon, ground: G.elev[bestN], x, y, dP: Math.hypot(x, y) / 1000,
          d1, d2, excess_m: excess, delay_us: excess / C * 1e6,
          rho, db: 20 * Math.log10(Math.max(rho, 1e-9)), cells,
          turns: weatherTurns(tx, rx, { lat, lon, ground: G.elev[bestN] }, lam, T[2], rx.ground + (rx.agl || 0)),
        });
      }
      scatter.sort((a, b) => b.rho - a.rho);
    }
    const maxScatter = o.maxScatter > 0 ? o.maxScatter : 8;
    const top = paths.slice(0, maxPaths).concat(scatter.filter(s => s.db >= (o.minScatterDb != null ? o.minScatterDb : -70)).slice(0, maxScatter));
    top.sort((a, b) => b.rho - a.rho);
    return {
      ok: true, fMhz, lam, k, cell, radiusKm: radius / 1000, scanned, candidates: hits.length, seen: kept.length,
      patches: patches.length, total: paths.length, hillsides: scatter.length,
      direct: { d: d0, km: d0 / 1000, v: dir.v, lossDb: dir.db, dP: Math.hypot(R[0], R[1]) / 1000 },
      paths: top,
    };
  }

  // Which lattice points can be seen from E = [x, y, z] (metres round the
  // transmitter, z bent): rays out every lattice step at the far edge, each
  // keeping the steepest angle to the ground so far. A point is seen when its
  // ground (and 2 m) clears every angle before it.
  function viewshed(L, nx, ny, E, reach, cell) {
    const vis = new Uint8Array(nx * ny);
    const nRays = Math.min(4096, Math.max(360, Math.ceil(2 * Math.PI * reach / cell)));
    const step = cell * 0.7;
    for (let a = 0; a < nRays; a++) {
      const th = 2 * Math.PI * a / nRays, cx = Math.cos(th), cy = Math.sin(th);
      let maxA = -Infinity, off = 0;
      for (let s = cell * 1.5; s <= reach; s += step) {
        const x = E[0] + cx * s, y = E[1] + cy * s;
        const [lat, lon] = L.llOf(x, y);
        const [fi, fj] = L.ij(lat, lon);
        if (!(fi >= 0 && fj >= 0 && fi <= nx - 1 && fj <= ny - 1)) { if (++off > 3) break; continue; }
        const i = Math.round(fi), j = Math.round(fj), n = j * nx + i;
        const z = L.Z[n];
        if (!Number.isFinite(z)) continue;
        const ang = (z + 2 - E[2]) / s;
        if (ang >= maxA) vis[n] = 1;
        const g = (z - E[2]) / s;
        if (g > maxA) maxA = g;
      }
    }
    return vis;
  }

  // How many wavelengths an echo's extra path moves through as the air's
  // bending goes from k = 1 (sub-standard, a heavy morning) to k = 2 (a warm
  // inversion): each whole turn is one fade come and gone. Bounce point held
  // still — it moves too, so this is the least it could be.
  function weatherTurns(tx, rx, p, lam, hT, hR) {
    const ex = kk => {
      const c = 2 * kk * R_E;
      const at = (q, h) => {
        const x = (q.lon - tx.lon) * D2R * R_E * Math.cos(q.lat * D2R);
        const y = (q.lat - tx.lat) * D2R * R_E;
        return [x, y, h - (x * x + y * y) / c];
      };
      const T = [0, 0, hT], R = at(rx, hR), P = at(p, p.ground + 2);
      const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      return d(T, P) + d(P, R) - d(T, R);
    };
    return Math.abs(ex(1) - ex(2)) / lam;
  }

  // ── The echoes together ───────────────────────────────────────────────────

  // |1 + Σ ρ e^{jφ}| against the average, √(1 + Σρ²) — BitModel.fadeAmp's
  // rule for many echoes.
  function phasorAmp(rhos, phases) {
    let re = 1, im = 0, pw = 1;
    for (let i = 0; i < rhos.length; i++) {
      re += rhos[i] * Math.cos(phases[i]);
      im += rhos[i] * Math.sin(phases[i]);
      pw += rhos[i] * rhos[i];
    }
    return Math.hypot(re, im) / Math.sqrt(pw);
  }

  // Every way the echoes could line up, drawn at random: the signal's spread
  // in dB against its average. { best, worst (the sums' extremes), p1, p10,
  // p50, p90 (percentiles over random phases), sum, rms, n }.
  function fades(rhos, opt) {
    const o = opt || {};
    const n = o.n || 4000;
    const rand = o.rand || mulberry(o.seed || 7);
    const r = rhos.filter(x => x > 0);
    const sum = r.reduce((a, b) => a + b, 0);
    const pw = Math.sqrt(1 + r.reduce((a, b) => a + b * b, 0));
    const toDb = a => 20 * Math.log10(Math.max(a, 1e-3));
    const best = toDb((1 + sum) / pw);
    const worst = toDb(Math.max(0, 1 - sum) / pw);
    if (!r.length) return { best: 0, worst: 0, p1: 0, p10: 0, p50: 0, p90: 0, sum: 0, rms: 0, n: 0 };
    const out = new Float64Array(n);
    const ph = new Array(r.length);
    for (let s = 0; s < n; s++) {
      for (let i = 0; i < r.length; i++) ph[i] = rand() * 2 * Math.PI;
      out[s] = toDb(phasorAmp(r, ph));
    }
    out.sort();
    const at = q => out[Math.min(n - 1, Math.floor(q * n))];
    return { best, worst, p1: at(0.01), p10: at(0.10), p50: at(0.5), p90: at(0.9), sum,
             rms: Math.sqrt(r.reduce((a, b) => a + b * b, 0)), n };
  }

  function mulberry(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ALERT frames through the echoes: each frame at a fresh random line-up
  // (the echoes' phases hold still for the 133 ms of a frame — the air moves
  // far slower than that), every bit read at the signal that line-up leaves,
  // and judged as the Bit Bench judges it. Run twice, with the echoes and
  // without, so the difference is the echoes' own.
  //   rhos   the echoes' strengths against the direct signal
  //   snrDb  the signal's average Eb/N0 at the receiver, echoes and all
  // Returns { withEchoes, without, flipsAt (40), n } — counts as BitModel.run's.
  function frames(rhos, snrDb, opt) {
    const o = opt || {};
    const n = Math.max(50, Math.min(20000, o.n || 2000));
    const BM = o.BitModel || (typeof BitModel !== 'undefined' ? BitModel : null);
    const PP = o.PropPhysics || (typeof PropPhysics !== 'undefined' ? PropPhysics : null);
    if (!BM || !PP) return null;
    const run = (rs, seed) => {
      const rand = PP.rng(seed);
      const counts = { clean: 0, rejected: 0, lost: 0, ghost: 0, wrong: 0 };
      const flipsAt = new Array(40).fill(0);
      let flips = 0, deep = 0;
      const ph = new Array(rs.length);
      for (let f = 0; f < n; f++) {
        const addr = 1 + Math.floor(rand() * 8191), value = Math.floor(rand() * 2048);
        for (let i = 0; i < rs.length; i++) ph[i] = rand() * 2 * Math.PI;
        const a = rs.length ? phasorAmp(rs, ph) : 1;
        const s = snrDb + 20 * Math.log10(Math.max(a, 1e-4));
        if (s < snrDb - 10) deep++;
        const tx = BM.air(addr, value);
        const rx = Uint8Array.from(tx);
        const e = BM.ber(s);
        for (let j = 0; j < 40; j++) if (rand() < e) rx[j] ^= 1;
        const jd = BM.judge(addr, value, rx);
        counts[jd.status]++;
        for (const k of jd.flips) flipsAt[k]++;
        flips += jd.flips.length;
      }
      return { counts, flipsAt, flips, deep, n };
    };
    const r = rhos.filter(x => x > 0);
    return { withEchoes: run(r, o.seed || 11), without: run([], o.seed || 11), n };
  }

  // The lattice's ground at a lat/lon, bilinear, unbent; null off it or in a
  // hole. For a station with no surveyed height.
  function groundAt(G, lat, lon) {
    if (!G || !G.box) return null;
    const { nx, ny, elev, box } = G;
    const fi = (lon - box.west) / (box.east - box.west) * (nx - 1);
    const fj = (merc(lat) - merc(box.north)) / (merc(box.south) - merc(box.north)) * (ny - 1);
    if (!(fi >= 0 && fj >= 0 && fi <= nx - 1 && fj <= ny - 1)) return null;
    const i0 = Math.min(nx - 2, Math.floor(fi)), j0 = Math.min(ny - 2, Math.floor(fj));
    const a = fi - i0, b = fj - j0, e = (i, j) => elev[j * nx + i];
    const h = (1 - a) * (1 - b) * e(i0, j0) + a * (1 - b) * e(i0 + 1, j0) + (1 - a) * b * e(i0, j0 + 1) + a * b * e(i0 + 1, j0 + 1);
    return Number.isFinite(h) ? h : null;
  }

  // The delay spread: how far the echoes' arrivals are smeared out in time,
  // the direct signal (strength 1, no delay) and each echo weighted by its
  // power (rho squared). rms is the usual single figure; max the latest echo
  // kept. Both in µs. A bit lasts BIT_US (3,333 µs), so at 300 baud a spread
  // of tens of µs smears nothing: what echoes do here is fade the signal.
  function delaySpread(paths) {
    const ps = (paths || []).filter(p => p && p.rho > 0 && Number.isFinite(p.delay_us));
    let w = 1, m1 = 0, m2 = 0, max = 0;
    for (const p of ps) {
      const q = p.rho * p.rho;
      w += q; m1 += q * p.delay_us; m2 += q * p.delay_us * p.delay_us;
      if (p.delay_us > max) max = p.delay_us;
    }
    const mean = m1 / w;
    return { rms: Math.sqrt(Math.max(0, m2 / w - mean * mean)), mean, max, n: ps.length };
  }

  // An echo's lateness in the units that decide what it can do.
  function timing(delay_us) {
    return {
      us: delay_us,
      ofBit: delay_us / BIT_US,
      ofMark: delay_us * TONES_HZ.mark / 1e6,
      ofSpace: delay_us * TONES_HZ.space / 1e6,
      km: delay_us * C / 1e9,
    };
  }

  return { C, GROUND, BIT_US, TONES_HZ, K_STD, gammaV, jv, trace, fades, frames, timing, phasorAmp, mulberry, groundAt, delaySpread };
})();
