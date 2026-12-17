const DUP = 1e-6;

export function powerCells(pos, radii, atoms, { maxWalls = Infinity } = {}) {
  const list = [];
  for (const i of atoms) if (radii[i] > 0) list.push(i);
  const m = list.length;
  const atom = Int32Array.from(list), row = new Map();
  list.forEach((a, k) => row.set(a, k));
  const X = new Float64Array(3 * m), R = new Float64Array(m);
  let rmax = 0;
  for (let k = 0; k < m; k++) {
    const i = atom[k];
    X[3 * k] = +pos[3 * i]; X[3 * k + 1] = +pos[3 * i + 1]; X[3 * k + 2] = +pos[3 * i + 2];
    R[k] = +radii[i]; rmax = Math.max(rmax, R[k]);
  }
  const G = Math.max(2 * rmax, 1e-3), grid = new Map();
  const gi = (v) => Math.floor(v / G);
  const key = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  for (let k = 0; k < m; k++) {
    const h = key(gi(X[3 * k]), gi(X[3 * k + 1]), gi(X[3 * k + 2]));
    let c = grid.get(h);
    if (!c) grid.set(h, (c = []));
    c.push(k);
  }
  const near = (k) => {
    const x = gi(X[3 * k]), y = gi(X[3 * k + 1]), z = gi(X[3 * k + 2]), out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const c = grid.get(key(x + dx, y + dy, z + dz));
      if (c) for (const j of c) if (j !== k && !out.includes(j)) out.push(j);
    }
    return out;
  };
  const nb = new Array(m);
  for (let k = 0; k < m; k++) nb[k] = near(k);
  const dist = (k, j) => Math.hypot(X[3 * j] - X[3 * k], X[3 * j + 1] - X[3 * k + 1], X[3 * j + 2] - X[3 * k + 2]);
  const dup = new Uint8Array(m);
  for (let k = 0; k < m; k++) {
    for (const j of nb[k]) if (dist(k, j) < DUP && (R[k] < R[j] || (R[k] === R[j] && k > j))) dup[k] = 1;
  }
  const walls = new Array(m), empty = new Uint8Array(m), whole = new Uint8Array(m);
  let maxW = 0, sumW = 0, cand = 0;
  for (let k = 0; k < m; k++) {
    walls[k] = [];
    if (dup[k]) { empty[k] = 1; continue; }
    const ci0 = X[3 * k], ci1 = X[3 * k + 1], ci2 = X[3 * k + 2], ri = R[k], planes = [];
    let isEmpty = false;
    for (const j of nb[k]) {
      if (dup[j]) continue;
      const v0 = X[3 * j] - ci0, v1 = X[3 * j + 1] - ci1, v2 = X[3 * j + 2] - ci2;
      const d = Math.hypot(v0, v1, v2), rj = R[j];
      if (d >= ri + rj || d < DUP) continue;
      const a = (d * d + ri * ri - rj * rj) / (2 * d);
      if (a >= ri) continue;                   // the plane misses ball k (ball j inside ball k): no constraint
      if (a <= -ri) { isEmpty = true; break; } // ball k inside ball j
      planes.push({ j, u: [v0 / d, v1 / d, v2 / d], a });
    }
    cand += planes.length;
    if (!isEmpty) {
      for (let p = 0; p < planes.length; p++) {
        const { u, a } = planes[p], rho = Math.sqrt(Math.max(ri * ri - a * a, 0));
        const t = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        let e1 = [u[1] * t[2] - u[2] * t[1], u[2] * t[0] - u[0] * t[2], u[0] * t[1] - u[1] * t[0]];
        const l1 = Math.hypot(e1[0], e1[1], e1[2]);
        e1 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
        const e2 = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
        const hp = [];
        let none = false;
        for (let q = 0; q < planes.length; q++) {
          if (q === p) continue;
          const Q = planes[q];
          const al = Q.u[0] * e1[0] + Q.u[1] * e1[1] + Q.u[2] * e1[2], be = Q.u[0] * e2[0] + Q.u[1] * e2[1] + Q.u[2] * e2[2];
          const ga = Q.a - a * (Q.u[0] * u[0] + Q.u[1] * u[1] + Q.u[2] * u[2]);
          if (Math.hypot(al, be) < 1e-9) { if (ga < 0) { none = true; break; } continue; }
          hp.push(al, be, ga);
        }
        if (none) continue;
        const tol = 1e-7, nh = hp.length / 3;
        const ok = (s, w) => {
          if (s * s + w * w > rho * rho + tol) return false;
          for (let h = 0; h < nh; h++) if (hp[3 * h] * s + hp[3 * h + 1] * w > hp[3 * h + 2] + tol) return false;
          return true;
        };
        let found = ok(0, 0);
        for (let x = 0; x < nh && !found; x++) {
          const a1 = hp[3 * x], b1 = hp[3 * x + 1], g1 = hp[3 * x + 2], l2 = a1 * a1 + b1 * b1;
          const s0 = (a1 * g1) / l2, w0 = (b1 * g1) / l2, h2 = rho * rho - (g1 * g1) / l2;
          if (h2 >= 0) {
            const hh = Math.sqrt(h2 / l2);
            if (ok(s0 - b1 * hh, w0 + a1 * hh) || ok(s0 + b1 * hh, w0 - a1 * hh)) found = true;
          }
          for (let y = x + 1; y < nh && !found; y++) {
            const a2 = hp[3 * y], b2 = hp[3 * y + 1], g2 = hp[3 * y + 2], det = a1 * b2 - a2 * b1;
            if (Math.abs(det) < 1e-12) continue;
            if (ok((g1 * b2 - g2 * b1) / det, (a1 * g2 - a2 * g1) / det)) found = true;
          }
        }
        if (found) walls[k].push({ j: planes[p].j, u, a, rho });
      }
      if (!walls[k].length && planes.length) isEmpty = true;   // cut, yet no wall: empty
    }
    if (isEmpty) { empty[k] = 1; walls[k] = []; }
    if (walls[k].length > maxWalls) { whole[k] = 1; walls[k] = []; }
    sumW += walls[k].length; maxW = Math.max(maxW, walls[k].length);
  }
  let asym = 0;
  for (let k = 0; k < m; k++) for (const w of walls[k]) if (!whole[w.j] && !walls[w.j].some((g) => g.j === k)) asym++;
  const stats = {
    cells: m, overlapsPerCell: m ? +(cand / m).toFixed(2) : 0, wallsPerCell: m ? +(sumW / m).toFixed(2) : 0, maxWalls: maxW,
    empty: empty.reduce((s, x) => s + x, 0), whole: whole.reduce((s, x) => s + x, 0), duplicates: dup.reduce((s, x) => s + x, 0),
    asymmetric: asym,
  };
  return { m, atom, row, walls, empty, whole, maxWalls: maxW, stats };
}

export function packCells(cells, pos, radii) {
  const m = cells.m, width = 2 + 2 * Math.max(1, cells.maxWalls), height = Math.max(1, m);
  const data = new Float32Array(4 * width * height);
  for (let k = 0; k < m; k++) {
    const i = cells.atom[k], o = 4 * width * k, W = cells.walls[k];
    data[o] = pos[3 * i]; data[o + 1] = pos[3 * i + 1]; data[o + 2] = pos[3 * i + 2]; data[o + 3] = radii[i];
    data[o + 4] = i; data[o + 5] = W.length; data[o + 6] = cells.empty[k]; data[o + 7] = cells.whole[k];
    for (let w = 0; w < W.length; w++) {
      const q = o + 8 + 8 * w, f = W[w];
      data[q] = f.u[0]; data[q + 1] = f.u[1]; data[q + 2] = f.u[2]; data[q + 3] = f.a;
      data[q + 4] = f.j; data[q + 5] = f.rho; data[q + 6] = f.a;
    }
  }
  return { data, width, height };
}

export function cellKey(view, ortho, x, y, z, r) {
  const v = view;
  const X = v[0] * x + v[4] * y + v[8] * z + v[12], Y = v[1] * x + v[5] * y + v[9] * z + v[13], Z = v[2] * x + v[6] * y + v[10] * z + v[14];
  return ortho ? -Z : Math.sqrt(Math.max(X * X + Y * Y + Z * Z - r * r, 0));
}

export function cellOrder(cells, pos, radii, view, ortho, out = null) {
  const m = cells.m, key = new Float64Array(m), idx = new Array(m);
  for (let k = 0; k < m; k++) {
    const i = cells.atom[k];
    key[k] = cellKey(view, ortho, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], radii[i]);
    idx[k] = k;
  }
  idx.sort((a, b) => key[b] - key[a]);
  const o = out && out.length >= m ? out : new Float32Array(Math.max(1, m));
  for (let k = 0; k < m; k++) o[k] = idx[k];
  return o;
}

export class CellCache {
  constructor({ size = 6 } = {}) { this.size = size; this.kinds = new Map(); this.version = 0; }

  get(kind, pos, radii, atoms, opts = {}) {
    const list = this.kinds.get(kind) || [];
    this.kinds.set(kind, list);
    const n = atoms.length, mw = opts.maxWalls ?? Infinity;
    const same = (e) => {
      if (e.n !== n || e.maxWalls !== mw) return false;
      for (let k = 0; k < n; k++) {
        const i = atoms[k];
        if (e.atoms[k] !== i || e.r[k] !== Math.fround(radii[i])) return false;
        if (e.p[3 * k] !== Math.fround(pos[3 * i]) || e.p[3 * k + 1] !== Math.fround(pos[3 * i + 1]) || e.p[3 * k + 2] !== Math.fround(pos[3 * i + 2])) return false;
      }
      return true;
    };
    const at = list.findIndex(same);
    if (at >= 0) {
      const e = list[at];
      if (at > 0) { list.splice(at, 1); list.unshift(e); }
      return e.cells;
    }
    const p = new Float32Array(3 * n), r = new Float32Array(n), a = Int32Array.from(atoms);
    for (let k = 0; k < n; k++) {
      const i = atoms[k];
      p[3 * k] = pos[3 * i]; p[3 * k + 1] = pos[3 * i + 1]; p[3 * k + 2] = pos[3 * i + 2]; r[k] = radii[i];
    }
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const cells = powerCells(pos, radii, atoms, { maxWalls: mw });
    cells.ms = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    cells.version = ++this.version;
    list.unshift({ n, maxWalls: mw, atoms: a, p, r, cells });
    if (list.length > this.size) list.length = this.size;
    return cells;
  }

  clear() { this.kinds.clear(); }
}
