export const BOND_KIND = Object.freeze({ SOLID: 0, AROMATIC_DASH: 1, HBOND: 2, PARTIAL: 3 });
export const RADIUS_SEL = Object.freeze({ FULL: 0, MULTIPLE: 1, HBOND: 2, PARTIAL: 3, AROMATIC: 4, AROMATIC_DASH: 5 });
export const NO_ATOM = 0xffffffff;

export function bondDegrees(n, bonds, { hidden = null, bondHidden = null } = {}) {
  const d = new Uint16Array(n);
  for (let k = 0, b = 0; k + 1 < bonds.length; k += 2, b++) {
    const i = bonds[k], j = bonds[k + 1];
    if (i >= n || j >= n || i === j) continue;
    if (hidden && (hidden[i] || hidden[j])) continue;
    if (bondHidden && bondHidden(b)) continue;
    if (d[i] < 65535) d[i]++;
    if (d[j] < 65535) d[j]++;
  }
  return d;
}

export function buildAdjacency(n, bonds) {
  const m = bonds.length >> 1;
  const start = new Uint32Array(n + 1);
  for (let k = 0; k < m; k++) {
    const i = bonds[2 * k], j = bonds[2 * k + 1];
    if (i < n && j < n) { start[i + 1]++; start[j + 1]++; }
  }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const nbr = new Uint32Array(start[n]), bond = new Uint32Array(start[n]);
  for (let k = 0; k < m; k++) {
    const i = bonds[2 * k], j = bonds[2 * k + 1];
    if (i >= n || j >= n) continue;
    nbr[fill[i]] = j; bond[fill[i]++] = k;
    nbr[fill[j]] = i; bond[fill[j]++] = k;
  }
  return { start, nbr, bond };
}

function pathLength(adj, a, b, x, y, maxDepth) {
  if (a === b) return 0;
  let frontier = [a];
  const seen = new Set([a, x, y]);
  for (let d = 1; d <= maxDepth; d++) {
    const next = [];
    for (const u of frontier) {
      for (let p = adj.start[u]; p < adj.start[u + 1]; p++) {
        const v = adj.nbr[p];
        if (v === b) return d;
        if (!seen.has(v)) { seen.add(v); next.push(v); }
      }
    }
    if (!next.length) break;
    frontier = next;
  }
  return Infinity;
}

export function ringSideNeighbor(adj, orders, i, j) {
  let best = NO_ATOM, bestLen = Infinity, fallback = NO_ATOM, fallbackArom = NO_ATOM;
  const jn = [];
  for (let q = adj.start[j]; q < adj.start[j + 1]; q++) if (adj.nbr[q] !== i) jn.push(adj.nbr[q]);
  for (let p = adj.start[i]; p < adj.start[i + 1]; p++) {
    const k = adj.nbr[p];
    if (k === j) continue;
    const arom = orders && orders[adj.bond[p]] === 4;
    if (fallback === NO_ATOM) fallback = k;
    if (arom && fallbackArom === NO_ATOM) fallbackArom = k;
    for (const l of jn) {
      const len = pathLength(adj, k, l, i, j, 4) + (arom ? 0 : 0.5);
      if (len < bestLen) { bestLen = len; best = k; }
    }
  }
  if (best !== NO_ATOM) return best;
  return fallbackArom !== NO_ATOM ? fallbackArom : fallback;
}

function planeNeighbor(adj, Z, i, j) {
  let any = NO_ATOM;
  for (const [a, b] of [[i, j], [j, i]]) {
    for (let p = adj.start[a]; p < adj.start[a + 1]; p++) {
      const k = adj.nbr[p];
      if (k === b) continue;
      if (!Z || Z[k] !== 1) return k;
      if (any === NO_ATOM) any = k;
    }
  }
  return any;
}

const orderOf = (orders, b) => {
  const c = orders ? orders[b] : 1;
  return c >= 1 && c <= 6 ? c : 1;
};

export function buildBondInstances({ n, bonds, orders = null, Z = null, showOrders = true, aromatic = "axis" }) {
  const m = bonds.length >> 1;
  let count = 0;
  const lines = (code) => {
    if (!showOrders) return 1;
    if (code === 2) return 2;
    if (code === 3) return 3;
    if (code === 4) return aromatic === "circle" ? 1 : 2;
    return 1;
  };
  for (let b = 0; b < m; b++) {
    const i = bonds[2 * b], j = bonds[2 * b + 1];
    if (i >= n || j >= n || i === j) continue;
    count += lines(orderOf(orders, b));
  }
  const ends = new Uint32Array(4 * count);
  const params = new Float32Array(4 * count);
  const needAdj = showOrders && orders && orders.some((o) => o === 2 || o === 3 || o === 4);
  const adj = needAdj ? buildAdjacency(n, bonds) : null;
  let w = 0;
  const put = (i, j, k, b, off, rsel, kind, code) => {
    ends[4 * w] = i; ends[4 * w + 1] = j; ends[4 * w + 2] = k; ends[4 * w + 3] = b;
    params[4 * w] = off; params[4 * w + 1] = rsel; params[4 * w + 2] = kind; params[4 * w + 3] = code;
    w++;
  };
  for (let b = 0; b < m; b++) {
    const i = bonds[2 * b], j = bonds[2 * b + 1];
    if (i >= n || j >= n || i === j) continue;
    const code = orderOf(orders, b);
    if (code === 5) { put(i, j, NO_ATOM, b, 0, RADIUS_SEL.HBOND, BOND_KIND.HBOND, code); continue; }
    if (code === 6) { put(i, j, NO_ATOM, b, 0, RADIUS_SEL.PARTIAL, BOND_KIND.PARTIAL, code); continue; }
    if (!showOrders || code <= 1 || code > 4 || (code === 4 && aromatic === "circle")) {
      put(i, j, NO_ATOM, b, 0, RADIUS_SEL.FULL, BOND_KIND.SOLID, code);
      continue;
    }
    if (code === 2) {
      const k = planeNeighbor(adj, Z, i, j);
      put(i, j, k, b, -1, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
      put(i, j, k, b, 1, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
    } else if (code === 3) {
      const k = planeNeighbor(adj, Z, i, j);
      put(i, j, k, b, -2, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
      put(i, j, k, b, 0, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
      put(i, j, k, b, 2, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
    } else {
      let k = ringSideNeighbor(adj, orders, i, j);
      let a = i, c = j;
      if (k === NO_ATOM) {
        k = ringSideNeighbor(adj, orders, j, i);
        a = j; c = i;
      }
      if (aromatic === "pair") {
        put(a, c, k, b, -1, RADIUS_SEL.MULTIPLE, BOND_KIND.SOLID, code);
        put(a, c, k, b, 1, RADIUS_SEL.MULTIPLE, BOND_KIND.AROMATIC_DASH, code);
      } else {
        put(a, c, k, b, 0, RADIUS_SEL.AROMATIC, BOND_KIND.SOLID, code);
        put(a, c, k, b, 2, RADIUS_SEL.AROMATIC_DASH, BOND_KIND.AROMATIC_DASH, code);
      }
    }
  }
  return { ends, params, count: w };
}

export const REP_RANK = Object.freeze({ points: 0, wireframe: 0, tube: 1, sticks: 1, ballstick: 2, spacefill: 3 });
export const BOND_CODE = Object.freeze({ DEFAULT: 0, LINE: -1, HIDDEN: -2 });

export function bondStyleOf(style, isMain = false) {
  const rep = style?.representation ?? "ballstick";
  const rank = REP_RANK[rep] ?? 2;
  let code;
  if (rep === "spacefill") code = BOND_CODE.HIDDEN;
  else if (isMain) code = BOND_CODE.DEFAULT;
  else if (rep === "wireframe" || rep === "points") code = BOND_CODE.LINE;
  else code = Math.max(1e-3, +style?.bond?.radius || 0.1);
  const colorMode = isMain ? "global" : (style?.bond?.color === "uniform" ? "uniform" : style?.bond?.color === "order" ? "order" : "split");
  return { code, rank, colorMode, color: style?.bond?.uniformColor ?? null };
}

export function bondInstanceStyles({ inst, atomStyle = null, styles = null, radiusOverride = null, colorOverride = null, orderColor = null, looks = null }) {
  const k = inst.count;
  const mixed = !!(atomStyle && styles && styles.length > 1);
  const mainHidden = styles && styles[0] && styles[0].code === BOND_CODE.HIDDEN;
  if (!k || (!mixed && !radiusOverride && !colorOverride && !mainHidden)) return null;
  const style = new Float32Array(4 * k);
  const color = new Uint8Array(4 * k);
  for (let w = 0; w < k; w++) {
    const i = inst.ends[4 * w], j = inst.ends[4 * w + 1], b = inst.ends[4 * w + 3];
    let code = 0;
    if (styles) {
      let si = mixed ? atomStyle[i] : 0, sj = mixed ? atomStyle[j] : 0;
      if (si >= styles.length) si = 0;
      if (sj >= styles.length) sj = 0;
      const a = styles[si], c = styles[sj];
      const sk = a.rank < c.rank || (a.rank === c.rank && si <= sj) ? si : sj;
      const st = styles[sk];
      code = st.code;
      if (looks && sk < looks.length) style[4 * w + 2] = looks[sk];
      if (st.colorMode === "split") style[4 * w + 1] = 1;
      else if (st.colorMode === "uniform" && st.color) {
        color[4 * w] = st.color[0]; color[4 * w + 1] = st.color[1]; color[4 * w + 2] = st.color[2]; color[4 * w + 3] = 255;
      } else if (st.colorMode === "order" && orderColor) {
        const oc = orderColor(inst.params[4 * w + 3]);
        color[4 * w] = oc[0]; color[4 * w + 1] = oc[1]; color[4 * w + 2] = oc[2]; color[4 * w + 3] = 255;
      }
    }
    if (radiusOverride && b < radiusOverride.length) {
      const r = radiusOverride[b];
      if (r > 0 || r === BOND_CODE.LINE || r === BOND_CODE.HIDDEN) code = r;
    }
    style[4 * w] = code;
    if (colorOverride && 4 * b + 3 < colorOverride.length && colorOverride[4 * b + 3] > 0) {
      color[4 * w] = colorOverride[4 * b]; color[4 * w + 1] = colorOverride[4 * b + 1];
      color[4 * w + 2] = colorOverride[4 * b + 2]; color[4 * w + 3] = 255;
    }
  }
  return { style, color };
}

export function meshEdges(indices, nVertices) {
  const nv = Math.max(1, Math.floor(nVertices));
  const nt = Math.floor((indices ? indices.length : nv) / 3);
  const idx = (k) => (indices ? indices[k] : k);
  const keys = new Float64Array(3 * nt);
  let w = 0;
  for (let t = 0; t < nt; t++) {
    const a = idx(3 * t), b = idx(3 * t + 1), c = idx(3 * t + 2);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      if (p === q || p >= nv || q >= nv) continue;
      keys[w++] = p < q ? p * nv + q : q * nv + p;
    }
  }
  const s = keys.subarray(0, w).sort();
  let u = 0;
  for (let k = 0; k < w; k++) if (k === 0 || s[k] !== s[k - 1]) s[u++] = s[k];
  const out = new Uint32Array(2 * u);
  for (let k = 0; k < u; k++) {
    const a = Math.floor(s[k] / nv);
    out[2 * k] = a;
    out[2 * k + 1] = s[k] - a * nv;
  }
  return out;
}

const flat = (a) => (a && a.data && a.shape ? a.data : a);

export function normalizeVolume(v) {
  const d = v.data && v.data.data && v.data.shape ? v.data : null;
  const shape = (v.shape ?? d?.shape ?? []).map((x) => Math.max(1, Math.round(+x)));
  if (shape.length !== 3) throw new Error("volume: shape [ni, nj, nk] required");
  const raw = flat(v.data);
  const n = shape[0] * shape[1] * shape[2];
  if (!raw || raw.length < n) throw new Error(`volume: ${raw ? raw.length : 0} values for a ${shape.join("×")} grid`);
  const data = raw instanceof Float32Array && raw.length === n ? raw : Float32Array.from(raw.length === n ? raw : raw.subarray ? raw.subarray(0, n) : raw.slice(0, n));
  const origin = Array.from(flat(v.origin) ?? [0, 0, 0]).map(Number);
  const ax = Array.from(flat(v.axes) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]).flat().map(Number);
  if (origin.length !== 3 || ax.length !== 9) throw new Error("volume: origin [3] and axes [3][3] required");
  return { data, shape, origin, axes: [ax.slice(0, 3), ax.slice(3, 6), ax.slice(6, 9)] };
}

export function volumeTexTransform({ shape, origin, axes }) {
  const [a, b, c] = axes;                     // columns of M: index → offset from the origin
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
  if (!det) throw new Error("volume: singular axes");
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const r = [cross(b, c), cross(c, a), cross(a, b)].map((x) => x.map((y) => y / det));
  const [ni, nj, nk] = shape;
  const rowFor = [[r[2], nk], [r[1], nj], [r[0], ni]]; // texture x, y, z
  const m = new Float32Array(16);
  rowFor.forEach(([row, n], t) => {
    m[t] = row[0] / n; m[4 + t] = row[1] / n; m[8 + t] = row[2] / n;
    m[12 + t] = (0.5 - (row[0] * origin[0] + row[1] * origin[1] + row[2] * origin[2])) / n;
  });
  m[15] = 1;
  return m;
}

export function medianOf(arr, sample = 4096) {
  const n = arr.length;
  if (!n) return 0;
  const step = Math.max(1, Math.floor(n / sample));
  const s = [];
  for (let i = 0; i < n; i += step) s.push(arr[i]);
  s.sort((a, b) => a - b);
  return s[s.length >> 1];
}
