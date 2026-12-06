import { boundsOf } from "./math.js";

export const DOT_SHINE_DEFAULT = 0.15;

const isView = (x) => ArrayBuffer.isView(x);
const flatOf = (a) => (a == null ? null : isView(a) ? a : a.data != null && isView(a.data) ? a.data : Array.isArray(a) ? a.flat(2) : null);

export function normalizeSpheres(spheres, colors = null, scalars = null) {
  const c = flatOf(spheres?.centers);
  if (!c) throw new Error("addMesh: spheres.centers required");
  const r = Number(spheres.radius);
  if (!(r > 0) || !Number.isFinite(r)) throw new Error("addMesh: spheres.radius must be a positive number");
  const n = Math.floor(c.length / 3);
  const centers = c instanceof Float32Array && c.length === 3 * n ? c : Float32Array.from(c.subarray ? c.subarray(0, 3 * n) : c.slice(0, 3 * n));
  const col = flatOf(colors);
  const sc = flatOf(scalars);
  return {
    centers, radius: r, n,
    colors: col && col.length >= 3 * n ? col : null,
    scalars: sc && sc.length >= n ? (sc instanceof Float32Array ? sc : Float32Array.from(sc)) : null,
  };
}

export function sphereBounds(sph) {
  const b = boundsOf(sph?.centers || new Float32Array(0));
  if (!b.count) return b;
  const r = sph.radius;
  const min = b.min.map((v) => v - r), max = b.max.map((v) => v + r);
  return { min, max, center: b.center, radius: b.radius + r, count: b.count };
}

export function sphereQuadHalf(d, r) {
  if (!(r > 0)) return 0;
  if (d === Infinity) return r;
  if (!(d > r * 1.0001)) return 0;
  return (r * d) / Math.sqrt(d * d - r * r);
}

export function raySphere(ro, rd, c, r) {
  const oc = [ro[0] - c[0], ro[1] - c[1], ro[2] - c[2]];
  const b = oc[0] * rd[0] + oc[1] * rd[1] + oc[2] * rd[2];
  const q = [oc[0] - b * rd[0], oc[1] - b * rd[1], oc[2] - b * rd[2]];
  const h = r * r - (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]);
  if (h < 0) return null;
  return -b - Math.sqrt(h);
}

export function quadBuffers(sph) {
  const n = sph?.n || 0;
  const C = sph?.centers;
  const corners = new Int8Array(8 * n), centers = new Float32Array(12 * n), indices = new Uint32Array(6 * n);
  const src = sph?.colors || null;
  const colorComps = src ? (src.length >= 4 * n ? 4 : 3) : 0;
  const colors = src ? new (src instanceof Uint8Array || src instanceof Uint8ClampedArray ? Uint8Array : Float32Array)(4 * colorComps * n) : null;
  const scalars = sph?.scalars ? new Float32Array(4 * n) : null;
  const CORNER = [-1, -1, 1, -1, -1, 1, 1, 1];
  for (let i = 0; i < n; i++) {
    corners.set(CORNER, 8 * i);
    const x = C[3 * i], y = C[3 * i + 1], z = C[3 * i + 2];
    for (let k = 0; k < 4; k++) {
      const o = 3 * (4 * i + k);
      centers[o] = x; centers[o + 1] = y; centers[o + 2] = z;
      if (colors) for (let c = 0; c < colorComps; c++) colors[colorComps * (4 * i + k) + c] = src[colorComps * i + c];
      if (scalars) scalars[4 * i + k] = sph.scalars[i];
    }
    const v = 4 * i, o = 6 * i;
    indices[o] = v; indices[o + 1] = v + 1; indices[o + 2] = v + 2;
    indices[o + 3] = v + 2; indices[o + 4] = v + 1; indices[o + 5] = v + 3;
  }
  return { corners, centers, colors, colorComps, scalars, indices };
}

export function fallbackShape(n) {
  return n <= 4000 ? "ico1" : n <= 50000 ? "ico" : "octa";
}

const SHAPES = new Map();
function unitShape(name) {
  if (SHAPES.has(name)) return SHAPES.get(name);
  let v, f;
  if (name === "octa") {
    v = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    f = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  } else {
    const t = (1 + Math.sqrt(5)) / 2;
    v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
      [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  }
  const norm = (p) => { const l = Math.hypot(p[0], p[1], p[2]); return [p[0] / l, p[1] / l, p[2] / l]; };
  v = v.map(norm);
  if (name === "ico1") {
    const mid = new Map();
    const m = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mid.has(k)) { v.push(norm([(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2])); mid.set(k, v.length - 1); }
      return mid.get(k);
    };
    const nf = [];
    for (const [a, b, c] of f) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    f = nf;
  }
  for (const tri of f) {
    const [a, b, c] = tri.map((i) => v[i]);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * a[0] + ny * a[1] + nz * a[2] < 0) { const x = tri[1]; tri[1] = tri[2]; tri[2] = x; }
  }
  const out = { positions: Float32Array.from(v.flat()), indices: Uint32Array.from(f.flat()) };
  SHAPES.set(name, out);
  return out;
}

export function fallbackMesh(sph) {
  const n = sph?.n || 0;
  const S = unitShape(fallbackShape(n));
  const nv = S.positions.length / 3, nt = S.indices.length / 3;
  const positions = new Float32Array(3 * nv * n), normals = new Float32Array(3 * nv * n), indices = new Uint32Array(3 * nt * n);
  const src = sph?.colors || null;
  const comps = src ? (src.length >= 4 * n ? 4 : 3) : 0;
  const colors = src ? new (src instanceof Uint8Array || src instanceof Uint8ClampedArray ? Uint8Array : Float32Array)(comps * nv * n) : null;
  const scalars = sph?.scalars ? new Float32Array(nv * n) : null;
  const C = sph?.centers, r = sph?.radius || 0;
  for (let i = 0; i < n; i++) {
    const o = i * nv;
    for (let k = 0; k < nv; k++) {
      const q = 3 * (o + k);
      const ux = S.positions[3 * k], uy = S.positions[3 * k + 1], uz = S.positions[3 * k + 2];
      positions[q] = C[3 * i] + r * ux; positions[q + 1] = C[3 * i + 1] + r * uy; positions[q + 2] = C[3 * i + 2] + r * uz;
      normals[q] = ux; normals[q + 1] = uy; normals[q + 2] = uz;
      if (colors) for (let c = 0; c < comps; c++) colors[comps * (o + k) + c] = src[comps * i + c];
      if (scalars) scalars[o + k] = sph.scalars[i];
    }
    for (let k = 0; k < 3 * nt; k++) indices[3 * i * nt + k] = o + S.indices[k];
  }
  return { positions, normals, indices, colors, scalars };
}

export function attachFallback(m) {
  const get = (k) => () => {
    if (!m._fallback) m._fallback = fallbackMesh(m.spheres);
    return m._fallback[k];
  };
  for (const k of ["positions", "normals", "indices", "colors", "scalars"]) {
    Object.defineProperty(m, k, { get: get(k), set() { /* the sphere data are the source: ignored */ }, enumerable: true, configurable: true });
  }
  return m;
}

export function dropFallback(m) { if (m) m._fallback = null; }
