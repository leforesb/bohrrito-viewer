const KIND = Object.freeze({ STYLE: 0, ELLIPSOID: 1, ISOTROPIC: 2, NPD: 3, HYDROGEN: 4 });
export { KIND };

function erf(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? 1 - r : r - 1;
}

export function chi2Cdf3(x) {
  if (!(x > 0)) return 0;
  const s = Math.sqrt(x);
  return erf(s / Math.SQRT2) - Math.sqrt(2 / Math.PI) * s * Math.exp(-x / 2);
}

const scaleCache = new Map();
export function probabilityScale(percent) {
  let p = +percent;
  if (!Number.isFinite(p)) p = 50;
  p = Math.min(99.9, Math.max(1, p));
  const hit = scaleCache.get(p);
  if (hit) return hit;
  const target = p / 100;
  let lo = 0, hi = 10;   // c in Å-free units: the CDF of c is P(χ²₃ ≤ c²)
  for (let k = 0; k < 80; k++) {
    const mid = 0.5 * (lo + hi);
    if (chi2Cdf3(mid * mid) < target) lo = mid; else hi = mid;
  }
  const c = 0.5 * (lo + hi);
  scaleCache.set(p, c);
  return c;
}

const asMatrix = (U) => (Array.isArray(U[0]) ? U.map((r) => r.slice()) : [[U[0], U[3], U[4]], [U[3], U[1], U[5]], [U[4], U[5], U[2]]]);

export function eigenSym3(U) {
  const a = asMatrix(U);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    const scale = Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]);
    if (off <= 1e-15 * Math.max(scale, 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {          // A <- A J (columns p, q)
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {          // A <- J^T A (rows p, q)
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {          // V <- V J
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  const values = order.map((i) => a[i][i]);
  const vectors = order.map((i) => [v[0][i], v[1][i], v[2][i]]);
  const [x, y] = vectors;
  vectors[2] = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  return { values, vectors };
}

export function ellipsoidOf(U, c) {
  const { values, vectors } = eigenSym3(U);
  if (!values.every((l) => Number.isFinite(l)) || values[2] <= 0) return null;
  return { axes: vectors, semi: values.map((l) => c * Math.sqrt(l)) };
}

export function ellipsoidExtent(ell, dir) {
  let q = 0;
  for (let k = 0; k < 3; k++) {
    const e = ell.axes[k];
    const d = (e[0] * dir[0] + e[1] * dir[1] + e[2] * dir[2]) / ell.semi[k];
    q += d * d;
  }
  return 1 / Math.sqrt(Math.max(q, 1e-300));
}

export function silhouetteMatrix(ell, R) {
  const m = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const e = ell.axes[k], a = ell.semi[k];
    const vx = R ? R[0] * e[0] + R[1] * e[1] + R[2] * e[2] : e[0];
    const vy = R ? R[3] * e[0] + R[4] * e[1] + R[5] * e[2] : e[1];
    m[0] += a * a * vx * vx;
    m[1] += a * a * vx * vy;
    m[2] += a * a * vy * vy;
  }
  return m;
}

export function minorRadius(m) {
  const h = 0.5 * (m[0] + m[2]);
  const q = Math.sqrt(Math.max(0.25 * (m[0] - m[2]) ** 2 + m[1] * m[1], 0));
  return Math.sqrt(Math.max(h - q, 0));
}

export const MARK_CAP = 0.06;
export function markLine({ width, rate, pixelWorld, minPx = 1, minorPx = Infinity }) {
  const one = Math.max(minPx, 1e-3);
  let w = Math.max(width / rate, Math.min(width / pixelWorld, one));
  w = Math.min(w, 2 * MARK_CAP * minorPx);
  return w >= one ? { half: 0.5 * w, alpha: 1 } : { half: 0.5 * one, alpha: w / one };
}
export function markAa(pxRatio) { return 0.5 / Math.max(Number(pxRatio) || 1, 0.05); }
export function markCoverage(distPx, line, aaPx = 0.5) {
  return line.alpha * Math.min(1, Math.max(0, (line.half - Math.abs(distPx)) / (2 * aaPx) + 0.5));
}

export const RAISED_CAP = 0.12;          // half width ≤ RAISED_CAP × the projected minor radius (small ellipsoids)
export const RAISED_FADE = [2, 3.5];     // full width in output px: below 2 the flat look, above 3.5 the relief
export const RAISED_BEVEL = 0.25;        // square: bevel of the top edges (fraction of min(a, h))
export const RAISED_S_MAX = 2;           // |s| clamp: grazing views near the outline (the surface curves away)
export const RAISED_BLACK = 0.12;        // "black" marking material (grey level that the light can model)
export const RAISED_SHEEN = [0.3, 6];    // broad gloss lobe (weight, exponent) on top of the scheme's specular
export const RAISED_SEAM = 0.55;         // contact seam darkening at the foot of the profile
export const RAISED_SHADOW = 0.25;       // cast shadow darkening on the side away from the light
export const RAISED_TOP_GLOSS = 0.3;     // square: gloss factor of the flat top (a flat face between bright / dark edges)

const clamp01 = (v) => Math.min(1, Math.max(0, v));
export function smoothstep(e0, e1, x) { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }

export function raisedBlend(facingPx, onePx = 1) {
  return smoothstep(RAISED_FADE[0], RAISED_FADE[1], facingPx / Math.max(onePx, 1e-3));
}

export function raisedSize({ width, height, pixelWorld, minorPx = Infinity, onePx = 1 }) {
  const hw = 0.5 * width;
  const a = Math.min(hw, RAISED_CAP * minorPx * pixelWorld);
  const h = (height * a) / Math.max(hw, 1e-6);
  return { a, h, k: raisedBlend((2 * a) / pixelWorld, onePx) };
}
export function raisedSeamWidth(a, rate, onePx = 1) { return Math.max(0.2 * a, onePx * rate); }

function squareFaces(a, h) {
  const c = RAISED_BEVEL * Math.min(a, h), r = Math.SQRT1_2, db = (a + h - c) * r;
  return [[-1, 0, a], [1, 0, a], [0, 1, h], [-r, r, db], [r, r, db]];
}
function squareVertices(a, h) {
  const c = RAISED_BEVEL * Math.min(a, h);
  return [[-a, 0], [-a, h - c], [-a + c, h], [a - c, h], [a, h - c], [a, 0]];
}

export function raisedHit({ x0, s, a, h, square = false }) {
  s = Math.max(-RAISED_S_MAX, Math.min(RAISED_S_MAX, s));
  if (!square) {
    const R = Math.sqrt(a * a + h * h * s * s);
    const lo = s > 0 ? -R : -a, hi = s > 0 ? a : R;
    const A = (s * s) / (a * a) + 1 / (h * h), B = (x0 * s) / (a * a), Cq = (x0 * x0) / (a * a) - 1;
    const disc = B * B - A * Cq;
    const y = (-B + Math.sqrt(Math.max(disc, 0))) / A;
    const hit = disc >= 0 && y >= 0;
    const x = x0 + s * Math.max(y, 0);
    const n = norm2([x / (a * a), Math.max(y, 0) / (h * h)]);
    return { hit, lo, hi, x, y: Math.max(y, 0), n, face: "tube" };
  }
  const vx = squareVertices(a, h).map(([px, py]) => px - py * s);
  const lo = Math.min(...vx), hi = Math.max(...vx);
  let up = Infinity, low = 0, nUp = [0, 1], ok = true, fi = -1;
  squareFaces(a, h).forEach(([nx, ny, d], i) => {
    const c = nx * s + ny, rhs = d - nx * x0;
    if (Math.abs(c) < 1e-12) { if (rhs < 0) ok = false; return; }
    if (c > 0) { if (rhs / c < up) { up = rhs / c; nUp = [nx, ny]; fi = i; } }
    else low = Math.max(low, rhs / c);
  });
  const hit = ok && up >= low && up >= 0;
  const y = Math.max(0, Math.min(up, h));
  return { hit, lo, hi, x: x0 + s * y, y, n: nUp, face: fi === 2 ? "top" : fi >= 3 ? "bevel" : "wall" };
}
function norm2(v) { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }

export function raisedNormal2(x, a, h, square = false) {
  if (!square) {
    const q = Math.max(1 - (x / a) ** 2, 0);
    return norm2([x / (a * a), Math.sqrt(q) / h]);
  }
  const c = RAISED_BEVEL * Math.min(a, h);
  if (Math.abs(x) > a - c) return [Math.sign(x) * Math.SQRT1_2, Math.SQRT1_2];
  return [0, 1];
}
export function raisedHeight(x, a, h, square = false) {
  if (Math.abs(x) >= a) return 0;
  if (!square) return h * Math.sqrt(Math.max(1 - (x / a) ** 2, 0));
  const c = RAISED_BEVEL * Math.min(a, h);
  return Math.min(h, h - c + (a - Math.abs(x)));
}

export function raisedSeam({ x0, a, h, seamW, lT, lN }) {
  const e = Math.abs(x0) - a;
  if (e < 0) return RAISED_SEAM;
  let dark = RAISED_SEAM * (1 - smoothstep(0, seamW, e));
  if (lN > 0 && Math.sign(x0) === -Math.sign(lT) && lT !== 0) {
    const len = Math.min((h * Math.abs(lT)) / Math.max(lN, 0.3), 1.5 * h);
    if (len > 0) dark = Math.max(dark, RAISED_SHADOW * (1 - smoothstep(0, len, e)));
  }
  return dark;
}

export function raisedLight({ base, n, V, L, ambient, diffuse, specular, shininess, gloss = 1 }) {
  const nd = Math.max(dot3(n, L), 0);
  const H = normalize3([L[0] + V[0], L[1] + V[1], L[2] + V[2]]);
  const nh = Math.max(dot3(n, H), 0);
  const sp = specular * Math.pow(nh, shininess) + gloss * RAISED_SHEEN[0] * Math.pow(nh, RAISED_SHEEN[1]);
  return base.map((b) => b * (ambient + diffuse * nd) + sp);
}
export function raisedBase(markColor, rgb) { return markColor === "element" ? rgb.map((c) => c * 0.5) : [RAISED_BLACK, RAISED_BLACK, RAISED_BLACK]; }
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function normalize3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

export function principalEllipse(ell, k, segments = 48) {
  const i = (k + 1) % 3, j = (k + 2) % 3;
  const ei = ell.axes[i], ej = ell.axes[j], ai = ell.semi[i], aj = ell.semi[j];
  const out = [];
  for (let s = 0; s < segments; s++) {
    const t = (2 * Math.PI * s) / segments;
    const ci = ai * Math.cos(t), cj = aj * Math.sin(t);
    out.push([ci * ei[0] + cj * ej[0], ci * ei[1] + cj * ej[1], ci * ei[2] + cj * ej[2]]);
  }
  return out;
}

const eigenCache = new WeakMap();
function eigenOf(adp, n) {
  let e = eigenCache.get(adp);
  if (e && e.n === n) return e;
  const values = new Float64Array(3 * n).fill(NaN);
  const vectors = new Float64Array(9 * n);
  for (let i = 0; i < n; i++) {
    const o = 6 * i;
    const u = [adp[o], adp[o + 1], adp[o + 2], adp[o + 3], adp[o + 4], adp[o + 5]];
    if (!u.every(Number.isFinite)) continue;
    const r = eigenSym3(u);
    for (let k = 0; k < 3; k++) {
      values[3 * i + k] = r.values[k];
      for (let m = 0; m < 3; m++) vectors[9 * i + 3 * k + m] = r.vectors[k][m];
    }
  }
  e = { n, values, vectors };
  eigenCache.set(adp, e);
  return e;
}

export function buildEllipsoids({ n, Z = null, adp = null, uiso = null, npd = null, opts = {}, enabled = null } = {}) {
  const data = new Float32Array(12 * n);
  const radius = new Float32Array(n).fill(NaN);
  const kind = new Uint8Array(n);
  const out = { data, radius, kind, count: 0, npd: [], hasData: !!(adp || uiso) };
  if (!n || !out.hasData) return out;
  const c = probabilityScale(opts.probability ?? 50);
  const hFixed = (opts.hydrogens ?? "fixed") !== "adp";
  const hR = Number.isFinite(+opts.hydrogenRadius) && +opts.hydrogenRadius > 0 ? +opts.hydrogenRadius : 0.1;
  const eig = adp ? eigenOf(adp, n) : null;
  for (let i = 0; i < n; i++) {
    if (enabled && !enabled(i)) continue;
    const z = Z ? Z[i] : 6;
    if (z === 1 && hFixed) { kind[i] = KIND.HYDROGEN; radius[i] = hR; continue; }
    const l0 = eig ? eig.values[3 * i] : NaN;
    if (Number.isFinite(l0)) {
      const l2 = eig.values[3 * i + 2];
      const flagged = npd && npd[i];
      if (l2 > 0 && !flagged) {
        let gm = 1;
        for (let k = 0; k < 3; k++) {
          const a = c * Math.sqrt(eig.values[3 * i + k]);
          gm *= a;
          for (let m = 0; m < 3; m++) data[12 * i + 4 * k + m] = eig.vectors[9 * i + 3 * k + m];
          data[12 * i + 4 * k + 3] = a;
        }
        kind[i] = KIND.ELLIPSOID;
        radius[i] = Math.cbrt(gm);   // sphere of the same volume (sphere fallbacks: vector export, labels)
        out.count++;
        continue;
      }
      out.npd.push(i);
      kind[i] = KIND.NPD;
      const ueq = (adp[6 * i] + adp[6 * i + 1] + adp[6 * i + 2]) / 3;
      if (ueq > 0) radius[i] = c * Math.sqrt(ueq);
      continue;
    }
    if (npd && npd[i]) { out.npd.push(i); kind[i] = KIND.NPD; }
    const u = uiso ? uiso[i] : NaN;
    if (u > 0) { if (!kind[i]) kind[i] = KIND.ISOTROPIC; radius[i] = c * Math.sqrt(u); }
  }
  return out;
}
