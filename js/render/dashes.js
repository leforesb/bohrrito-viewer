export const DASH_KINDS = Object.freeze(["aromatic", "hbond", "partial"]);
export const DASH_MODES = Object.freeze(["spacing", "count"]);
export const DASH_MAX = 24;
const DASH_EPS = 1e-4;   // Å (shaders/dash.js DASH_EPS)
export const DASH_COUNT_DEFAULT = Object.freeze({ aromatic: 3, hbond: 5, partial: 3 });

const fin = (v, d) => (Number.isFinite(+v) ? +v : d);

export function dashSpec(bond, kind) {
  const d = bond?.dash?.[kind];
  const on = Array.isArray(d) ? Math.max(0, fin(d[0], 0)) : 0;
  const off = Array.isArray(d) ? Math.max(0, fin(d[1], 0)) : 0;
  const mode = bond?.dashMode?.[kind] === "count" ? 1 : 0;
  const count = Math.max(1, Math.round(fin(bond?.dashCount?.[kind], DASH_COUNT_DEFAULT[kind] ?? 3)));
  return [on, off, mode, count];
}

export function dashUniforms(bond) {
  const out = new Float32Array(16);
  DASH_KINDS.forEach((k, i) => out.set(dashSpec(bond, k), 4 * (i + 1)));
  return out;
}

const clamp = (x, a, b) => Math.min(Math.max(x, a), b);

export function dashPattern(spec, unit, Lt, v0, v1, cap = 0) {
  const on = spec[0] * unit, off = spec[1] * unit;
  if (!(spec[2] >= 0.5)) return { c0: 0.5 * Lt, per: Math.max(on + off, 1e-4), on, n: 0 };
  const n = Math.max(Math.floor(spec[3] + 0.5), 1);
  v0 = clamp(v0, 0, Lt); v1 = clamp(v1, 0, Lt);
  if (v1 - v0 < 1e-4) { v0 = 0; v1 = Lt; }
  const per = Math.max((v1 - v0) / n, 1e-4);
  const frac = on + off > 1e-9 ? on / (on + off) : 0;
  return { c0: v0 + 0.5 * per, per, on: Math.max(per * frac - cap, 0), n };
}

export function dashIntervals(p, Lt) {
  const out = [];
  const k0 = p.n > 0 ? 0 : Math.ceil((0 - p.c0 - 0.5 * p.on) / p.per);
  const k1 = p.n > 0 ? p.n - 1 : Math.floor((Lt - p.c0 + 0.5 * p.on) / p.per);
  for (let k = k0; k <= k1; k++) {
    const c = p.c0 + k * p.per;
    const s0 = Math.max(c - 0.5 * p.on, 0), s1 = Math.min(c + 0.5 * p.on, Lt);
    if (s1 >= s0) out.push([s0, s1]);
  }
  return out;
}

export const toBond = (f, wA, wB) => (f * wA) / Math.max((1 - f) * wB + f * wA, 1e-9);
export const toScreen = (t, wA, wB) => (t * wB) / Math.max((1 - t) * wA + t * wB, 1e-9);

export function dashDistance(along, across, L2, Lt, wA, wB, p, R, shrink = 0) {
  const L2s = Math.max(L2, 1e-9), Lts = Math.max(Lt, 1e-6);
  const sLo = Lt * toBond(clamp((along - R) / L2s, 0, 1), wA, wB);
  const sHi = Lt * toBond(clamp((along + R) / L2s, 0, 1), wA, wB);
  let kLo = Math.ceil((sLo - p.c0 - 0.5 * p.on - DASH_EPS) / p.per), kHi = Math.floor((sHi - p.c0 + 0.5 * p.on + DASH_EPS) / p.per);
  if (p.n > 0.5) { kLo = Math.max(kLo, 0); kHi = Math.min(kHi, p.n - 1); }
  if (kHi - kLo > DASH_MAX) return Math.hypot(along - clamp(along, 0, L2), across);   // denser than the caps: solid
  let d = 1e9;
  for (let k = kLo; k <= kHi; k++) {
    const c = p.c0 + k * p.per;
    let s0 = Math.max(c - 0.5 * p.on, 0);
    const s1 = Math.min(c + 0.5 * p.on, Lt);
    if (s1 < s0 - DASH_EPS) continue;   // a dash ending exactly at the segment's end (a periodic stub's free end) is kept
    s0 = Math.min(s0, s1);
    let a0 = L2 * toScreen(s0 / Lts, wA, wB), a1 = L2 * toScreen(s1 / Lts, wA, wB);
    if (shrink > 0) { const m = 0.5 * (a0 + a1); a0 = Math.min(a0 + shrink, m); a1 = Math.max(a1 - shrink, m); }
    d = Math.min(d, Math.hypot(along - clamp(along, a0, a1), across));
  }
  return d;
}
