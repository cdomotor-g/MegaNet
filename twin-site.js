// MegaNet — twin-site.js
//
//   TwinSite   a station's site features in the digital twin (site-features.js,
//              0061): the orifice outlets, pits, benchmarks and boards stood on
//              the twin's ground, the orifice and cable runs and access tracks
//              laid along it — and two things only the twin can show:
//
//              * a **camera view** (0133) as a pole with a camera on it, aimed
//                where the line says, and what that camera can see lit on the
//                ground and the water in the camera's own colour — hills,
//                banks and bridges throw shadows where it cannot see. One
//                press looks through it.
//              * a **field photo lined up** with the twin: the photo laid over
//                the view from where it was taken, see-through, with the
//                camera nudged until the two agree — how the proposed works at
//                a site are checked against a real picture of it.
//
// After digital-twin.js, which hands it the scene when a twin is built ("the
// seam", below), and before map-twin.js, which hosts the same scene —
// index.html holds the order. Reaches back to core.js for esc, escAttr and
// announce; across to site-features.js (SiteFeatures.rowsFor, kindLook,
// glyphSvg) for the features, and to field-photos.js (FieldPhotos.row, sign)
// for a photo. Every one of those is a runtime call from inside a function, so
// nothing executes at load (`npm run toplevel`).
//
// ── Why a module of its own ──────────────────────────────────────────────────
// digital-twin.js is eleven thousand lines; twin-cadastre.js showed how a
// layer can draw into its scene through one object handed over at build time
// and reach into nothing else. This does the same. The twin keeps three small
// doors open for it: placeCamera() asks first whether a view here holds the
// camera, and the pointer, the wheel and the keys are offered here first while
// one does.
//
// ── What is read, and by whom ────────────────────────────────────────────────
// The features are editors-only (0061) — signed out, nothing is asked and
// nothing is drawn — read through SiteFeatures' own cache, so a twin built
// beside the map's card costs no second query. They are read for the station
// at the centre and every station in the patch: a proposed station beside a
// gauge carries its own orifice and cameras.
//
// ── The camera view ──────────────────────────────────────────────────────────
// A line from the pole to the middle of what the camera should see. The pole
// stands on the first point; the camera sits at the pole's height and looks at
// the ground over the last point. The pole's height and the lens's width are
// read from the feature's note where it says them ("8 m pole", "90° lens" —
// see parseCam) and are a 6 m pole and a 70° lens (16:9) where it does not;
// the line under the stage says which. What the camera sees is a spotlight at
// the lens with a 16:9 mask and shadows on, so the lit ground is exactly the
// ground the lens sees — the ground casts shadows only while a camera view is
// up. Not in the .glb: it is a question asked of the site.
//
// ── The photo, lined up ──────────────────────────────────────────────────────
// A photo with a position, a heading and a lens width (field_photo, 0035) is a
// camera pose. Stood at it — 1.5 m over the ground — and given its lens, the
// twin's view and the photo should agree; they rarely do at once, because a
// phone's position is good to a few metres and its compass to a few degrees.
// So the photo is laid over the stage at its own shape, see-through, and the
// panel (and a drag, the wheel and the arrow keys) turns, tilts, widens and
// steps the camera until the bank lines and the horizon sit on each other. The
// nudge is shown and kept for the session; nothing is saved to the photo.

const TwinSite = (function () {

  const CAM_H = 6;            // metres: a hinged tilt pole, where the note says nothing
  const CAM_FOV = 70;         // degrees across, where the note says nothing
  const CAM_ASPECT = 16 / 9;
  const CAM_REACH = 260;      // metres the coverage light and the frustum lines go
  const EYE = 1.5;            // metres over the ground a photo is taken from
  const LINE_W = 0.35;        // metres: a run on the ground, and its casing
  const CASE_W = 0.7;
  const LIFT = 0.06;          // metres over the drawn ground a run lies
  const SPOT_I = 18;          // the coverage light's strength in this scene's units
  const LABEL_PX = 24;        // metres from the eye past which a label grows with distance
  // A camera view each in its own colour, the kind's first, so two poles a
  // few metres apart are told apart by what they light.
  const CAM_COLOURS = [null, '#00e5ff', '#ffd600', '#76ff03', '#ff6e40'];

  let seam = null;            // digital-twin.js's, for this build
  let group = null;           // everything drawn here
  let status = 'off';         // off | signed-out | loading | ok | error
  let error = '';
  let feats = [];             // features in the patch, in the scene's frame
  let cams = [];              // camera views
  let labels = [];            // sprites scaled with distance
  let coverage = true;        // the lit coverage, on by default, kept for the session
  let view = null;            // null | { kind: 'camera', k } | { kind: 'photo', … }
  let pendingPhoto = null;    // a photo id to line up once a twin with it is built
  let seqLoaded = 0;
  const nudges = {};          // photo id → { dh, dp, df, de, dn, dz } kept for the session

  function T() { return seam && seam.THREE; }
  function known(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function signedIn() { return typeof dbCanWrite === 'function' && dbCanWrite(); }
  function compass(deg) { return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8]; }
  function where(x, z) {
    const d = Math.hypot(x, z);
    if (d < 1.5) return 'at the station';
    const b = (Math.atan2(x, -z) * 180 / Math.PI + 360) % 360;
    return `${d < 100 ? d.toFixed(0) : Math.round(d / 10) * 10} m ${compass(b)}`;
  }

  // The pole's height and the lens's width, where the note says them: "8 m
  // pole", "pole 8 m", "8m tilt pole"; "90° lens", "90 deg", "lens 90".
  function parseCam(note) {
    const t = String(note || '');
    let h = null, fov = null;
    let m = t.match(/(\d+(?:\.\d+)?)\s*m\b[^.\n]{0,12}?\bpole/i) || t.match(/\bpole\b[^.\n0-9]{0,12}(\d+(?:\.\d+)?)\s*m\b/i);
    if (m) h = Number(m[1]);
    m = t.match(/(\d{2,3}(?:\.\d+)?)\s*(?:°|deg\b|degrees?\b)/i) || t.match(/\blens\b[^.\n0-9]{0,12}(\d{2,3})/i);
    if (m) fov = Number(m[1]);
    const okH = known(h) && h >= 1 && h <= 30, okF = known(fov) && fov >= 15 && fov <= 150;
    return { h: okH ? h : CAM_H, fov: okF ? fov : CAM_FOV, said: { h: okH, fov: okF } };
  }

  // ── Building and taking down ───────────────────────────────────────────────

  function remove() {
    leaveView(true);
    if (group && seam && seam.scene) {
      seam.scene.remove(group);
      group.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(mt => { if (mt.map) mt.map.dispose(); mt.dispose(); });
      });
    }
    for (const c of cams) if (c.spot && seam && seam.scene) { seam.scene.remove(c.spot); seam.scene.remove(c.spot.target); if (c.spot.shadow && c.spot.shadow.map) c.spot.shadow.map.dispose(); }
    if (seam && seam.terrain) seam.terrain.castShadow = false;
    group = null; feats = []; cams = []; labels = [];
  }

  // From digital-twin.js once the patch is standing: the scene to draw into
  // and the ground to draw on (see "the seam" in its loadSite()).
  function load(s) {
    remove();
    seam = s;
    status = 'off'; error = '';
    if (typeof SiteFeatures === 'undefined' || !SiteFeatures.rowsFor) { startPending(); return; }
    if (!signedIn()) { status = 'signed-out'; seam.refresh(); startPending(); return; }
    status = 'loading';
    seam.refresh();
    const seq = ++seqLoaded;
    SiteFeatures.rowsFor(seam.stationIds()).then(({ rows, error: err }) => {
      if (seq !== seqLoaded || !seam || !seam.current()) return;
      status = err && !rows.length ? 'error' : 'ok';
      error = err || '';
      build(rows);
      seam.refresh();
      seam.requestFrame();
      startPending();
    });
  }

  function build(rows) {
    const THREE = T();
    if (!THREE || !seam.scene) return;
    group = new THREE.Group();
    group.name = 'site features';
    feats = [];
    for (const r of rows) {
      const pts = r.pts.map(([lat, lon]) => seam.toXZ(lat, lon));
      if (!pts.some(p => seam.onPatch(p.x, p.z))) continue;
      const look = SiteFeatures.kindLook(r.kind);
      feats.push({ ...r, look, xz: pts });
    }
    for (const f of feats) {
      if (f.kind === 'camera_view' && f.xz.length >= 2) buildCamera(f);
      else if (f.look.geometry === 'LineString' && f.xz.length >= 2) buildRun(f);
      else buildPoint(f);
    }
    group.traverse(o => { o.userData.export = false; });
    seam.scene.add(group);
    if (cams.length && seam.terrain) seam.terrain.castShadow = true;
    applyCoverage();
  }

  // A run on the ground: a flat band in the kind's colour over a dark casing,
  // following the drawn ground a metre at a time, dashed where the map dashes it.
  function buildRun(f) {
    const THREE = T();
    const dense = [];
    for (let i = 0; i < f.xz.length - 1; i++) {
      const a = f.xz[i], b = f.xz[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L));
      for (let j = 0; j < n; j++) dense.push({ x: a.x + (b.x - a.x) * j / n, z: a.z + (b.z - a.z) * j / n });
    }
    dense.push(f.xz[f.xz.length - 1]);
    let dash = null;
    if (f.look.dash) { const d = String(f.look.dash).split(',').map(Number); if (d.length === 2 && d.every(v => v > 0)) dash = d.map(v => v * 0.2); }
    const band = (w, colour, lift, dashed) => {
      const pos = [], idx = [];
      let run = 0;
      for (let i = 0; i < dense.length; i++) {
        const p = dense[i], q = dense[Math.min(dense.length - 1, i + 1)], o = dense[Math.max(0, i - 1)];
        let dx = q.x - o.x, dz = q.z - o.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const nx = -dz * w / 2, nz = dx * w / 2, y = seam.yAt(p.x, p.z) + lift;
        pos.push(p.x + nx, y, p.z + nz, p.x - nx, y, p.z - nz);
        if (i > 0) {
          const seg = Math.hypot(p.x - dense[i - 1].x, p.z - dense[i - 1].z);
          const on = !dashed || ((run % (dash[0] + dash[1])) < dash[0]);
          run += seg;
          if (on) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: true, opacity: dashed === false && colour === 0x14181c ? 0.6 : 1,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false }));
      m.renderOrder = 3;
      return m;
    };
    const grp = new THREE.Group();
    grp.name = `${f.look.label}${f.name ? ` ${f.name}` : ''}`;
    grp.add(band(CASE_W, 0x14181c, LIFT, false));
    grp.add(band(LINE_W, new THREE.Color(f.look.colour), LIFT + 0.02, !!dash));
    group.add(grp);
  }

  // A point: a slim post with the map's own glyph on top, facing the eye.
  function buildPoint(f) {
    const THREE = T();
    const p = f.xz[0];
    if (!seam.onPatch(p.x, p.z)) return;
    const grp = new THREE.Group();
    grp.name = `${f.look.label}${f.name ? ` ${f.name}` : ''}`;
    grp.position.set(p.x, seam.yAt(p.x, p.z), p.z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.1, 8), new THREE.MeshStandardMaterial({ color: 0x14181c, roughness: 0.7 }));
    post.position.y = 0.55;
    grp.add(post);
    const sp = glyphSprite(f);
    sp.position.y = 1.35;
    grp.add(sp);
    group.add(grp);
  }

  function glyphSprite(f) {
    const THREE = T();
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const img = new Image();
    img.onload = () => { cv.getContext('2d').drawImage(img, 0, 0, 64, 64); tex.needsUpdate = true; if (seam) seam.requestFrame(); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(SiteFeatures.glyphSvg(f.kind, 64).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sp.renderOrder = 9;
    sp.scale.set(0.45, 0.45, 1);
    sp.userData.base = 0.45;
    labels.push(sp);
    return sp;
  }

  function textSprite(text, colour) {
    const THREE = T();
    const cv = document.createElement('canvas');
    const W = 512, H = 96;
    cv.width = W; cv.height = H;
    const cx = cv.getContext('2d');
    cx.font = '600 40px system-ui, sans-serif';
    const w = Math.min(W - 8, cx.measureText(text).width + 40);
    cx.fillStyle = 'rgba(16, 24, 34, 0.86)';
    cx.fillRect((W - w) / 2, 8, w, H - 16);
    cx.fillStyle = colour;
    cx.fillRect((W - w) / 2, 8, 8, H - 16);
    cx.fillStyle = '#ffffff';
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    cx.fillText(text, W / 2 + 4, H / 2 + 2, W - 30);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sp.renderOrder = 10;
    sp.scale.set(1.6, 1.6 * H / W, 1);
    sp.userData.base = 1.6; sp.userData.aspect = H / W;
    labels.push(sp);
    return sp;
  }

  // ── The camera view ────────────────────────────────────────────────────────

  function buildCamera(f) {
    const THREE = T();
    const pole = f.xz[0], aim = f.xz[f.xz.length - 1];
    if (!seam.onPatch(pole.x, pole.z)) return;
    const cfg = parseCam(f.note);
    const gy = seam.yAt(pole.x, pole.z);
    const head = new THREE.Vector3(pole.x, gy + cfg.h, pole.z);
    const target = new THREE.Vector3(aim.x, seam.yAt(aim.x, aim.z), aim.z);
    const dir = target.clone().sub(head).normalize();
    const brg = (Math.atan2(dir.x, -dir.z) * 180 / Math.PI + 360) % 360;
    const tilt = -Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI;
    const k = cams.length;
    const colour = new THREE.Color(CAM_COLOURS[k % CAM_COLOURS.length] || f.look.colour);
    const cam = { id: f.id, k, name: f.name || `Camera ${k + 1}`, station_id: f.station_id, pole, aim, cfg, head, dir, brg, tilt, colour, f };

    // The pole: a footing, a hinged pole, a small cabinet and panel, the
    // camera and its infrared lamp — a typical STIV mast, drawn to scale.
    const grp = new THREE.Group();
    grp.name = `camera view ${cam.name}`;
    grp.position.set(pole.x, gy, pole.z);
    const conc = new THREE.MeshStandardMaterial({ color: 0x9c9b95, roughness: 0.95 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3f44, roughness: 0.5, metalness: 0.4 });
    const white = new THREE.MeshStandardMaterial({ color: 0xe9ebe8, roughness: 0.55 });
    const panel = new THREE.MeshStandardMaterial({ color: 0x14213d, roughness: 0.25, metalness: 0.3 });
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; grp.add(m); return m; };
    add(new THREE.BoxGeometry(0.6, 0.3, 0.6), conc, 0, 0, 0);
    add(new THREE.CylinderGeometry(0.06, 0.06, 1.2, 14), steel, 0, 0.6, 0);
    add(new THREE.BoxGeometry(0.18, 0.12, 0.18), steel, 0, 1.2, 0);
    add(new THREE.CylinderGeometry(0.05, 0.05, cfg.h - 1.2, 14), steel, 0, 1.2 + (cfg.h - 1.2) / 2, 0);
    add(new THREE.BoxGeometry(0.35, 0.45, 0.2), white, 0, Math.min(2.3, cfg.h * 0.4), 0.14);
    const sp = add(new THREE.BoxGeometry(0.55, 0.03, 0.42), panel, 0, Math.min(cfg.h - 1.2, 4.4), -0.3);
    sp.rotation.x = 30 * Math.PI / 180;
    const headG = new THREE.Group();
    headG.position.set(0, cfg.h, 0);
    headG.rotation.order = 'YXZ';
    headG.rotation.y = -brg * Math.PI / 180;
    headG.rotation.x = -tilt * Math.PI / 180;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.34), white); body.position.z = -0.1; body.castShadow = true; headG.add(body);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.12), steel); lamp.position.set(0, -0.1, -0.15); headG.add(lamp);
    grp.add(headG);
    const lab = textSprite(cam.name, `#${colour.getHexString()}`);
    lab.position.y = cfg.h + 1.3;
    grp.add(lab);
    group.add(grp);
    cam.group = grp;

    // What it sees: a 16:9 projector at the lens, with shadows.
    const th = Math.tan(cfg.fov * Math.PI / 360), tv = th / CAM_ASPECT, tA = Math.hypot(th, tv);
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const g2 = cv.getContext('2d'); g2.fillStyle = '#000'; g2.fillRect(0, 0, 256, 256); g2.fillStyle = '#fff';
    const w = 256 * th / tA, h = 256 * tv / tA; g2.fillRect(128 - w / 2, 128 - h / 2, w, h);
    const mask = new THREE.CanvasTexture(cv);
    const spot = new THREE.SpotLight(colour, SPOT_I, CAM_REACH * 1.6, Math.atan(tA), 0, 0);
    spot.map = mask;
    spot.position.copy(head);
    spot.target.position.copy(head).addScaledVector(dir, 50);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 0.5; spot.shadow.camera.far = CAM_REACH * 1.6;
    spot.shadow.bias = -0.0008;
    spot.name = `coverage ${cam.name}`;
    seam.scene.add(spot); seam.scene.add(spot.target);
    cam.spot = spot;

    // The four edges of the picture, to the ground they reach.
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const ray = new THREE.Raycaster();
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const d = dir.clone().addScaledVector(right, a * th).addScaledVector(up, b * tv).normalize();
      ray.set(head, d); ray.far = CAM_REACH;
      const hit = seam.terrain ? ray.intersectObject(seam.terrain, false)[0] : null;
      return head.clone().addScaledVector(d, hit ? hit.distance : CAM_REACH * 0.5);
    });
    const lp = [];
    for (const c of corners) lp.push(head.x, head.y, head.z, c.x, c.y, c.z);
    for (let i = 0; i < 4; i++) { const a = corners[i], b = corners[(i + 1) % 4]; lp.push(a.x, a.y + 0.2, a.z, b.x, b.y + 0.2, b.z); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.7 }));
    lines.name = 'frustum';
    group.add(lines);
    cam.lines = lines;
    cams.push(cam);
  }

  function applyCoverage() {
    const on = coverage && !(view && view.kind === 'camera');
    for (const c of cams) { if (c.spot) c.spot.visible = on && !view; if (c.lines) c.lines.visible = coverage && !view; }
    if (seam && seam.terrain) seam.terrain.castShadow = !!cams.length && on && !view;
    if (seam) seam.requestFrame();
  }

  function setCoverage(on) {
    coverage = !!on;
    applyCoverage();
    if (seam) seam.refresh();
  }

  // ── Looking through a camera, or a photo ──────────────────────────────────

  function viewCamera(k) {
    const c = cams[k];
    if (!c || !seam) return;
    leaveView(true);
    view = { kind: 'camera', k };
    applyCoverage();
    showFrame(true);
    seam.requestFrame();
    seam.refresh();
    if (typeof announce === 'function') announce(`Looking through ${c.name}: ${c.cfg.fov}° lens, ${c.cfg.h} m pole. Esc or Back to leave.`);
  }

  // From the viewer's "Line up in the twin": the photo, once the twin it is in
  // is standing. If it already is, now.
  function queuePhoto(id) {
    pendingPhoto = id || null;
    // A twin already standing on the photo's station is not rebuilt by the
    // openStation() that follows, so start now; any other waits for load().
    const r = pendingPhoto && typeof FieldPhotos !== 'undefined' && FieldPhotos.row ? FieldPhotos.row(pendingPhoto) : null;
    if (r && seam && seam.current() && seam.centre && seam.centre() === r.station_id) startPending();
  }
  function startPending() {
    if (!pendingPhoto || !seam || !seam.current()) return;
    const r = typeof FieldPhotos !== 'undefined' && FieldPhotos.row ? FieldPhotos.row(pendingPhoto) : null;
    if (!r || !known(r.lat) || !known(r.lon)) return;
    const p = seam.toXZ(+r.lat, +r.lon);
    if (!seam.onPatch(p.x, p.z)) return;
    pendingPhoto = null;
    matchPhoto(r);
  }

  function matchPhoto(r) {
    leaveView(true);
    const p = seam.toXZ(+r.lat, +r.lon);
    const n = nudges[r.id] || (nudges[r.id] = { dh: 0, dp: 0, df: 0, de: 0, dn: 0, dz: 0 });
    view = { kind: 'photo', row: r, x: p.x, z: p.z,
             hdg: known(r.heading_deg) ? +r.heading_deg : 0, pitch: known(r.pitch_deg) ? +r.pitch_deg : 0,
             fov: known(r.fov_deg) ? +r.fov_deg : 60, aspect: r.width && r.height ? r.width / r.height : 4 / 3,
             n, opacity: 0.5, img: null, panel: null, guessed: !known(r.heading_deg) || !known(r.fov_deg) };
    applyCoverage();
    const stage = seam.stage;
    const img = document.createElement('img');
    img.className = 'twin-match-img';
    img.alt = '';
    img.style.setProperty('--twin-match-o', String(view.opacity));
    stage.appendChild(img);
    view.img = img;
    const panel = document.createElement('div');
    panel.className = 'mn-movepin-panel twin-movepin-panel twin-match-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Line up the photo with the twin');
    stage.appendChild(panel);
    view.panel = panel;
    paintPanel();
    const path = r.storage_path;
    if (path && FieldPhotos.sign) {
      FieldPhotos.sign([path]).then(([url]) => {
        if (!view || view.img !== img) return;
        if (url) img.src = url; else say('The photo could not be signed for viewing — its outline is still lined up.');
      });
    }
    seam.requestFrame();
    seam.refresh();
    if (typeof announce === 'function') announce('The photo is laid over the twin from where it was taken. Drag, the wheel or the arrow keys line it up; Esc to leave.');
  }

  function say(text) {
    const el = view && view.panel && view.panel.querySelector('.twin-match-msg');
    if (el) el.textContent = text;
  }

  function nudgeWords(n) {
    const parts = [];
    if (Math.abs(n.dh) >= 0.05) parts.push(`turned ${n.dh > 0 ? '+' : ''}${n.dh.toFixed(1)}°`);
    if (Math.abs(n.dp) >= 0.05) parts.push(`tilted ${n.dp > 0 ? '+' : ''}${n.dp.toFixed(1)}°`);
    if (Math.abs(n.df) >= 0.05) parts.push(`lens ${n.df > 0 ? '+' : ''}${n.df.toFixed(1)}°`);
    const mv = Math.hypot(n.de, n.dn);
    if (mv >= 0.05) parts.push(`moved ${mv.toFixed(1)} m ${compass((Math.atan2(n.de, n.dn) * 180 / Math.PI + 360) % 360)}`);
    if (Math.abs(n.dz) >= 0.05) parts.push(`${n.dz > 0 ? 'raised' : 'lowered'} ${Math.abs(n.dz).toFixed(1)} m`);
    return parts.length ? `Nudged: ${parts.join(', ')}.` : 'As the photo recorded it.';
  }

  function paintPanel() {
    if (!view || !view.panel) return;
    const v = view, n = v.n, r = v.row;
    const b = (fn, label, title) => `<button type="button" onclick="TwinSite.${fn}" title="${escAttr(title)}">${label}</button>`;
    v.panel.innerHTML = `
      <p class="twin-match-head"><strong>🖼 Photo lined up</strong> <span class="small">${esc(String(r.taken_local || r.taken_at || '').slice(0, 16).replace('T', ' '))} · facing ${Math.round(v.hdg + n.dh)}° · ${Math.round(v.fov + n.df)}° lens</span></p>
      <label class="twin-match-row"><span>See-through</span>
        <input type="range" min="0" max="1" step="0.05" value="${v.opacity}" aria-label="How see-through the photo is" oninput="TwinSite.setOpacity(this.value)"></label>
      <div class="twin-match-grid">
        <span>Turn</span>${b('nudge(\'dh\',-0.5)', '◀', 'Turn left 0.5° (←)')}${b('nudge(\'dh\',0.5)', '▶', 'Turn right 0.5° (→)')}
        <span>Tilt</span>${b('nudge(\'dp\',0.5)', '▲', 'Tilt up 0.5° (↑)')}${b('nudge(\'dp\',-0.5)', '▼', 'Tilt down 0.5° (↓)')}
        <span>Lens</span>${b('nudge(\'df\',-1)', '−', 'Narrower lens, 1° (−)')}${b('nudge(\'df\',1)', '+', 'Wider lens, 1° (+)')}
        <span>Step</span>${b('step(1,0)', 'Fwd', 'Step forward 1 m (Shift ↑)')}${b('step(-1,0)', 'Back', 'Step back 1 m (Shift ↓)')}
        <span>Side</span>${b('step(0,-1)', 'Left', 'Step left 1 m (Shift ←)')}${b('step(0,1)', 'Right', 'Step right 1 m (Shift →)')}
        <span>Height</span>${b('nudge(\'dz\',0.25)', 'Up', 'Camera 0.25 m higher')}${b('nudge(\'dz\',-0.25)', 'Down', 'Camera 0.25 m lower')}
      </div>
      <p class="small twin-match-msg" role="status">${esc(nudgeWords(n))}${v.guessed ? ' This photo has no heading or lens width saved, so the start is a guess.' : ''}</p>
      <div class="button-group">${b('resetNudge()', 'Reset', 'Back to the photo as recorded')}${b('leaveView()', 'Done', 'Leave the photo (Esc)')}</div>`;
  }

  function setOpacity(v) {
    if (!view || view.kind !== 'photo') return;
    view.opacity = Math.max(0, Math.min(1, Number(v)));
    if (view.img) view.img.style.setProperty('--twin-match-o', String(view.opacity));
  }
  function nudge(key, by) {
    if (!view || view.kind !== 'photo' || !(key in view.n)) return;
    view.n[key] += by;
    if (key === 'dp') view.n.dp = Math.max(-60, Math.min(60, view.n.dp));
    if (key === 'df') view.n.df = Math.max(10 - view.fov, Math.min(150 - view.fov, view.n.df));
    paintPanel();
    seam.requestFrame();
  }
  // A step along the way the camera faces (fwd) and across it (side), metres.
  function step(fwd, side) {
    if (!view || view.kind !== 'photo') return;
    const h = (view.hdg + view.n.dh) * Math.PI / 180;
    view.n.de += Math.sin(h) * fwd + Math.cos(h) * side;
    view.n.dn += Math.cos(h) * fwd - Math.sin(h) * side;
    paintPanel();
    seam.requestFrame();
  }
  function resetNudge() {
    if (!view || view.kind !== 'photo') return;
    Object.assign(view.n, { dh: 0, dp: 0, df: 0, de: 0, dn: 0, dz: 0 });
    paintPanel();
    seam.requestFrame();
  }

  // The 16:9 picture's edge, drawn over the stage while looking through a camera.
  function showFrame(on) {
    if (!seam || !seam.stage) return;
    let el = seam.stage.querySelector('.twin-cam-frame');
    if (on && !el) {
      el = document.createElement('div');
      el.className = 'twin-cam-frame';
      el.innerHTML = '<p class="twin-cam-word"></p><button type="button" class="twin-cam-back" onclick="TwinSite.leaveView()">← Back</button>';
      seam.stage.appendChild(el);
    }
    if (!on && el) el.remove();
  }

  function leaveView(quiet) {
    if (!view) return;
    if (view.img) view.img.remove();
    if (view.panel) view.panel.remove();
    showFrame(false);
    view = null;
    applyCoverage();
    if (seam) { seam.requestFrame(); if (!quiet) seam.refresh(); }
  }

  // ── The doors digital-twin.js keeps open ───────────────────────────────────

  // The stage box a picture of this shape fills, centred: [left, top, w, h].
  function fitBox(W, H, aspect) {
    return W / H > aspect ? [(W - H * aspect) / 2, 0, H * aspect, H] : [0, (H - W / aspect) / 2, W, W / aspect];
  }

  // Where an overlay sits on the stage, as custom properties only — the
  // stylesheet places it (design-system.md §6: no inline style but tokens).
  function setBox(el, l, t, w, h) {
    el.style.setProperty('--twin-box-l', `${l}px`); el.style.setProperty('--twin-box-t', `${t}px`);
    el.style.setProperty('--twin-box-w', `${w}px`); el.style.setProperty('--twin-box-h', `${h}px`);
  }

  // Asked first by placeCamera(): true when a view here holds the camera.
  function placeCamera(cam) {
    if (!view || !seam) return false;
    const THREE = T();
    const W = Math.max(1, seam.stage.clientWidth), H = Math.max(1, seam.stage.clientHeight);
    if (view.kind === 'camera') {
      const c = cams[view.k];
      if (!c) { view = null; return false; }
      const [l, t, w, h] = fitBox(W, H, CAM_ASPECT);
      const vfov = 2 * Math.atan(Math.tan(c.cfg.fov * Math.PI / 360) / CAM_ASPECT);
      cam.fov = 2 * Math.atan(Math.tan(vfov / 2) * H / h) * 180 / Math.PI;
      cam.position.copy(c.head).addScaledVector(c.dir, 0.35);
      cam.lookAt(c.head.clone().addScaledVector(c.dir, 50));
      cam.updateProjectionMatrix();
      const fr = seam.stage.querySelector('.twin-cam-frame');
      if (fr) {
        setBox(fr, l, t, w, h);
        const word = fr.querySelector('.twin-cam-word');
        if (word) word.textContent = `${c.name} — ${c.cfg.fov}° lens on a ${c.cfg.h} m pole, looking ${Math.round(c.brg)}° and ${c.tilt.toFixed(0)}° down`;
      }
      return true;
    }
    const v = view, n = v.n;
    const x = v.x + n.de, z = v.z - n.dn;
    const y = seam.yAt(x, z) + EYE + n.dz;
    const h = (v.hdg + n.dh) * Math.PI / 180, p = (v.pitch + n.dp) * Math.PI / 180;
    const fov = Math.max(10, Math.min(150, v.fov + n.df));
    const [l, t, w, bh] = fitBox(W, H, v.aspect);
    const vfov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) / v.aspect);
    cam.fov = 2 * Math.atan(Math.tan(vfov / 2) * H / bh) * 180 / Math.PI;
    cam.position.set(x, y, z);
    cam.lookAt(new THREE.Vector3(x + Math.sin(h) * Math.cos(p), y + Math.sin(p), z - Math.cos(h) * Math.cos(p)));
    cam.updateProjectionMatrix();
    if (v.img) setBox(v.img, l, t, w, bh);
    return true;
  }

  // The orbit's own field of view, back when a view lets the camera go.
  function released(cam, fov) {
    if (!view && cam && Math.abs(cam.fov - fov) > 1e-6) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  // A drag while a photo is up turns and tilts its camera; through a camera,
  // nothing moves — it is fixed to its pole.
  function drag(dx, dy) {
    if (!view) return false;
    if (view.kind === 'photo') {
      const k = (view.fov + view.n.df) / Math.max(1, seam.stage.clientWidth);
      view.n.dh -= dx * k;
      view.n.dp = Math.max(-60, Math.min(60, view.n.dp + dy * k));
      paintPanel();
    }
    return true;
  }
  function wheel(dy) {
    if (!view) return false;
    if (view.kind === 'photo') nudge('df', dy > 0 ? 0.5 : -0.5);
    return true;
  }
  function key(e) {
    if (!view) return false;
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); leaveView(); return true; }
    if (view.kind !== 'photo') return k.startsWith('Arrow') ? (e.preventDefault(), true) : false;
    const s = e.shiftKey;
    switch (k) {
      case 'ArrowLeft':  s ? step(0, -1) : nudge('dh', -0.5); break;
      case 'ArrowRight': s ? step(0, 1) : nudge('dh', 0.5); break;
      case 'ArrowUp':    s ? step(1, 0) : nudge('dp', 0.5); break;
      case 'ArrowDown':  s ? step(-1, 0) : nudge('dp', -0.5); break;
      case '+': case '=': nudge('df', 1); break;
      case '-': case '_': nudge('df', -1); break;
      default: return false;
    }
    e.preventDefault();
    return true;
  }

  // Each frame the twin draws: labels stay about one size on screen.
  function frame() {
    if (!labels.length || !seam || !seam.camera) return;
    const THREE = T();
    const p = new THREE.Vector3();
    for (const sp of labels) {
      sp.getWorldPosition(p);
      const s = Math.max(1, seam.camera.position.distanceTo(p) / LABEL_PX);
      const b = sp.userData.base;
      sp.scale.set(b * s, (sp.userData.aspect ? b * sp.userData.aspect : b) * s, 1);
    }
  }

  // ── The line under the stage ───────────────────────────────────────────────

  function lineHtml() {
    if (typeof SiteFeatures === 'undefined') return '';
    const lead = n => `<span class="twin-site-lead"><span aria-hidden="true">📌</span> Site features${n ? ` (${n})` : ''}:</span>`;
    if (status === 'signed-out' || status === 'off') return '';
    if (status === 'loading') return `${lead()} looking…`;
    if (status === 'error') return `${lead()} could not be read — ${esc(error)}.`;
    if (!feats.length) return '';
    const others = feats.filter(f => f.kind !== 'camera_view');
    const parts = [];
    const byKind = {};
    for (const f of others) (byKind[f.look.label] = byKind[f.look.label] || []).push(f);
    for (const [label, list] of Object.entries(byKind)) {
      const f = list[0], p = f.xz[0];
      parts.push(`${esc(label)}${list.length > 1 ? ` ×${list.length}` : `${f.name ? ` ${esc(f.name)}` : ''} <span class="twin-path-fact">${esc(where(p.x, p.z))}</span>`}`);
    }
    for (const c of cams) {
      const said = c.cfg.said.h && c.cfg.said.fov ? '' : ` <span class="twin-path-fact term-chip" title="${escAttr(`The note does not say the ${[!c.cfg.said.h ? 'pole height' : '', !c.cfg.said.fov ? 'lens width' : ''].filter(Boolean).join(' or ')}, so a ${CAM_H} m pole and a ${CAM_FOV}° lens are assumed. Write “8 m pole” or “90° lens” in the feature's note to change them.`)}">assumed</span>`;
      parts.push(`🎥 ${esc(c.name)} <span class="twin-path-fact">${esc(where(c.pole.x, c.pole.z))}, ${c.cfg.h} m, ${c.cfg.fov}°</span>${said} <button type="button" class="link-btn" onclick="TwinSite.viewCamera(${c.k})" title="Look through this camera">👁 Look through</button>`);
    }
    if (cams.length) {
      parts.push(`<button type="button" class="link-btn" onclick="TwinSite.setCoverage(${coverage ? 'false' : 'true'})"
        title="${escAttr('Light the ground and water each camera can see in its colour; banks, hills and bridges shade what it cannot.')}">${coverage ? 'Hide' : 'Show'} what the cameras see</button>`);
    }
    return `${lead(feats.length)} ${parts.join(' · ')}`;
  }

  return {
    load, remove, frame, lineHtml, placeCamera, released, drag, wheel, key,
    viewing: () => !!view,
    viewCamera, queuePhoto, leaveView: () => leaveView(false), setCoverage, setOpacity, nudge, step, resetNudge,
    // Read by the check and by nothing else.
    _parseCam: parseCam, _fitBox: fitBox,
    _state: () => ({ status, feats: feats.length, cams: cams.map(c => ({ name: c.name, brg: c.brg, tilt: c.tilt, h: c.cfg.h, fov: c.cfg.fov })), view: view ? view.kind : null, coverage }),
  };
})();
if (typeof window !== 'undefined') window.TwinSite = TwinSite;
