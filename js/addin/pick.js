export const MAX_PICKS = 4;
export const CP_TOL = 3;
export const PATH_TOL = 5;

export function projectPlan(plan, project, G) {
  const cps = plan?.cps ?? [], paths = plan?.paths ?? [];
  const C = new Float32Array(3 * cps.length);
  cps.forEach((c, k) => { C[3 * k] = c.pos[0]; C[3 * k + 1] = c.pos[1]; C[3 * k + 2] = c.pos[2]; });
  const projected = { cps: cps.length ? Float32Array.from(project(C)) : new Float32Array(0), paths: [] };
  const radii = cps.length ? G.screenRadii(project, C, cps.map((c) => c.r)) : new Float64Array(0);
  for (const p of paths) projected.paths.push(Float32Array.from(project(p.pts instanceof Float32Array ? p.pts : Float32Array.from(p.pts))));
  return { radii, projected };
}

export function hitCp(plan, radiiPx, projected, x, y, { atomHit = null, viewDir = null, G } = {}) {
  if (!plan || !projected || !G) return null;
  const cps = plan.cps ?? [], paths = plan.paths ?? [];
  let atom;                       // asked once, and only when something is under the cursor
  const theAtom = () => {
    if (atom !== undefined) return atom;
    try { atom = (typeof atomHit === "function" ? atomHit() : atomHit) || null; } catch (_) { atom = null; }
    if (atom && !(Array.isArray(atom.a) && Number.isFinite(atom.R))) atom = null;
    return atom;
  };
  const hiddenBy = (p, extra) => {
    if (!viewDir) return false;
    const h = theAtom();
    return h ? !G.inFrontOfSphere(p, extra, h.a, h.R, viewDir) : false;
  };
  const s = projected.cps;
  if (cps.length && s && s.length >= 3 * cps.length) {
    const items = cps.map((c, k) => (s[3 * k + 2] >= 0 ? { x: s[3 * k], y: s[3 * k + 1], r: radiiPx ? radiiPx[k] : 0, k } : null));
    const k = G.pickCp(x, y, items, { tol: CP_TOL, occluded: (it) => hiddenBy(cps[it.k].pos, cps[it.k].r) });
    if (k >= 0) return { index: cps[k].index, via: "cp" };
  }
  if (paths.length && projected.paths?.length === paths.length) {
    const lines = projected.paths.map((q) => {
      const out = new Float32Array((2 * q.length) / 3);
      for (let i = 0, j = 0; i + 2 < q.length; i += 3, j += 2) {
        const front = q[i + 2] >= 0;
        out[j] = front ? q[i] : NaN; out[j + 1] = front ? q[i + 1] : NaN;
      }
      return out;
    });
    const hit = G.pickSegment(x, y, lines, {
      tol: PATH_TOL,
      occluded: (h) => {
        const p = paths[h.index];
        const a = 3 * h.k, b = 3 * (h.k + 1);
        const q = [0, 1, 2].map((m) => p.pts[a + m] + (p.pts[b + m] - p.pts[a + m]) * h.t);
        const L = p.looks?.[0] ?? {};
        return hiddenBy(q, (p.weak ? L.weakRadius : L.radius) || 0.02);
      },
    });
    if (hit) return { index: paths[hit.index].bcp, via: "path" };
  }
  return null;
}

export function nextPicks(picks, atom) {
  const list = Array.from(picks || []);
  if (!(Number.isInteger(atom) && atom >= 0)) return list;
  const at = list.indexOf(atom);
  if (at >= 0) { list.splice(at, 1); return list; }
  if (list.length >= MAX_PICKS) return [atom];
  list.push(atom);
  return list;
}
