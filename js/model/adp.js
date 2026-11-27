const cache = new WeakMap();

function flatData(v) {
  if (!v) return null;
  if (ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v;
  if (v.data && Array.isArray(v.shape)) return v.data;
  return null;
}

export function adpOf(s) {
  const v = s?.extra?.adp;
  const n = s?.n ?? 0;
  if (!v || !n || typeof v !== "object") return null;
  const hit = cache.get(v);
  if (hit && hit.length === 6 * n) return hit;
  const d = flatData(v);
  if (!d) return null;
  let out = null;
  if (d.length === 6 * n && (ArrayBuffer.isView(d) || typeof d[0] !== "object" || d[0] === null)) {
    out = d instanceof Float64Array ? d : Float64Array.from(d, (x) => (x == null ? NaN : +x));
  } else if (d.length === n && Array.isArray(d)) {
    out = new Float64Array(6 * n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const r = d[i];
      if (r && r.length === 6) for (let k = 0; k < 6; k++) out[6 * i + k] = r[k] == null ? NaN : +r[k];
    }
  }
  if (out) cache.set(v, out);
  return out;
}

export function uisoOf(s) {
  const v = s?.atomProps?.get?.("U_iso");
  const d = flatData(v);
  return d && d.length === s.n ? (d instanceof Float64Array ? d : Float64Array.from(d, (x) => (x == null ? NaN : +x))) : null;
}

export function npdOf(s) {
  const d = flatData(s?.extra?.adp_npd);
  return d && d.length === s.n ? (d instanceof Uint8Array ? d : Uint8Array.from(d, (x) => (x ? 1 : 0))) : null;
}

export function adpMatrix(adp, i) {
  const o = 6 * i;
  const u = [adp[o], adp[o + 1], adp[o + 2], adp[o + 3], adp[o + 4], adp[o + 5]];
  if (!u.every(Number.isFinite)) return null;
  return [[u[0], u[3], u[4]], [u[3], u[1], u[5]], [u[4], u[5], u[2]]];
}

export function adpUeq(adp, i) {
  const o = 6 * i;
  return (adp[o] + adp[o + 1] + adp[o + 2]) / 3;
}

export function rotateAdp(adp, M, sel = null) {
  const out = Float64Array.from(adp);
  const n = adp.length / 6;
  for (let i = 0; i < n; i++) {
    if (sel && !sel[i]) continue;
    const U = adpMatrix(adp, i);
    if (!U) continue;
    const T = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) T[r][c] = M[3 * r] * U[0][c] + M[3 * r + 1] * U[1][c] + M[3 * r + 2] * U[2][c];
    const R = (r, c) => T[r][0] * M[3 * c] + T[r][1] * M[3 * c + 1] + T[r][2] * M[3 * c + 2];
    const o = 6 * i;
    out[o] = R(0, 0); out[o + 1] = R(1, 1); out[o + 2] = R(2, 2);
    out[o + 3] = R(0, 1); out[o + 4] = R(0, 2); out[o + 5] = R(1, 2);
  }
  return out;
}

export function withAdp(s, adp) {
  return { ...(s.extra || {}), adp: { data: adp, shape: [adp.length / 6, 6], dtype: "float64" } };
}

export function turnAdp(s, M, sel = null) {
  const adp = adpOf(s);
  if (!adp) return false;
  const m = M && M.length === 3 && M[0] && M[0].length === 3 ? [...M[0], ...M[1], ...M[2]].map(Number) : Array.from(M || [], Number);
  if (m.length !== 9 || !m.every(Number.isFinite)) return false;
  s.extra = withAdp(s, rotateAdp(adp, m, sel));
  return true;
}

const flat9 = (M) => (M && M.length === 3 && M[0] && M[0].length === 3 ? [...M[0], ...M[1], ...M[2]].map(Number) : Array.from(M || [], Number));

export function turnAdpBlocks(s, from, block, mats) {
  const adp = adpOf(s);
  if (!adp || !(block > 0) || !mats?.length) return false;
  let out = adp;
  const n = adp.length / 6;
  mats.forEach((M, r) => {
    const m = flat9(M);
    if (m.length !== 9 || !m.every(Number.isFinite)) return;
    const sel = new Uint8Array(n);
    for (let i = from + r * block; i < Math.min(n, from + (r + 1) * block); i++) sel[i] = 1;
    out = rotateAdp(out, m, sel);
  });
  if (out === adp) return false;
  s.extra = withAdp(s, out);
  return true;
}

export function stackAdp(parts) {
  const N = parts.reduce((a, p) => a + (p.s?.n ?? 0), 0);
  const adp = new Float64Array(6 * N).fill(NaN);
  let npd = null, any = false, o = 0;
  for (const { s, M } of parts) {
    const n = s?.n ?? 0;
    let u = adpOf(s);
    if (u) {
      const m = M ? flat9(M) : null;
      if (m && m.length === 9 && m.every(Number.isFinite)) u = rotateAdp(u, m);
      adp.set(u.subarray(0, 6 * n), 6 * o);
      any = true;
      const f = npdOf(s);
      if (f) { npd ??= new Uint8Array(N); npd.set(f.subarray(0, n), o); }
    }
    o += n;
  }
  return any ? { adp, npd } : null;
}
