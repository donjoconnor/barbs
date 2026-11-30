// Classic computer-vision dice reader: find pips, group them into dice, count.
// Works on a grayscale Uint8Array (w x h). No network, no model download.
// readDice(gray, w, h, {expect}) -> {faces:[..], dice:[{face,x,y,r}], ok, why}

function boxBlur(src, w, h, r) {
  // separable box blur via integral image
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += src[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0)); } }
  return out;
}

function components(mask, w, h) {
  const lab = new Int32Array(w * h); const comps = []; const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    const id = comps.length + 1; let area = 0, sx = 0, sy = 0, minx = w, miny = h, maxx = 0, maxy = 0;
    stack.push(i); lab[i] = id;
    while (stack.length) { const p = stack.pop(); const x = p % w, y = (p / w) | 0;
      area++; sx += x; sy += y; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      const nb = [p - 1, p + 1, p - w, p + w];
      for (let k = 0; k < 4; k++) { const q = nb[k]; if (q < 0 || q >= w * h) continue;
        if ((k === 0 && x === 0) || (k === 1 && x === w - 1)) continue;
        if (mask[q] && !lab[q]) { lab[q] = id; stack.push(q); } } }
    comps.push({ area, x: sx / area, y: sy / area, bw: maxx - minx + 1, bh: maxy - miny + 1 });
  }
  return comps;
}

function findPips(gray, w, h, dark, scaleHint) {
  const r = Math.max(6, Math.round(scaleHint));
  const bg = boxBlur(gray, w, h, r);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = dark ? bg[i] - gray[i] : gray[i] - bg[i];
    mask[i] = d > Math.max(22, 0.16 * (dark ? bg[i] : 255 - bg[i])) ? 1 : 0;
  }
  const minA = Math.max(6, (w * h) * 0.00002), maxA = (w * h) * 0.004;
  let c = components(mask, w, h).filter(k => {
    const ar = k.bw / k.bh, fill = k.area / (k.bw * k.bh);
    return k.area >= minA && k.area <= maxA && ar > 0.55 && ar < 1.8 && fill > 0.55;
  });
  if (!c.length) return [];
  // keep pips of consistent size (all dice the same size)
  const areas = c.map(k => k.area).sort((a, b) => a - b);
  // pick the size mode: the area with the most neighbours within x0.5..x2
  let best = areas[0], bestN = 0;
  for (const a of areas) { const n = areas.filter(b => b > a * 0.5 && b < a * 2).length; if (n > bestN) { bestN = n; best = a; } }
  c = c.filter(k => k.area > best * 0.45 && k.area < best * 2.2);
  const d = Math.sqrt(best * 4 / Math.PI); for (const k of c) k.d = d;
  c.mask = mask;
  return c;
}

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// Group pips into dice: link pips closer than eps, then split clusters that are too big.
function cluster(pips, eps) {
  const n = pips.length, par = [...Array(n).keys()];
  const f = i => (par[i] === i ? i : (par[i] = f(par[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (dist(pips[i], pips[j]) < eps) par[f(i)] = f(j);
  const m = new Map(); pips.forEach((p, i) => { const r = f(i); if (!m.has(r)) m.set(r, []); m.get(r).push(p); });
  return [...m.values()];
}

function spread(g) { let s = 0; for (const a of g) for (const b of g) s = Math.max(s, dist(a, b)); return s; }

function kmeans2(g) {
  // split along the farthest pair
  let A = g[0], B = g[0], s = -1;
  for (const a of g) for (const b of g) { const d = dist(a, b); if (d > s) { s = d; A = a; B = b; } }
  let ca = { x: A.x, y: A.y }, cb = { x: B.x, y: B.y }, ga = [], gb = [];
  for (let it = 0; it < 8; it++) {
    ga = []; gb = []; for (const p of g) (dist(p, ca) <= dist(p, cb) ? ga : gb).push(p);
    const mean = q => ({ x: q.reduce((t, p) => t + p.x, 0) / q.length, y: q.reduce((t, p) => t + p.y, 0) / q.length });
    if (!ga.length || !gb.length) break; ca = mean(ga); cb = mean(gb);
  }
  return [ga, gb];
}

function groupDice(pips, expect) {
  if (!pips.length) return [];
  const d = pips[0].d;
  // Face of size ~5.5 pip diameters; pip-to-pip on one face up to ~4.2d (the 2's diagonal).
  let groups = cluster(pips, 4.3 * d);
  const maxSpread = 4.6 * d;
  let changed = true, guard = 0;
  while (changed && guard++ < 20) {
    changed = false;
    groups.sort((a, b) => spread(b) - spread(a));
    const g = groups[0];
    const tooBig = g.length > 6 || spread(g) > maxSpread;
    const needMore = expect && groups.length < expect && g.length >= 2;
    if (tooBig || (needMore && spread(g) > 3.2 * d)) {
      const [a, b] = kmeans2(g); if (a.length && b.length) { groups = groups.slice(1).concat([a, b]); changed = true; }
    }
  }
  return groups;
}

// Check a group's pip layout matches a real die face (catches a missed or extra pip).
function layoutOK(g) {
  const n = g.length; if (n < 1 || n > 6) return false;
  if (n === 1) return true;
  const d = g[0].d, S = spread(g);
  if (S < 1.8 * d || S > 7 * d) return false;
  const cx = g.reduce((t, p) => t + p.x, 0) / n, cy = g.reduce((t, p) => t + p.y, 0) / n;
  const r = g.map(p => Math.hypot(p.x - cx, p.y - cy)).sort((a, b) => a - b);
  const near = r.filter(v => v < 0.18 * S).length; // pips at the face centre
  if (n === 2) return Math.abs(r[0] - r[1]) < 0.2 * S;               // symmetric pair
  if (n === 3) { // collinear, middle pip at centre
    const [a, b, c] = g; const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
    return near === 1 && area2 / (S * S) < 0.12; }
  if (n === 4) return near === 0 && (r[3] - r[0]) < 0.2 * S;          // square, empty centre
  if (n === 5) return near === 1 && (r[4] - r[1]) < 0.2 * S;          // square plus centre
  if (n === 6) return near === 0 && r[0] > 0.22 * S;                  // two rows of three
  return false;
}

// Group pips by the die body they sit on: flood the body colour around each pip.
function groupByBody(gray, w, h, pips, dark) {
  const d = pips[0].d; const ring = [];
  for (const p of pips) for (let a = 0; a < 12; a++) {
    const x = Math.round(p.x + Math.cos(a * Math.PI / 6) * d * 1.1), y = Math.round(p.y + Math.sin(a * Math.PI / 6) * d * 1.1);
    if (x >= 0 && y >= 0 && x < w && y < h) ring.push(gray[y * w + x]);
  }
  ring.sort((a, b) => a - b); const body = ring[ring.length >> 1];
  const pipLevel = pips.length ? (dark ? body - 60 : body + 60) : body;
  const tol = Math.max(18, Math.min(45, Math.abs(body - pipLevel) * 0.45));
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) m[i] = (Math.abs(gray[i] - body) <= tol || pips.mask[i]) ? 1 : 0;
  // erode once to break thin bridges (shadow edges / touching corners)
  const e = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x;
    e[i] = m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0; }
  // label
  const lab = new Int32Array(w * h); let id = 0; const area = [0]; const st = [];
  for (let i = 0; i < w * h; i++) { if (!e[i] || lab[i]) continue; id++; area.push(0); lab[i] = id; st.push(i);
    while (st.length) { const q = st.pop(); area[id]++; const x = q % w;
      for (const r of [q - 1, q + 1, q - w, q + w]) { if (r < 0 || r >= w * h) continue; if ((r === q - 1 && x === 0) || (r === q + 1 && x === w - 1)) continue;
        if (e[r] && !lab[r]) { lab[r] = id; st.push(r); } } } }
  const groups = new Map(); let unassigned = 0;
  for (const p of pips) {
    // the pip centre may be eroded away; search a small neighbourhood for a body label
    let L = 0; const R = Math.ceil(d);
    for (let dy = -R; dy <= R && !L; dy++) for (let dx = -R; dx <= R && !L; dx++) {
      const x = Math.round(p.x + dx), y = Math.round(p.y + dy); if (x < 0 || y < 0 || x >= w || y >= h) continue; L = lab[y * w + x]; }
    if (!L) { unassigned++; continue; }
    if (!groups.has(L)) groups.set(L, []); groups.get(L).push(p);
  }
  const huge = [...groups.keys()].some(L => area[L] > w * h * 0.2);
  // drop "pips" sitting on regions that are not die-sized (background texture specks)
  const keys = [...groups.keys()]; const A = keys.map(L => area[L]).sort((a, b) => a - b);
  const multi = keys.filter(L => groups.get(L).length >= 2).map(L => area[L]).sort((a, b) => a - b);
  const ref = multi.length ? multi[multi.length >> 1] : A[A.length >> 1];
  for (const L of keys) { const a = area[L]; const k = groups.get(L).length;
    const dieA = ref * Math.max(1, Math.round(a / ref));
    if (a < ref * 0.35 || a < (d * d * 6)) groups.delete(L); }
  const g = [...groups.values()];
  // re-attach stray pips (edge pips whose body pixels eroded away) to the nearest die
  const used = new Set(g.flat()); const dieSide = Math.sqrt(ref || d * d * 30);
  for (const p of pips) { if (used.has(p)) continue; let bi = -1, bd = 1e9;
    g.forEach((grp, i) => { for (const q of grp) { const dd = dist(p, q); if (dd < bd) { bd = dd; bi = i; } } });
    if (bi >= 0 && bd < 0.62 * dieSide) { g[bi].push(p); unassigned = Math.max(0, unassigned - 1); } }
  const sizes = [...groups.keys()].map(L => Math.sqrt(area[L] / Math.max(1, groups.get(L).length > 0 ? 1 : 1)));
  return { groups: g, ok: !huge && unassigned === 0, dieSize: sizes.length ? sizes.sort((a, b) => a - b)[sizes.length >> 1] : 0 };
}

export function readDice(gray, w, h, opts = {}) {
  const expect = opts.expect || 0;
  const scale = opts.scaleHint || Math.max(w, h) / 40;
  let best = null;
  for (const dark of [true, false]) {
    const pips = findPips(gray, w, h, dark, scale);
    if (!pips.length) continue;
    let groups;
    const gb = groupByBody(gray, w, h, pips, dark);
    if (gb.ok && gb.groups.length) {
      groups = gb.groups;
      // split merged bodies (touching dice) if we know how many there should be
      let guard = 0;
      while (guard++ < 6 && (groups.some(x => x.length > 6) || (expect && groups.length < expect))) {
        groups.sort((a, b) => b.length - a.length || spread(b) - spread(a)); const big = groups[0]; if (big.length < 2) break;
        const [a, b] = kmeans2(big); if (!a.length || !b.length) break; groups = groups.slice(1).concat([a, b]);
      }
    } else groups = groupDice(pips, expect);
    const valid = groups.filter(layoutOK).length;
    const faces = groups.map(g => g.length);
    const score = valid / groups.length + (expect && groups.length === expect ? 1 : 0) - (faces.some(f => f > 6) ? 1 : 0);
    const dice = groups.map(g => ({ face: g.length, x: g.reduce((t, p) => t + p.x, 0) / g.length, y: g.reduce((t, p) => t + p.y, 0) / g.length, r: 3 * g[0].d, ok: layoutOK(g) }));
    const cand = { faces: faces.slice().sort((a, b) => a - b), dice, dark, score, allValid: valid === groups.length, pips, pipD: pips[0].d };
    if (!best || cand.score > best.score) best = cand;
  }
  if (!best) return { faces: [], dice: [], ok: false, why: 'no dice found' };
  let why = '';
  if (expect && best.faces.length !== expect) why = `see ${best.faces.length} dice, expected ${expect}`;
  else if (!best.allValid) why = 'a die looks unclear';
  return { ...best, ok: !why, why, pips: opts.debug ? best.pips : undefined, pipD: best.pipD };
}

// RGBA (canvas ImageData) -> grayscale, optional downscale factor
export function toGray(rgba, w, h) {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return g;
}
