import { dashPattern, dashIntervals } from "../../render/dashes.js";
import { parseColor } from "../../render/styles.js";

export const TOPO_IDS = Object.freeze({
  cp: "topo:cp", paths: "topo:paths", weak: "topo:paths-weak", outline: "topo:paths-outline", lines: "topo:paths-lines",
});
export const DRAW_STEP = 0.06;

const isNum = Number.isFinite;

const ICO_CACHE = new Map();
export function icosphere(level = 1) {
  const L = Math.max(0, Math.min(4, level | 0));
  if (ICO_CACHE.has(L)) return ICO_CACHE.get(L);
  const t = (1 + Math.sqrt(5)) / 2;
  let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
    [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const norm = (p) => { const l = Math.hypot(p[0], p[1], p[2]); return [p[0] / l, p[1] / l, p[2] / l]; };
  v = v.map(norm);
  for (let s = 0; s < L; s++) {
    const mid = new Map();
    const m = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mid.has(k)) { v.push(norm([(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2])); mid.set(k, v.length - 1); }
      return mid.get(k);
    };
    const nf = [];
    for (const [a, b, c] of f) {
      const ab = m(a, b), bc = m(b, c), ca = m(c, a);
      nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    f = nf;
  }
  for (const tri of f) {
    const [a, b, c] = tri.map((i) => v[i]);
    const n = cross(sub(b, a), sub(c, a));
    if (dot(n, a) < 0) { const x = tri[1]; tri[1] = tri[2]; tri[2] = x; }
  }
  const out = { positions: Float32Array.from(v.flat()), indices: Uint32Array.from(f.flat()) };
  ICO_CACHE.set(L, out);
  return out;
}

export const sphereLevel = (n) => (n > 400 ? 0 : 1);

const flat3 = (a) => (a == null ? [] : ArrayBuffer.isView(a) ? a : Array.isArray(a[0]) ? a.flat() : a);
function rgbaAt(rgba, i) {
  if (!rgba) return [128, 128, 128, 255];
  if (ArrayBuffer.isView(rgba)) return [rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], rgba[4 * i + 3] ?? 255];
  const c = rgba[i];
  if (typeof c === "string") return rgbaOf(c);
  return c ? [c[0], c[1], c[2], c[3] ?? 255] : [128, 128, 128, 255];
}
export function rgbaOf(hex, a = 255) {
  const c = parseColor(hex);
  return [Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255), a];
}

export function cpMesh(centers, radii, rgba, { level = 1, scale = 1, inverted = false } = {}) {
  const C = flat3(centers);
  const n = Math.floor(C.length / 3);
  const ico = icosphere(level);
  const nv = ico.positions.length / 3, nt = ico.indices.length / 3;
  const positions = new Float32Array(3 * nv * n), normals = new Float32Array(3 * nv * n);
  const colors = new Uint8Array(4 * nv * n), indices = new Uint32Array(3 * nt * n);
  for (let i = 0; i < n; i++) {
    const r = (Array.isArray(radii) || ArrayBuffer.isView(radii) ? radii[i] : radii) * scale;
    const col = rgbaAt(rgba, i);
    const o = i * nv;
    for (let k = 0; k < nv; k++) {
      const q = 3 * (o + k);
      const ux = ico.positions[3 * k], uy = ico.positions[3 * k + 1], uz = ico.positions[3 * k + 2];
      positions[q] = C[3 * i] + r * ux; positions[q + 1] = C[3 * i + 1] + r * uy; positions[q + 2] = C[3 * i + 2] + r * uz;
      const s = inverted ? -1 : 1;
      normals[q] = s * ux; normals[q + 1] = s * uy; normals[q + 2] = s * uz;
      colors.set(col, 4 * (o + k));
    }
    for (let k = 0; k < nt; k++) {
      const q = 3 * (i * nt + k);
      const a = ico.indices[3 * k], b = ico.indices[3 * k + 1], c = ico.indices[3 * k + 2];
      indices[q] = o + a;
      indices[q + 1] = o + (inverted ? c : b);
      indices[q + 2] = o + (inverted ? b : c);
    }
  }
  return { positions, normals, indices, colors };
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function unit(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
const P = (pts, i) => [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]];

export function cleanPolyline(pts) {
  const a = flat3(pts);
  const out = [];
  for (let i = 0; i + 2 < a.length; i += 3) {
    const x = +a[i], y = +a[i + 1], z = +a[i + 2];
    if (!isNum(x) || !isNum(y) || !isNum(z)) continue;
    const m = out.length;
    if (m && Math.hypot(x - out[m - 3], y - out[m - 2], z - out[m - 1]) < 1e-7) continue;
    out.push(x, y, z);
  }
  return Float64Array.from(out);
}

export function arcLengths(pts) {
  const m = Math.floor(pts.length / 3);
  const s = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    s[i] = s[i - 1] + Math.hypot(pts[3 * i] - pts[3 * i - 3], pts[3 * i + 1] - pts[3 * i - 2], pts[3 * i + 2] - pts[3 * i - 1]);
  }
  return s;
}

function pointAt(pts, s, u) {
  const m = s.length;
  if (m === 0) return [0, 0, 0];
  if (u <= 0) return P(pts, 0);
  if (u >= s[m - 1]) return P(pts, m - 1);
  let lo = 0, hi = m - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] <= u) lo = mid; else hi = mid; }
  const t = s[hi] > s[lo] ? (u - s[lo]) / (s[hi] - s[lo]) : 0;
  return [0, 1, 2].map((k) => pts[3 * lo + k] + (pts[3 * hi + k] - pts[3 * lo + k]) * t);
}

export function resample(pts, step = DRAW_STEP, keep = []) {
  const m = Math.floor(pts.length / 3);
  if (m < 2) return { pts: Float64Array.from(pts), keep: keep.map(() => 0) };
  const s = arcLengths(pts);
  const marks = [...new Set([0, m - 1, ...keep.filter((k) => k > 0 && k < m - 1)])].sort((a, b) => a - b);
  const out = [];
  const newKeep = new Map();
  for (let q = 0; q + 1 < marks.length; q++) {
    const a = marks[q], b = marks[q + 1];
    const L = s[b] - s[a];
    const nseg = Math.max(1, Math.ceil(L / Math.max(step, 1e-4) - 1e-9));
    if (q === 0) { newKeep.set(a, 0); out.push(...P(pts, a)); }
    for (let k = 1; k <= nseg; k++) {
      if (k === nseg) out.push(...P(pts, b));
      else out.push(...pointAt(pts, s, s[a] + (L * k) / nseg));
    }
    newKeep.set(b, out.length / 3 - 1);
  }
  return { pts: Float64Array.from(out), keep: keep.map((k) => newKeep.get(Math.min(Math.max(k, 0), m - 1)) ?? 0) };
}

export function slicePolyline(pts, s, s0, s1) {
  const m = s.length;
  const a = Math.max(0, Math.min(s0, s1)), b = Math.min(s[m - 1], Math.max(s0, s1));
  const out = [...pointAt(pts, s, a)];
  for (let i = 0; i < m; i++) if (s[i] > a + 1e-9 && s[i] < b - 1e-9) out.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
  out.push(...pointAt(pts, s, b));
  return cleanPolyline(out);
}

export function transportFrames(pts) {
  const m = Math.floor(pts.length / 3);
  const T = new Float64Array(3 * m), N = new Float64Array(3 * m), B = new Float64Array(3 * m);
  if (m < 2) { if (m) { T[2] = 1; N[0] = 1; B[1] = 1; } return { T, N, B }; }
  const tan = (i) => unit(sub(P(pts, Math.min(m - 1, i + 1)), P(pts, Math.max(0, i - 1))));
  let t = tan(0);
  const ax = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let r = unit(sub(ax, t.map((x) => x * dot(ax, t))));
  T.set(t, 0); N.set(r, 0); B.set(cross(t, r), 0);
  for (let i = 0; i + 1 < m; i++) {
    const t1 = tan(i + 1);
    const v1 = sub(P(pts, i + 1), P(pts, i));
    const c1 = dot(v1, v1);
    if (c1 < 1e-24) { T.set(t1, 3 * (i + 1)); N.set(r, 3 * (i + 1)); B.set(cross(t1, r), 3 * (i + 1)); t = t1; continue; }
    const rL = sub(r, v1.map((x) => (x * 2 * dot(v1, r)) / c1));
    const tL = sub(t, v1.map((x) => (x * 2 * dot(v1, t)) / c1));
    const v2 = sub(t1, tL);
    const c2 = dot(v2, v2);
    let rn = c2 < 1e-24 ? rL : sub(rL, v2.map((x) => (x * 2 * dot(v2, rL)) / c2));
    rn = unit(sub(rn, t1.map((x) => x * dot(rn, t1))));
    T.set(t1, 3 * (i + 1)); N.set(rn, 3 * (i + 1)); B.set(cross(t1, rn), 3 * (i + 1));
    t = t1; r = rn;
  }
  return { T, N, B };
}

function builder() {
  const pos = [], nrm = [], col = [], idx = [];
  return {
    pos, nrm, col, idx,
    v(p, n, c) { pos.push(p[0], p[1], p[2]); nrm.push(n[0], n[1], n[2]); col.push(c[0], c[1], c[2], c[3] ?? 255); return pos.length / 3 - 1; },
    t(a, b, c, inv) { if (inv) idx.push(a, c, b); else idx.push(a, b, c); },
    done() {
      return { positions: Float32Array.from(pos), normals: Float32Array.from(nrm), indices: Uint32Array.from(idx), colors: Uint8Array.from(col) };
    },
  };
}

function addTube(bd, pts, F, from, to, radius, colour, { sides, capStart, capEnd, inverted }) {
  if (to <= from) return;
  const ring = [];
  for (let i = from; i <= to; i++) {
    const c = P(pts, i);
    const n = P(F.N, i), b = P(F.B, i);
    const r = [];
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      const u = [Math.cos(a) * n[0] + Math.sin(a) * b[0], Math.cos(a) * n[1] + Math.sin(a) * b[1], Math.cos(a) * n[2] + Math.sin(a) * b[2]];
      const s = inverted ? -1 : 1;
      r.push(bd.v([c[0] + radius * u[0], c[1] + radius * u[1], c[2] + radius * u[2]], [s * u[0], s * u[1], s * u[2]], colour));
    }
    ring.push(r);
  }
  for (let k = 0; k + 1 < ring.length; k++) {
    const A = ring[k], Bq = ring[k + 1];
    for (let j = 0; j < sides; j++) {
      const j1 = (j + 1) % sides;
      bd.t(A[j], A[j1], Bq[j], inverted);
      bd.t(A[j1], Bq[j1], Bq[j], inverted);
    }
  }
  const cap = (i, sign, R) => {
    const c = P(pts, i);
    const tn = P(F.T, i).map((x) => x * sign * (inverted ? -1 : 1));
    const n = P(F.N, i), b = P(F.B, i);
    const centre = bd.v(c, tn, colour);
    const rim = [];
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      const u = [Math.cos(a) * n[0] + Math.sin(a) * b[0], Math.cos(a) * n[1] + Math.sin(a) * b[1], Math.cos(a) * n[2] + Math.sin(a) * b[2]];
      rim.push(bd.v([c[0] + R * u[0], c[1] + R * u[1], c[2] + R * u[2]], tn, colour));
    }
    for (let j = 0; j < sides; j++) {
      const j1 = (j + 1) % sides;
      if (sign < 0) bd.t(centre, rim[j1], rim[j], inverted); else bd.t(centre, rim[j], rim[j1], inverted);
    }
  };
  if (capStart) cap(from, -1, radius);
  if (capEnd) cap(to, 1, radius);
}

export function tubeMesh(items, { sides = 8, caps = true, inverted = false, scale = 1 } = {}) {
  const bd = builder();
  for (const it of items || []) {
    const pts = it.pts instanceof Float64Array ? it.pts : cleanPolyline(it.pts);
    const m = Math.floor(pts.length / 3);
    if (m < 2) continue;
    const F = it.frames || transportFrames(pts);
    const r = (it.radius ?? 0.04) * scale;
    const cA = it.colors?.[0] ?? [128, 128, 128, 255], cB = it.colors?.[1] ?? cA;
    const k = Number.isInteger(it.split) && it.split > 0 && it.split < m - 1 ? it.split : null;
    const o = { sides: Math.max(3, sides | 0), inverted };
    if (k == null) addTube(bd, pts, F, 0, m - 1, r, cA, { ...o, capStart: caps, capEnd: caps });
    else {
      addTube(bd, pts, F, 0, k, r, cA, { ...o, capStart: caps, capEnd: false });
      addTube(bd, pts, F, k, m - 1, r, cB, { ...o, capStart: false, capEnd: caps });
    }
  }
  return bd.done();
}

export function mergeMeshes(list) {
  const ms = (list || []).filter((m) => m && m.positions?.length);
  let nv = 0, ni = 0;
  for (const m of ms) { nv += m.positions.length / 3; ni += m.indices.length; }
  const positions = new Float32Array(3 * nv), normals = new Float32Array(3 * nv), colors = new Uint8Array(4 * nv), indices = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const m of ms) {
    const k = m.positions.length / 3;
    positions.set(m.positions, 3 * ov);
    if (m.normals) normals.set(m.normals, 3 * ov);
    if (m.colors) colors.set(m.colors, 4 * ov);
    for (let q = 0; q < m.indices.length; q++) indices[oi + q] = m.indices[q] + ov;
    ov += k; oi += m.indices.length;
  }
  return { positions, normals, indices, colors };
}

export const dotLength = (radius) => 2 * radius;

export function dashIntervalsAlong(L, { on = 0, off = 0 } = {}) {
  if (!(L > 0) || !(on + off > 1e-6)) return [[0, Math.max(L, 0)]];
  const p = dashPattern([on, off, 0, 0], 1, L, 0, L, 0);
  return dashIntervals(p, L).filter(([a, b]) => b - a > 1e-6 || on <= 1e-6);
}

export function dashedTubeItems(item, weak, radius) {
  const pts = item.pts instanceof Float64Array ? item.pts : cleanPolyline(item.pts);
  const s = arcLengths(pts);
  const L = s[s.length - 1] || 0;
  if (!weak || weak.style === "solid" || !(weak.on + weak.off > 1e-6)) return [{ ...item, pts }];
  const sSplit = Number.isInteger(item.split) ? s[item.split] : Infinity;
  const out = [];
  const dot = weak.on <= 1e-6;
  for (let [a, b] of dashIntervalsAlong(L, weak)) {
    if (dot) { const c = 0.5 * (a + b); a = c - radius; b = c + radius; }
    a = Math.max(0, a); b = Math.min(L, b);
    if (b - a < 1e-6) continue;
    const piece = slicePolyline(pts, s, a, b);
    if (piece.length < 6) continue;
    const ci = 0.5 * (a + b) >= sSplit ? 1 : 0;
    const c = item.colors?.[ci] ?? item.colors?.[0];
    out.push({ pts: piece, radius: item.radius, colors: [c, c], split: null, lineDash: null });
  }
  return out;
}

export const LINE_DOT_HALF = 0.03;

export function dashedLineItems(item, weak) {
  return dashedTubeItems(item, weak, LINE_DOT_HALF);
}

export function lineSegments(items) {
  const pos = [], col = [];
  for (const it of items || []) {
    const pts = it.pts instanceof Float64Array ? it.pts : cleanPolyline(it.pts);
    const m = Math.floor(pts.length / 3);
    const k = Number.isInteger(it.split) ? it.split : m;
    for (let i = 0; i + 1 < m; i++) {
      pos.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2], pts[3 * i + 3], pts[3 * i + 4], pts[3 * i + 5]);
      const c = (i >= k ? it.colors?.[1] : it.colors?.[0]) ?? [80, 80, 80, 255];
      col.push(c[0], c[1], c[2], c[3] ?? 255);
    }
  }
  return { positions: Float32Array.from(pos), colors: Uint8Array.from(col) };
}

const outlineKey = (l) => (l?.outline ? `${l.outline.color}/${l.outline.scale}` : "");
const weakKey = (l) => (l?.weak ? `${l.weak.style}/${l.weak.on}/${l.weak.off}` : "");
export function samePathLook(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.mode === b.mode && a.radius === b.radius && a.weakRadius === b.weakRadius && a.lineWidth === b.lineWidth
    && a.weakLineWidth === b.weakLineWidth && a.shade === b.shade && outlineKey(a) === outlineKey(b) && weakKey(a) === weakKey(b)
    && String(a.lineDash) === String(b.lineDash);
}

export function pathDrawItems(p) {
  const looks = p?.looks || [];
  const A = looks[0] ?? looks[1], B = looks[1] ?? looks[0];
  if (!A || !B) return [];
  if (samePathLook(A, B)) return A.mode === "none" ? [] : [{ pts: p.pts, split: p.split, colors: p.colors, look: A, half: null }];
  const m = Math.floor(p.pts.length / 3);
  const k = Math.max(0, Math.min(m - 1, Number.isInteger(p.split) ? p.split : m - 1));
  const out = [];
  const spans = [[0, k], [k, m - 1]];
  for (let h = 0; h < 2; h++) {
    const L = h ? B : A;
    const [i0, i1] = spans[h];
    if (L.mode === "none" || i1 - i0 < 1) continue;
    const c = p.colors?.[h] ?? p.colors?.[0];
    out.push({ pts: p.pts.slice(3 * i0, 3 * i1 + 3), split: null, colors: [c, c], look: L, half: h });
  }
  return out;
}

export function sceneMeshes(plan, look) {
  const meshes = [], outLines = [];
  const put = (id, mesh, spec) => { if (mesh && mesh.indices?.length) meshes.push({ id, mesh, spec }); };

  if (plan.cps.length) {
    const C = plan.cps.flatMap((c) => c.pos);
    const R = plan.cps.map((c) => c.r);
    const col = plan.cps.map((c) => rgbaOf(c.color));
    const level = sphereLevel(plan.cps.length);
    put(TOPO_IDS.cp, cpMesh(C, R, col, { level }), {
      lit: look.cps.lit, specular: look.cps.specular, shininess: look.cps.shininess, doubleSided: false,
    });
  }

  const tubes = [], weakTubes = [], hulls = [], lines = [], weakLines = [];
  const sides = plan.paths.length > 300 ? 6 : 8;
  let lineLook = null;               // the look of the first line piece: the width and dash of the screen lines
  for (const p of plan.paths) {
    for (const it of pathDrawItems(p)) {
      const L = it.look;
      const cols = it.colors.map((c) => rgbaOf(c));
      if (L.mode === "line") {
        lineLook ??= L;
        if (p.weak) weakLines.push(...dashedLineItems({ pts: it.pts, split: it.split, colors: cols }, L.weak));
        else lines.push({ pts: it.pts, split: it.split, colors: cols });
        continue;
      }
      if (L.mode !== "tube") continue;
      const radius = p.weak ? L.weakRadius : L.radius;
      const item = { pts: it.pts, split: it.split, colors: cols, radius };
      if (p.weak) {
        const pieces = dashedTubeItems(item, L.weak, radius);
        weakTubes.push(...pieces);
        if (L.outline) hulls.push(...pieces.map((q) => ({ ...q, outline: L.outline })));
      } else {
        tubes.push(item);
        if (L.outline) hulls.push({ ...item, outline: L.outline });
      }
    }
  }
  const PL = look.path;
  const tubeSpec = () => ({ lit: PL.lit, specular: PL.specular, shininess: PL.shininess, doubleSided: false });
  put(TOPO_IDS.paths, tubeMesh(tubes, { sides }), tubeSpec());
  put(TOPO_IDS.weak, tubeMesh(weakTubes, { sides }), tubeSpec());
  const hullMeshes = [];
  if (hulls.length) {
    const byColour = hulls.map((h) => ({ ...h, colors: [rgbaOf(h.outline.color), rgbaOf(h.outline.color)], split: null }));
    hullMeshes.push(tubeMesh(byColour, { sides, inverted: true, scale: hulls[0].outline.scale }));
  }
  if (look.cps.outline && plan.cps.length) {
    const oc = rgbaOf(look.cps.outline.color);
    hullMeshes.push(cpMesh(plan.cps.flatMap((c) => c.pos), plan.cps.map((c) => c.r), plan.cps.map(() => oc),
      { level: sphereLevel(plan.cps.length), scale: 1 + 0.5 * (look.cps.outline.scale - 1), inverted: true }));
  }
  if (hullMeshes.length) put(TOPO_IDS.outline, mergeMeshes(hullMeshes), { lit: false, doubleSided: false });
  if (lines.length || weakLines.length) {
    const LL = lineLook ?? PL;
    const w = LL.lineWidth;
    for (const [id, list] of [[TOPO_IDS.lines, lines], [`${TOPO_IDS.lines}-weak`, weakLines]]) {
      if (!list.length) continue;
      const seg = lineSegments(list);
      if (!seg.positions.length) continue;
      outLines.push({ id, positions: seg.positions, colors: seg.colors, width: w, fog: true });
    }
  }
  return { meshes, lines: outLines };
}

export function viewDir(camera) {
  try {
    const m = camera?.rotationMatrix?.();
    if (!m || m.length < 9) return null;
    return unit([m[2], m[5], m[8]]);
  } catch (_) { return null; }
}

export function screenRadii(project, centers, radii) {
  const C = flat3(centers);
  const n = Math.floor(C.length / 3);
  const pts = new Float32Array(12 * n);
  for (let i = 0; i < n; i++) {
    const r = Array.isArray(radii) || ArrayBuffer.isView(radii) ? radii[i] : radii;
    for (let k = 0; k < 4; k++) {
      pts[12 * i + 3 * k] = C[3 * i]; pts[12 * i + 3 * k + 1] = C[3 * i + 1]; pts[12 * i + 3 * k + 2] = C[3 * i + 2];
      if (k > 0) pts[12 * i + 3 * k + (k - 1)] += r;
    }
  }
  const s = project(pts);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let q = 0;
    for (let k = 1; k < 4; k++) q += (s[12 * i + 3 * k] - s[12 * i]) ** 2 + (s[12 * i + 3 * k + 1] - s[12 * i + 1]) ** 2;
    out[i] = Math.sqrt(q / 2);
  }
  return out;
}

export function inFrontOfSphere(p, extra, a, R, d) {
  const v = sub(p, a);
  const along = dot(v, d);
  const rho2 = dot(v, v) - along * along;
  if (rho2 >= R * R) return true;
  return along + extra >= Math.sqrt(Math.max(R * R - rho2, 0)) - 1e-6;
}

export function pickCp(x, y, items, { tol = 3, occluded = null } = {}) {
  let best = -1, bd = Infinity;
  (items || []).forEach((it, k) => {
    if (!it || !isNum(it.x) || !isNum(it.y)) return;
    const d = Math.hypot(it.x - x, it.y - y);
    if (d > (it.r || 0) + tol || d >= bd) return;
    if (occluded && occluded(it)) return;
    best = k; bd = d;
  });
  return best;
}

export function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 > 1e-12 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t };
}

export function pickSegment(x, y, polylines, { tol = 5, occluded = null } = {}) {
  let best = null;
  (polylines || []).forEach((pl, index) => {
    if (!pl) return;
    for (let k = 0; k + 3 < pl.length; k += 2) {
      const { d, t } = segmentDistance(x, y, pl[k], pl[k + 1], pl[k + 2], pl[k + 3]);
      if (!(d <= tol) || (best && d >= best.d)) continue;
      const hit = { index, k: k / 2, t, d };
      if (occluded && occluded(hit)) continue;
      best = hit;
    }
  });
  return best;
}
