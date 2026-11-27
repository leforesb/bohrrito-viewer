export const MAX_CELL_DENSITY = 1.0; // atoms per Å³ (real solids < 0.2)

const flat = (a) => (a && a.data && a.shape ? a.data : a);

export function cellMatrix(cell, nAtoms = 0) {
  if (!cell) return null;
  const c = flat(cell);
  let H;
  if (Array.isArray(c) && Array.isArray(c[0])) H = Float64Array.from([...c[0], ...c[1], ...c[2]]);
  else H = Float64Array.from(c);
  if (H.length !== 9 || !H.every(Number.isFinite)) return null;
  const vol = Math.abs(det3(H));
  if (vol < 1e-6) return null;
  if (nAtoms > 1 && nAtoms / vol > MAX_CELL_DENSITY) return null;   // placeholder cell (same rule as Python)
  return H;
}

export function usableCell(cell, nAtoms) { return cellMatrix(cell, nAtoms); }

function det3(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}
