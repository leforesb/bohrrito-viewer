export const PICK_KINDS = Object.freeze({ 1: "atom", 2: "bond", 3: "mesh", 4: "vector", 5: "line" });
export const VECTOR_SHIFT = 21;
export const VECTOR_SLOTS = 127;

export function packPickValue(kind, index) {
  const v = index + 1;
  return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (kind & 7) | (((v >>> 24) & 31) << 3)];
}

export function decodePickPixel(r, g, b, a) {
  const kind = a & 7;
  const v = r + g * 256 + b * 65536 + (a >> 3) * 16777216;
  if (!v || !kind) return { kind: null, index: -1 };
  return { kind: PICK_KINDS[kind] ?? null, index: v - 1 };
}

export function pickFromBlock(rgba, w, h, cx, cy) {
  let best = null, bestD = Infinity;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x);
      const res = decodePickPixel(rgba[k], rgba[k + 1], rgba[k + 2], rgba[k + 3]);
      if (!res.kind) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2 + (res.kind === "atom" ? -0.25 : 0);
      if (d < bestD) { bestD = d; best = { ...res, dx: x - cx, dy: y - cy }; }
    }
  }
  return best ?? { kind: null, index: -1, dx: 0, dy: 0 };
}

export function cpuPickAtom(screen, radiiPx, x, y, { hidden = null, slack = 0 } = {}) {
  const n = Math.floor(screen.length / 3);
  let best = -1, bestDepth = Infinity;
  for (let i = 0; i < n; i++) {
    if (hidden && hidden[i]) continue;
    const z = screen[3 * i + 2];
    if (z < 0) continue;
    const r = (typeof radiiPx === "number" ? radiiPx : radiiPx[i]) + slack;
    const dx = screen[3 * i] - x, dy = screen[3 * i + 1] - y;
    if (dx * dx + dy * dy <= r * r && z < bestDepth) { bestDepth = z; best = i; }
  }
  return best;
}

export function cpuPickBond(screen, bonds, x, y, { hidden = null, tolerancePx = 3 } = {}) {
  const m = bonds.length >> 1;
  let best = -1, bestDepth = Infinity;
  for (let b = 0; b < m; b++) {
    const i = bonds[2 * b], j = bonds[2 * b + 1];
    if (hidden && (hidden[i] || hidden[j])) continue;
    const ax = screen[3 * i], ay = screen[3 * i + 1], bx = screen[3 * j], by = screen[3 * j + 1];
    const vx = bx - ax, vy = by - ay;
    const l2 = vx * vx + vy * vy;
    let t = l2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d2 = (ax + t * vx - x) ** 2 + (ay + t * vy - y) ** 2;
    if (d2 > tolerancePx * tolerancePx) continue;
    const z = screen[3 * i + 2] + t * (screen[3 * j + 2] - screen[3 * i + 2]);
    if (z < bestDepth) { bestDepth = z; best = b; }
  }
  return best;
}

export function atomsInRect(screen, rect, { hidden = null } = {}) {
  const x0 = Math.min(rect.x0, rect.x1), x1 = Math.max(rect.x0, rect.x1);
  const y0 = Math.min(rect.y0, rect.y1), y1 = Math.max(rect.y0, rect.y1);
  const n = Math.floor(screen.length / 3);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (hidden && hidden[i]) continue;
    if (screen[3 * i + 2] < 0) continue;
    const x = screen[3 * i], y = screen[3 * i + 1];
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push(i);
  }
  return Uint32Array.from(out);
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function atomsInPolygon(screen, poly, { hidden = null } = {}) {
  if (!poly || poly.length < 3) return new Uint32Array(0);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const n = Math.floor(screen.length / 3);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (hidden && hidden[i]) continue;
    if (screen[3 * i + 2] < 0) continue;
    const x = screen[3 * i], y = screen[3 * i + 1];
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    if (pointInPolygon(x, y, poly)) out.push(i);
  }
  return Uint32Array.from(out);
}
