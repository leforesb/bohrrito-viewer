const DEG = 180 / Math.PI;
const at = (pos, i) => [+pos[3 * i], +pos[3 * i + 1], +pos[3 * i + 2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

export function distance(pos, i, j) { return norm(sub(at(pos, i), at(pos, j))); }

export function angle(pos, i, j, k) {
  const b = at(pos, j);
  const u = sub(at(pos, i), b), v = sub(at(pos, k), b);
  const c = dot(u, v) / Math.max(norm(u) * norm(v), 1e-300);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

export function torsion(pos, i, j, k, l) {
  const a = at(pos, i), b = at(pos, j), c = at(pos, k), d = at(pos, l);
  const b1 = sub(b, a), b2 = sub(c, b), b3 = sub(d, c);
  const n1 = cross(b1, b2), n2 = cross(b2, b3);
  let t = Math.atan2(norm(b2) * dot(b1, n2), dot(n1, n2)) * DEG;
  if (t <= -180) t += 360;
  return t;
}

export function formatValue(kind, value) {
  if (!Number.isFinite(value)) return "–";
  if (kind === "distance") return `${value.toFixed(3)} Å`;
  let s = value.toFixed(1);
  if (s === "-0.0") s = "0.0";
  return `${s.replace("-", "−")}°`;
}

export function measureLabel(picks, pos, names) {
  const p = Array.from(picks || []);
  const n = p.length;
  if (n < 2 || n > 4 || !pos) return null;
  const count = Math.floor(pos.length / 3);
  if (p.some((i) => !(Number.isInteger(i) && i >= 0 && i < count))) return null;
  const kind = n === 2 ? "distance" : n === 3 ? "angle" : "torsion";
  const value = n === 2 ? distance(pos, ...p) : n === 3 ? angle(pos, ...p) : torsion(pos, ...p);
  const mid = (i, j) => { const a = at(pos, i), b = at(pos, j); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; };
  const anchor = n === 2 ? mid(p[0], p[1]) : n === 3 ? at(pos, p[1]) : mid(p[1], p[2]);
  const segments = [];
  for (let k = 0; k + 1 < n; k++) segments.push([p[k], p[k + 1]]);
  const name = (i) => (names && typeof names[i] === "string" && names[i] ? names[i] : `#${i + 1}`);
  const atoms = p.map(name).join("–");
  const valueText = formatValue(kind, value);
  return { kind, value, text: `${atoms}  ${valueText}`, atoms, valueText, anchor, segments };
}
