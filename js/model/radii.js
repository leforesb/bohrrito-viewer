import { SYMBOLS, vdwRadius as elementVdw } from "./elements.js";

const parse = (s) => {
  const t = s.trim().split(/\s+/);
  const o = {};
  for (let i = 0; i + 1 < t.length; i += 2) o[t[i]] = Number(t[i + 1]);
  return o;
};

const ALVAREZ = parse(`H 1.2 He 1.43 Li 2.12 Be 1.98 B 1.91 C 1.77 N 1.66 O 1.5 F 1.46 Ne 1.58 Na 2.5 Mg 2.51 Al 2.25 Si 2.19 P 1.9
  S 1.89 Cl 1.82 Ar 1.83 K 2.73 Ca 2.62 Sc 2.58 Ti 2.46 V 2.42 Cr 2.45 Mn 2.45 Fe 2.44 Co 2.4 Ni 2.4 Cu 2.38
  Zn 2.39 Ga 2.32 Ge 2.29 As 1.88 Se 1.82 Br 1.86 Kr 2.25 Rb 3.21 Sr 2.84 Y 2.75 Zr 2.52 Nb 2.56 Mo 2.45 Tc 2.44
  Ru 2.46 Rh 2.44 Pd 2.15 Ag 2.53 Cd 2.49 In 2.43 Sn 2.42 Sb 2.47 Te 1.99 I 2.04 Xe 2.06 Cs 3.48 Ba 3.03 La 2.98
  Ce 2.88 Pr 2.92 Nd 2.95 Sm 2.9 Eu 2.87 Gd 2.83 Tb 2.79 Dy 2.87 Ho 2.81 Er 2.83 Tm 2.79 Yb 2.8 Lu 2.74 Hf 2.63
  Ta 2.53 W 2.57 Re 2.49 Os 2.48 Ir 2.41 Pt 2.29 Au 2.32 Hg 2.45 Tl 2.47 Pb 2.6 Bi 2.54 Ac 2.8 Th 2.93 Pa 2.88
  U 2.71 Np 2.82 Pu 2.81 Am 2.83 Cm 3.05 Bk 3.4 Cf 3.05 Es 2.7`);

const BONDI = parse(`H 1.1 He 1.4 Li 1.81 Be 1.53 B 1.92 C 1.7 N 1.55 O 1.52 F 1.47 Ne 1.54 Na 2.27 Mg 1.73 Al 1.84 Si 2.1 P 1.8
  S 1.8 Cl 1.75 Ar 1.88 K 2.75 Ca 2.31 Ga 1.87 Ge 2.11 As 1.85 Se 1.9 Br 1.83 Kr 2.02 Rb 3.03 Sr 2.49 In 1.93
  Sn 2.17 Sb 2.06 Te 2.06 I 1.98 Xe 2.16 Cs 3.43 Ba 2.68 Tl 1.96 Pb 2.02 Bi 2.07 Po 1.97 At 2.02 Rn 2.2 Fr 3.48
  Ra 2.83 Ni 1.63 Cu 1.4 Zn 1.39 Pd 1.63 Ag 1.72 Cd 1.58 Pt 1.72 Au 1.66 Hg 1.55 U 1.86`);

const RAHM = parse(`H 1.54 He 1.34 Li 2.2 Be 2.19 B 2.05 C 1.9 N 1.79 O 1.71 F 1.63 Ne 1.56 Na 2.25 Mg 2.4 Al 2.39 Si 2.32 P 2.23
  S 2.14 Cl 2.06 Ar 1.97 K 2.34 Ca 2.7 Sc 2.63 Ti 2.57 V 2.52 Cr 2.33 Mn 2.42 Fe 2.37 Co 2.33 Ni 2.29 Cu 2.17
  Zn 2.22 Ga 2.33 Ge 2.34 As 2.31 Se 2.24 Br 2.19 Kr 2.12 Rb 2.4 Sr 2.79 Y 2.74 Zr 2.69 Nb 2.51 Mo 2.44 Tc 2.52
  Ru 2.37 Rh 2.33 Pd 2.15 Ag 2.25 Cd 2.38 In 2.46 Sn 2.48 Sb 2.46 Te 2.42 I 2.38 Xe 2.32 Cs 2.49 Ba 2.93 La 2.84
  Ce 2.82 Pr 2.86 Nd 2.84 Pm 2.83 Sm 2.8 Eu 2.8 Gd 2.77 Tb 2.76 Dy 2.75 Ho 2.73 Er 2.72 Tm 2.71 Yb 2.77 Lu 2.7
  Hf 2.64 Ta 2.58 W 2.53 Re 2.49 Os 2.44 Ir 2.4 Pt 2.3 Au 2.26 Hg 2.29 Tl 2.42 Pb 2.49 Bi 2.5 Po 2.5 At 2.47
  Rn 2.43 Fr 2.58 Ra 2.92 Ac 2.93 Th 2.88 Pa 2.85 U 2.83 Np 2.81 Pu 2.78 Am 2.76 Cm 2.64`);

export const CHARRY_BY_Z = [0,
  1.675, 1.414, 2.799, 2.269, 2.080, 1.910, 1.798, 1.715, 1.631, 1.554, 2.797, 2.485, 2.412, 2.265, 2.139, 2.063,
  1.981, 1.905, 3.037, 2.792, 2.597, 2.608, 2.557, 2.540, 2.468, 2.436, 2.395, 2.355, 2.342, 2.277, 2.362, 2.288,
  2.196, 2.186, 2.087, 2.021, 3.080, 2.873, 2.794, 2.651, 2.600, 2.557, 2.522, 2.489, 2.455, 2.153, 2.395, 2.334,
  2.453, 2.382, 2.312, 2.271, 2.225, 2.167, 3.181, 3.009, 2.909, 2.890, 2.912, 2.896, 2.880, 2.863, 2.845, 2.783,
  2.814, 2.801, 2.778, 2.764, 2.747, 2.734, 2.728, 2.619, 2.498, 2.466, 2.436, 2.407, 2.388, 2.348, 2.254, 2.235,
  2.362, 2.342, 2.348, 2.319, 2.304, 2.245, 3.077, 2.966, 2.886, 2.916, 2.774, 2.705, 2.767, 2.715, 2.709, 2.746,
  2.694, 2.683, 2.672, 2.656, 2.641, 2.644, 3.080, 2.651, 2.304, 2.288, 2.271, 2.254, 2.236, 2.216, 2.217, 2.174,
  2.186, 2.206, 2.482, 0, 2.508, 2.413];

const CHARRY = {};
for (let z = 1; z < CHARRY_BY_Z.length; z++) if (CHARRY_BY_Z[z] > 0) CHARRY[SYMBOLS[z]] = CHARRY_BY_Z[z];

export const RADIUS_TABLES = Object.freeze({
  alvarez: {
    label: "Van der Waals – Alvarez 2013", short: "Alvarez 2013",
    citation: "S. Alvarez, \"A cartography of the van der Waals territories\", Dalton Trans. 2013, 42, 8617–8636",
    doi: "10.1039/c3dt50599e", values: ALVAREZ,
  },
  bondi: {
    label: "Van der Waals – Bondi/Mantina", short: "Bondi/Mantina",
    citation: "M. Mantina, A. C. Chamberlin, R. Valero, C. J. Cramer, D. G. Truhlar, \"Consistent van der Waals Radii for the Whole Main Group\", J. Phys. Chem. A 2009, 113, 5806–5812 (Table 12); A. Bondi, \"van der Waals Volumes and Radii\", J. Phys. Chem. 1964, 68, 441–451 (Ni, Cu, Zn, Pd, Ag, Cd, Pt, Au, Hg, U)",
    doi: "10.1021/jp8111556", values: BONDI,
  },
  rahm: {
    label: "Electron density – Rahm 2016", short: "Rahm 2016",
    citation: "M. Rahm, R. Hoffmann, N. W. Ashcroft, \"Atomic and Ionic Radii of Elements 1–96\", Chem. Eur. J. 2016, 22, 14625–14632; Corrigendum Chem. Eur. J. 2017, 23, 4017 (doi:10.1002/chem.201700610)",
    doi: "10.1002/chem.201602949", values: RAHM,
  },
  charry: {
    label: "Polarizability – Charry & Tkatchenko 2024", short: "Charry & Tkatchenko 2024",
    citation: "J. A. Charry, A. Tkatchenko, \"van der Waals Radii of Free and Bonded Atoms from Hydrogen (Z = 1) to Oganesson (Z = 118)\", J. Chem. Theory Comput. 2024, 20, 7469",
    doi: "10.1021/acs.jctc.4c00784", values: CHARRY,
  },
});

export const RADIUS_TABLE_IDS = Object.freeze(Object.keys(RADIUS_TABLES));

const FORMER = { elements: "alvarez", xyzrender: "charry", mantina: "bondi" };
export function tableId(id) {
  const s = typeof id === "string" ? id.trim().toLowerCase() : "";
  if (RADIUS_TABLES[s]) return s;
  return FORMER[s] ?? "alvarez";
}

const BY_Z = {};
for (const id of RADIUS_TABLE_IDS) {
  const a = new Float64Array(SYMBOLS.length);
  for (const [sym, v] of Object.entries(RADIUS_TABLES[id].values)) {
    const z = SYMBOLS.indexOf(sym);
    if (z > 0) a[z] = v;
  }
  BY_Z[id] = a;
}

export function hasRadius(table, Z) {
  const a = BY_Z[tableId(table)];
  return Z > 0 && Z < a.length && a[Z] > 0;
}

function alvarez(Z) {
  const v = Z > 0 && Z < BY_Z.alvarez.length ? BY_Z.alvarez[Z] : 0;
  return v > 0 ? Math.fround(v) : elementVdw(Z);
}

export function vdwRadius(table, Z) {
  const id = tableId(table);
  if (id === "charry" && Z === 0) return 0.5;   // a dummy atom: xyzrender's 0.5 Å (the overlay's former "xyzrender" table)
  if (id !== "alvarez") {
    const a = BY_Z[id];
    const v = Z > 0 && Z < a.length ? a[Z] : 0;
    if (v > 0) return v;
  }
  return alvarez(Z);
}

export const SHANNON = Object.freeze({
  "Li+": 0.76, "Na+": 1.02, "K+": 1.38, "Rb+": 1.52, "Cs+": 1.67,
  "Be2+": 0.45, "Mg2+": 0.72, "Ca2+": 1.0, "Sr2+": 1.18, "Ba2+": 1.35,
  "Al3+": 0.535, "Sc3+": 0.745, "Y3+": 0.9, "La3+": 1.032,
  "Mn2+": 0.83, "Fe2+": 0.78, "Fe3+": 0.645, "Co2+": 0.745, "Ni2+": 0.69, "Cu+": 0.77, "Cu2+": 0.73, "Zn2+": 0.74,
  "Pd2+": 0.86, "Ag+": 1.15, "Cd2+": 0.95, "Pt2+": 0.8, "Au+": 1.37, "Hg2+": 1.02, "Tl+": 1.5, "Pb2+": 1.19,
  "F-": 1.33, "Cl-": 1.81, "Br-": 1.96, "I-": 2.2,
  "O2-": 1.4, "S2-": 1.84, "Se2-": 1.98, "Te2-": 2.21,
});

export function ionKey(Z, charge) {
  const q = Math.round(charge);
  const m = Math.abs(q);
  return `${SYMBOLS[Z] ?? "X"}${m > 1 ? m : ""}${q > 0 ? "+" : "-"}`;
}

export function ionicRadius(Z, charge) {
  if (!(Z > 0) || !Number.isFinite(charge) || Math.round(charge) === 0) return null;
  return SHANNON[ionKey(Z, charge)] ?? null;
}

const GROUP1 = new Set([3, 11, 19, 37, 55, 87]);
const GROUP2 = new Set([4, 12, 20, 38, 56, 88]);
const HALIDES = new Set([9, 17, 35, 53]);
const NOBLE = new Set([2, 10, 18, 36, 54, 86, 118]);

export function defaultIonCharge(Z) {
  return GROUP1.has(Z) ? 1 : GROUP2.has(Z) ? 2 : HALIDES.has(Z) ? -1 : 0;
}

const arr = (a) => (a && a.data && a.shape ? a.data : a);

function fileCharges(s, n) {
  const props = s?.atomProps;
  if (!props || typeof props.get !== "function") return null;
  const ok = (v) => v && v.length >= n;
  const formal = arr(props.get("Formal charge"));
  if (ok(formal)) return formal;
  const Z = s.Z;
  for (const [k, v] of props) {
    if (!/charge/i.test(k) || /spin|ghost|formal/i.test(k)) continue;
    const a = arr(v);
    if (!ok(a)) continue;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const d = defaultIonCharge(Z ? Z[i] : 0), x = +a[i];
      out[i] = Number.isFinite(x) ? (d && x * d > 0 ? d : 0) : NaN;
    }
    return out;
  }
  return null;
}

export function freeIons(s) {
  const out = new Map();
  const n = s?.n ?? 0;
  const Z = s?.Z;
  if (!n || !Z) return out;
  const deg = new Uint8Array(n);
  const p = arr(s.bonds) || [];
  for (let b = 0; b + 1 < p.length; b += 2) {
    if (p[b] < n) deg[p[b]] = 1;
    if (p[b + 1] < n) deg[p[b + 1]] = 1;
  }
  const q = fileCharges(s, n);
  const ghost = s.ghost;
  for (let i = 0; i < n; i++) {
    const z = Z[i];
    if (deg[i] || !(z > 0) || NOBLE.has(z) || (ghost && ghost[i])) continue;
    let c = null;
    if (q && Number.isFinite(+q[i])) c = Math.round(+q[i]);
    else if (n === 1 && Number.isFinite(s.charge)) c = Math.round(s.charge);
    else c = defaultIonCharge(z);
    if (c) out.set(i, c);
  }
  return out;
}
