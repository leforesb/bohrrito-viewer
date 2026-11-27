export const SYMBOLS = ("X H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr " +
  "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re " +
  "Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl " +
  "Mc Lv Ts Og").split(" ");

const N = SYMBOLS.length;
const cov = new Float32Array(N).fill(1.5);
const vdw = new Float32Array(N).fill(2.0);
const masses = new Float64Array(N);
const maxb = new Uint8Array(N).fill(6);
const names = new Array(N).fill("");
const colJ = new Float32Array(3 * N).fill(0.8);
const colX = new Float32Array(3 * N).fill(0.8);

const FALLBACK = {
  0: [0.30, 1.50, "#ff1493", 0], 1: [0.31, 1.20, "#ffffff", 1.008], 2: [0.28, 1.43, "#d9ffff", 4.0026],
  3: [1.28, 2.12, "#cc80ff", 6.94], 5: [0.84, 1.91, "#ffb5b5", 10.81], 6: [0.76, 1.77, "#909090", 12.011],
  7: [0.71, 1.66, "#3050f8", 14.007], 8: [0.66, 1.50, "#ff0d0d", 15.999], 9: [0.57, 1.46, "#90e050", 18.998],
  11: [1.66, 2.50, "#ab5cf2", 22.990], 12: [1.41, 2.51, "#8aff00", 24.305], 13: [1.21, 2.25, "#bfa6a6", 26.982],
  14: [1.11, 2.19, "#f0c8a0", 28.085], 15: [1.07, 1.90, "#ff8000", 30.974], 16: [1.05, 1.89, "#ffff30", 32.06],
  17: [1.02, 1.82, "#1ff01f", 35.45], 19: [2.03, 2.73, "#8f40d4", 39.098], 20: [1.76, 2.62, "#3dff00", 40.078],
  22: [1.60, 2.46, "#bfc2c7", 47.867], 24: [1.39, 2.45, "#8a99c7", 51.996], 25: [1.39, 2.45, "#9c7ac7", 54.938],
  26: [1.32, 2.44, "#e06633", 55.845], 27: [1.26, 2.40, "#f090a0", 58.933], 28: [1.24, 2.40, "#50d050", 58.693],
  29: [1.32, 2.38, "#c88033", 63.546], 30: [1.22, 2.39, "#7d80b0", 65.38], 35: [1.20, 1.86, "#a62929", 79.904],
  44: [1.46, 2.46, "#248f8f", 101.07], 45: [1.42, 2.44, "#0a7d8c", 102.91], 46: [1.39, 2.15, "#006985", 106.42],
  47: [1.45, 2.53, "#c0c0c0", 107.87], 53: [1.39, 2.04, "#940094", 126.90], 75: [1.51, 2.49, "#267dab", 186.21],
  77: [1.41, 2.41, "#175487", 192.22], 78: [1.36, 2.29, "#d0d0e0", 195.08], 79: [1.36, 2.32, "#ffd123", 196.97],
};

function hexToRgb(h) {
  const v = parseInt(h.replace("#", ""), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

for (const [z, [c, w, col, m]] of Object.entries(FALLBACK)) {
  cov[z] = c; vdw[z] = w; masses[z] = m;
  const rgb = hexToRgb(col);
  colJ.set(rgb, 3 * z); colX.set(rgb, 3 * z);
}

export function setElementTable(json) {
  for (const e of json.elements || []) {
    const z = e.Z;
    if (z < 0 || z >= N) continue;
    if (e.covalent_radius != null) cov[z] = e.covalent_radius;
    if (e.vdw_radius != null) vdw[z] = e.vdw_radius;
    if (e.mass != null) masses[z] = e.mass;
    if (e.max_bonds != null) maxb[z] = e.max_bonds;
    if (e.name) names[z] = e.name;
    if (e.color) colJ.set(hexToRgb(e.color), 3 * z);
    colX.set(hexToRgb(e.color_xyzrender || e.color || "#cccccc"), 3 * z);
  }
}

let _loading = null;
export function loadElements(url = "/data/elements.json") {
  if (!_loading) {
    _loading = fetch(url).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setElementTable(j); return true; })
      .catch((e) => { console.warn("elements.json not loaded, using the built-in table", e); return false; });
  }
  return _loading;
}

const z_ = (Z) => (Z >= 0 && Z < N ? Z : 0);
export const symbol = (Z) => SYMBOLS[z_(Z)];
export const name = (Z) => names[z_(Z)];
export const mass = (Z) => masses[z_(Z)];
export const covalentRadius = (Z) => cov[z_(Z)];
export const vdwRadius = (Z) => vdw[z_(Z)];
export const maxBonds = (Z) => maxb[z_(Z)];
export function color(Z, palette = "jmol") {
  const a = palette === "xyzrender" ? colX : colJ;
  const k = 3 * z_(Z);
  return [a[k], a[k + 1], a[k + 2]];
}
export function colorHex(Z, palette = "jmol") {
  return "#" + color(Z, palette).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

const BY_SYMBOL = new Map(SYMBOLS.map((s, z) => [s.toUpperCase(), z]));
BY_SYMBOL.set("D", 1); BY_SYMBOL.set("T", 1); BY_SYMBOL.set("BQ", 0);
export function atomicNumber(label) {
  const s = String(label).trim();
  if (/^\d+$/.test(s)) return Math.min(+s, N - 1);
  const m = /^([A-Za-z]{1,2})/.exec(s);
  if (!m) return 0;
  const L = m[1];
  if (L.length === 2 && (L[1] === L[1].toLowerCase() || s.toUpperCase() === L.toUpperCase())) {
    const z = BY_SYMBOL.get(L.toUpperCase());
    if (z !== undefined) return z;
  }
  return BY_SYMBOL.get(L[0].toUpperCase()) ?? 0;
}
