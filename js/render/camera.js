import {
  clamp, degToRad, mat4Frustum, mat4Invert, mat4Multiply, mat4Ortho, quatFromAxisAngle, quatFromBasis,
  quatIdentity, quatMultiply, quatNormalize, quatToMat3, transformPoint4, vec3,
} from "./math.js";

const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

const VIEW_BASES = {
  z: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  x: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  y: [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  "-z": [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  "-x": [[0, -1, 0], [0, 0, 1], [-1, 0, 0]],
  "-y": [[0, 0, -1], [1, 0, 0], [0, -1, 0]],
};
export const AXIS_VIEWS = Object.fromEntries(Object.entries(VIEW_BASES).map(([k, [r, u, t]]) => [k, quatFromBasis(r, u, t)]));

const finite3 = (p) => Array.isArray(p) || ArrayBuffer.isView(p) ? p.length >= 3 && [0, 1, 2].every((k) => Number.isFinite(+p[k])) : false;

export class Camera {
  constructor() {
    this.rotation = quatIdentity();
    this.center = [0, 0, 0];
    this.pan = [0, 0];
    this.halfHeight = 10;
    this.projection = "orthographic";
    this.fov = 30;
    this.width = 1;
    this.height = 1;
    this.sceneCenter = [0, 0, 0];
    this.sceneRadius = 10;
    this.minHalfHeight = 0.05;
    this.maxHalfHeight = 1e5;
    this.onChange = null;
    this.fitHandler = null;        // (opts) => frame the visible content (set by the Viewer)
    this.bestViewHandler = null;   // () => {points, mask?, masses?}
    this.defaultRotation = quatIdentity(); // startup orientation (DISP-011 preference); reset() returns to it
    this._suspend = 0;
  }

  _changed() { if (!this._suspend) this.onChange?.(this); }

  batch(fn) {
    this._suspend++;
    try { fn(); } finally { this._suspend--; }
    this._changed();
  }

  setViewport(w, h) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
  }

  setScene(center, radius) {
    if (finite3(center)) this.sceneCenter = [+center[0], +center[1], +center[2]];
    if (Number.isFinite(radius)) this.sceneRadius = Math.max(radius, 1e-3);
  }

  get aspect() { return this.width / this.height; }
  get isPerspective() { return this.projection === "perspective"; }
  get distance() { return this.halfHeight / Math.tan(degToRad(this.fov) / 2); }

  rotationMatrix() { return quatToMat3(this.rotation); }
  getRotation() { return this.rotation.slice(); }

  viewMatrix() {
    const m = quatToMat3(this.rotation);
    const c = this.center;
    const t = [
      -(m[0] * c[0] + m[3] * c[1] + m[6] * c[2]) + this.pan[0],
      -(m[1] * c[0] + m[4] * c[1] + m[7] * c[2]) + this.pan[1],
      -(m[2] * c[0] + m[5] * c[1] + m[8] * c[2]) - this.distance,
    ];
    const o = new Float32Array(16);
    o[0] = m[0]; o[1] = m[1]; o[2] = m[2];
    o[4] = m[3]; o[5] = m[4]; o[6] = m[5];
    o[8] = m[6]; o[9] = m[7]; o[10] = m[8];
    o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
    return o;
  }

  nearFar() {
    const v = transformPoint4(this.viewMatrix(), this.sceneCenter);
    const zc = -v[2]; // distance in front of the eye
    const R = this.sceneRadius * 1.05 + 0.5;
    if (this.isPerspective) {
      const far = Math.max(zc + R, 1);
      const near = Math.max(zc - R, far * 1e-4, 0.01);
      return [near, far];
    }
    return [zc - R, zc + R]; // orthographic: a negative near plane is fine
  }

  projMatrix(tile = null) {
    const [n, f] = this.nearFar();
    const hh = this.halfHeight, hw = hh * this.aspect;
    let l = -hw, r = hw, b = -hh, t = hh;
    if (tile) {
      const L = l + (r - l) * tile.x0, R = l + (r - l) * tile.x1;
      const T = t - (t - b) * tile.y0, B = t - (t - b) * tile.y1;
      l = L; r = R; t = T; b = B;
    }
    if (this.isPerspective) {
      const k = n / this.distance; // centre-plane extents → near-plane extents
      return mat4Frustum(l * k, r * k, b * k, t * k, n, f);
    }
    return mat4Ortho(l, r, b, t, n, f);
  }

  viewProj(tile = null) { return mat4Multiply(this.projMatrix(tile), this.viewMatrix()); }

  pixelSize(viewZ = null) {
    const base = (2 * this.halfHeight) / this.height;
    if (!this.isPerspective) return base;
    const d = viewZ == null ? this.distance : Math.max(-viewZ, 1e-6);
    return (base * d) / this.distance;
  }

  setRotation(q) {
    if (!q || q.length !== 4 || !q.every(Number.isFinite)) return;
    this.rotation = quatNormalize(q);
    this._changed();
  }

  _preRotate(axisView, rad) {
    if (!rad) return;
    this.rotation = quatNormalize(quatMultiply(quatFromAxisAngle(axisView, rad), this.rotation));
  }

  rotateScreen(dx, dy, speed = 0.01) {
    const len = Math.hypot(dx, dy);
    if (!len) return;
    this._preRotate([dy / len, dx / len, 0], len * speed);
    this._changed();
  }

  rotateBy(axis, degrees, frame = "screen") {
    const a = typeof axis === "string" ? AXES[axis.toLowerCase()] : axis;
    if (!a || !Number.isFinite(degrees)) return;
    const rad = degToRad(degrees);
    if (frame === "world") {
      this.rotation = quatNormalize(quatMultiply(this.rotation, quatFromAxisAngle(a, rad)));
    } else {
      this._preRotate(a, rad);
    }
    this._changed();
  }

  roll(degrees) { this.rotateBy([0, 0, 1], degrees, "screen"); }

  viewAlong(axis) {
    let q;
    if (typeof axis === "string") {
      q = AXIS_VIEWS[axis.toLowerCase().replace("+", "")];
      if (!q) throw new Error(`viewAlong: unknown axis ${axis}`);
    } else {
      const t = vec3.normalize(axis);
      if (!vec3.length(t)) return;
      const m = quatToMat3(this.rotation);
      let up = [m[1], m[4], m[7]]; // world direction currently pointing up (row 1 of R)
      if (Math.abs(vec3.dot(up, t)) > 0.95) up = [m[0], m[3], m[6]];
      const r = vec3.normalize(vec3.cross(up, t));
      q = quatFromBasis(r, vec3.cross(t, r), t);
    }
    this.rotation = q.slice();
    this._changed();
  }

  panBy(dx, dy) {
    const s = (2 * this.halfHeight) / this.height;
    this.pan[0] += dx * s;
    this.pan[1] -= dy * s;
    this._changed();
  }

  _screenToPlane(x, y) {
    const s = (2 * this.halfHeight) / this.height;
    return [(x - this.width / 2) * s, (this.height / 2 - y) * s];
  }

  zoom(factor, x = null, y = null) {
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    const hh = clamp(this.halfHeight * factor, this.minHalfHeight, this.maxHalfHeight);
    const f = hh / this.halfHeight;
    if (x != null && y != null) {
      const s = this._screenToPlane(x, y);
      this.pan[0] = s[0] * f - (s[0] - this.pan[0]);
      this.pan[1] = s[1] * f - (s[1] - this.pan[1]);
    }
    this.halfHeight = hh;
    this._changed();
  }

  setRotationCenter(point, { keepView = true } = {}) {
    if (!finite3(point)) return;
    const p = [+point[0], +point[1], +point[2]];
    if (keepView) {
      const m = quatToMat3(this.rotation);
      const d = [p[0] - this.center[0], p[1] - this.center[1], p[2] - this.center[2]];
      this.pan[0] += m[0] * d[0] + m[3] * d[1] + m[6] * d[2];
      this.pan[1] += m[1] * d[0] + m[4] * d[1] + m[7] * d[2];
    } else {
      this.pan = [0, 0];
    }
    this.center = p;
    this._changed();
  }

  setProjection(p) {
    const v = p === "perspective" ? "perspective" : "orthographic";
    if (v === this.projection) return;
    this.projection = v;
    this._changed();
  }

  setFov(deg) {
    if (!Number.isFinite(deg)) return;
    this.fov = clamp(deg, 5, 90);
    this._changed();
  }

  fit(bounds = null, opts = {}) {
    if (bounds && (bounds.min || bounds.center)) return this.fitBounds(bounds, opts);
    if (bounds && bounds.points) return this.fitPoints(bounds.points, { ...opts, radii: bounds.radii, mask: bounds.mask });
    return this.fitHandler ? this.fitHandler(opts) : undefined;
  }

  reset() {
    this.batch(() => {
      this.rotation = (this.defaultRotation || quatIdentity()).slice();
      this.pan = [0, 0];
      if (this.fitHandler) this.fitHandler({});
    });
  }

  bestView() {
    const src = this.bestViewHandler?.();
    if (!src || !src.points) return;
    this.batch(() => {
      this.rotation = bestViewRefined(src.points, { mask: src.mask, masses: src.masses, radii: src.radii });
      if (this.fitHandler) this.fitHandler({});
    });
  }

  fitBounds(b, { margin = 0.8 } = {}) {
    if (!b) return;
    let center, radius;
    if (b.min && b.max) {
      center = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
      radius = 0.5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    } else {
      center = b.center;
      radius = b.radius;
    }
    if (!finite3(center) || !Number.isFinite(radius)) return;
    radius = Math.max(radius, 0.5);
    this.center = [+center[0], +center[1], +center[2]];
    this.pan = [0, 0];
    const fill = clamp(margin, 0.05, 1);
    this.halfHeight = clamp(radius / fill / Math.min(1, this.aspect), this.minHalfHeight, this.maxHalfHeight);
    this._changed();
  }

  fitPoints(pos, { radii = null, mask = null, margin = 0.8 } = {}) {
    const n = Math.floor(pos.length / 3);
    const m = quatToMat3(this.rotation);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (mask && mask[i]) continue;
      const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
      if (!Number.isFinite(px + py + pz)) continue;
      const r = radii ? radii[i] : 0;
      const vx = m[0] * px + m[3] * py + m[6] * pz, vy = m[1] * px + m[4] * py + m[7] * pz;
      if (vx - r < x0) x0 = vx - r; if (vx + r > x1) x1 = vx + r;
      if (vy - r < y0) y0 = vy - r; if (vy + r > y1) y1 = vy + r;
      if (px < lo[0]) lo[0] = px; if (px > hi[0]) hi[0] = px;
      if (py < lo[1]) lo[1] = py; if (py > hi[1]) hi[1] = py;
      if (pz < lo[2]) lo[2] = pz; if (pz > hi[2]) hi[2] = pz;
      count++;
    }
    if (!count) return false;
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const cvx = m[0] * c[0] + m[3] * c[1] + m[6] * c[2], cvy = m[1] * c[0] + m[4] * c[1] + m[7] * c[2];
    const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
    const fill = clamp(margin, 0.05, 1);
    this.center = c;
    this.pan = [cvx - (x0 + x1) / 2, cvy - (y0 + y1) / 2];
    this.halfHeight = clamp(Math.max(h / 2, w / 2 / this.aspect) / fill, this.minHalfHeight, this.maxHalfHeight);
    if (this.isPerspective) {
      const rad = 0.5 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
      this.halfHeight = Math.max(this.halfHeight, (rad * Math.tan(degToRad(this.fov) / 2)) * 1.05);
    }
    this._changed();
    return true;
  }

  project(points, out = null, tile = null) {
    const n = Math.floor(points.length / 3);
    const res = out || new Float32Array(3 * n);
    const M = this.viewProj(tile);
    const W = this.width, H = this.height;
    for (let i = 0; i < n; i++) {
      const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
      const cw = M[3] * x + M[7] * y + M[11] * z + M[15];
      const iw = cw !== 0 ? 1 / cw : 0;
      const nx = (M[0] * x + M[4] * y + M[8] * z + M[12]) * iw;
      const ny = (M[1] * x + M[5] * y + M[9] * z + M[13]) * iw;
      const nz = (M[2] * x + M[6] * y + M[10] * z + M[14]) * iw;
      res[3 * i] = (nx * 0.5 + 0.5) * W;
      res[3 * i + 1] = (0.5 - ny * 0.5) * H;
      res[3 * i + 2] = cw > 0 ? nz * 0.5 + 0.5 : -1; // -1 marks points behind the eye (perspective)
    }
    return res;
  }

  projectPoint(p) {
    const r = this.project(p);
    return [r[0], r[1], r[2]];
  }

  unproject(x, y, depth) {
    const inv = mat4Invert(this.viewProj());
    if (!inv) return [0, 0, 0];
    const nx = (x / this.width) * 2 - 1, ny = 1 - (y / this.height) * 2, nz = depth * 2 - 1;
    const v = transformPoint4(inv, [nx, ny, nz]);
    return [v[0] / v[3], v[1] / v[3], v[2] / v[3]];
  }

  ray(x, y) {
    const a = this.unproject(x, y, 0), b = this.unproject(x, y, 1);
    return { origin: a, dir: vec3.normalize(vec3.sub(b, a)) };
  }

  getState() {
    return {
      rotation: this.rotation.map((v) => +v.toFixed(9)),
      center: this.center.map((v) => +v),
      pan: this.pan.map((v) => +v),
      halfHeight: this.halfHeight,
      projection: this.projection,
      fov: this.fov,
    };
  }

  setState(s) {
    if (!s || typeof s !== "object") return;
    if (Array.isArray(s.rotation) && s.rotation.length === 4 && s.rotation.every(Number.isFinite)) {
      this.rotation = quatNormalize(s.rotation);
    }
    if (finite3(s.center)) this.center = [+s.center[0], +s.center[1], +s.center[2]];
    if (Array.isArray(s.pan) && s.pan.length === 2 && s.pan.every(Number.isFinite)) this.pan = [+s.pan[0], +s.pan[1]];
    if (Number.isFinite(s.halfHeight) && s.halfHeight > 0) {
      this.halfHeight = clamp(s.halfHeight, this.minHalfHeight, this.maxHalfHeight);
    }
    if (s.projection === "perspective" || s.projection === "orthographic") this.projection = s.projection;
    if (Number.isFinite(s.fov)) this.fov = clamp(s.fov, 5, 90);
    this._changed();
  }
}

export function symEig3(a) {
  const A = [[a[0][0], a[0][1], a[0][2]], [a[1][0], a[1][1], a[1][2]], [a[2][0], a[2][1], a[2][2]]];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(A[p][q]) < 1e-18) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq;
        A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk;
        A[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c * vkp - s * vkq;
        V[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => A[j][j] - A[i][i]);
  return { values: idx.map((i) => A[i][i]), vectors: idx.map((i) => [V[0][i], V[1][i], V[2][i]]) };
}

export function projectedOverlap(pos, m, { mask = null, radii = null, defaultRadius = 0.5 } = {}) {
  const n = Math.floor(pos.length / 3);
  const xs = [], ys = [], rs = [];
  let rmax = 0;
  for (let i = 0; i < n; i++) {
    if (mask && mask[i]) continue;
    const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
    if (!Number.isFinite(px + py + pz)) continue;
    xs.push(m[0] * px + m[3] * py + m[6] * pz);
    ys.push(m[1] * px + m[4] * py + m[7] * pz);
    const r = Math.max(radii ? radii[i] : defaultRadius, 0.05);
    rs.push(r);
    if (r > rmax) rmax = r;
  }
  const k = xs.length;
  if (k < 2) return 0;
  const cell = 2 * rmax;
  const grid = new Map();
  const key = (cx, cy) => (cx + 16777216) * 33554432 + (cy + 16777216); // exact for |cx|, |cy| < 2^24
  for (let a = 0; a < k; a++) {
    const cx = Math.floor(xs[a] / cell), cy = Math.floor(ys[a] / cell);
    const kk = key(cx, cy);
    let list = grid.get(kk);
    if (!list) grid.set(kk, (list = []));
    list.push(a);
  }
  let s = 0;
  for (let a = 0; a < k; a++) {
    const cx = Math.floor(xs[a] / cell), cy = Math.floor(ys[a] / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = grid.get(key(cx + dx, cy + dy));
      if (!list) continue;
      for (const b of list) {
        if (b <= a) continue;
        const R = rs[a] + rs[b];
        const ddx = xs[a] - xs[b], ddy = ys[a] - ys[b];
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 >= R * R) continue;
        const f = 1 - Math.sqrt(d2) / R;
        s += f * f;
      }
    }
  }
  return s;
}

export function bestViewRefined(pos, { mask = null, masses = null, radii = null, refineLimit = 5000 } = {}) {
  const q0 = bestViewRotation(pos, { mask, masses });
  const n = Math.floor(pos.length / 3);
  if (n < 3 || n > refineLimit) return q0;
  const tilts = [0, 15, -15, 30, -30];
  let best = q0, bestScore = Infinity;
  for (const ax of tilts) {
    for (const ay of tilts) {
      const q = quatNormalize(quatMultiply(
        quatMultiply(quatFromAxisAngle([0, 1, 0], degToRad(ay)), quatFromAxisAngle([1, 0, 0], degToRad(ax))), q0));
      const tilt = Math.hypot(ax, ay);
      const score = projectedOverlap(pos, quatToMat3(q), { mask, radii }) * (1 + (0.25 * tilt) / 30);
      if (score < bestScore - 1e-9) { bestScore = score; best = q; }
    }
  }
  return best;
}

export function bestViewRotation(pos, { mask = null, masses = null } = {}) {
  const n = Math.floor(pos.length / 3);
  let bad = false;
  for (let k = 0; k < 3 * n && !bad; k++) bad = !Number.isFinite(pos[k]);
  if (bad) {
    const m0 = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      m0[i] = (mask && mask[i]) || !Number.isFinite(pos[3 * i] + pos[3 * i + 1] + pos[3 * i + 2]) ? 1 : 0;
    }
    mask = m0;
  }
  let w = 0;
  const c = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    if (mask && mask[i]) continue;
    const m = masses ? masses[i] : 1;
    c[0] += m * pos[3 * i]; c[1] += m * pos[3 * i + 1]; c[2] += m * pos[3 * i + 2];
    w += m;
  }
  if (!w) return quatIdentity();
  c[0] /= w; c[1] /= w; c[2] /= w;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    if (mask && mask[i]) continue;
    const m = masses ? masses[i] : 1;
    const d = [pos[3 * i] - c[0], pos[3 * i + 1] - c[1], pos[3 * i + 2] - c[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += m * d[a] * d[b];
  }
  const { vectors } = symEig3(C);
  const axes = vectors.map((v) => vec3.normalize(v));
  for (let k = 0; k < 2; k++) {
    let s3 = 0, s1 = 0;
    for (let i = 0; i < n; i++) {
      if (mask && mask[i]) continue;
      const p = vec3.dot([pos[3 * i] - c[0], pos[3 * i + 1] - c[1], pos[3 * i + 2] - c[2]], axes[k]);
      s3 += p * p * p;
      s1 += p;
    }
    const sgn = Math.abs(s3) > 1e-9 ? Math.sign(s3) : (s1 !== 0 ? Math.sign(s1) : (axes[k][0] + axes[k][1] + axes[k][2] >= 0 ? 1 : -1));
    if (sgn < 0) axes[k] = vec3.scale(axes[k], -1);
  }
  return quatFromBasis(axes[0], axes[1], vec3.cross(axes[0], axes[1]));
}
