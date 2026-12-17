import { SYMBOLS, color as elemColor, covalentRadius } from "../model/elements.js";
import { CHARRY_BY_Z, RADIUS_TABLE_IDS, tableId as radiusTableId, vdwRadius as tableVdwRadius, ionicRadius, freeIons } from "../model/radii.js";
import { currentName, FORMER_SCHEME_NAMES } from "../core/legacy_names.js";

export const XYZR_VDW = [0.5, ...CHARRY_BY_Z.slice(1).map((v) => (v > 0 ? v : 1.5))];

export const XYZR_CPK = ["#008080",
  "#ffffff", "#d9ffff", "#cc80ff", "#c2ff00", "#ffb5b5", "#909090", "#3050f8", "#ff0d0d", "#90e050", "#b3e3f5",
  "#ab5cf2", "#8aff00", "#bfa6a6", "#f0c8a0", "#ff8000", "#ffff30", "#1ff01f", "#80d1e3", "#8f40d4", "#3dff00",
  "#e6e6e6", "#bfc2c7", "#a6a6ab", "#8a99c7", "#9c7ac7", "#e06633", "#f090a0", "#50d050", "#c88033", "#7d80b0",
  "#c28f8f", "#668f8f", "#bd80e3", "#ffa100", "#a62929", "#5cb8d1", "#702eb0", "#00ff00", "#94ffff", "#94e0e0",
  "#73c2c9", "#54b5b5", "#3b9e9e", "#248f8f", "#0a7d8c", "#006985", "#c0c0c0", "#ffd98f", "#a67573", "#668080",
  "#9e63b5", "#d47a00", "#940094", "#429eb0", "#57178f", "#00c900", "#70d4ff", "#ffffc7", "#d9ffc7", "#c7ffc7",
  "#a3ffc7", "#8fffc7", "#61ffc7", "#45ffc7", "#30ffc7", "#1fffc7", "#00ff9c", "#00e675", "#00d452", "#00bf38",
  "#00ab24", "#4dc2ff", "#4da6ff", "#2194d6", "#267dab", "#266696", "#175487", "#d0d0e0", "#ffd123", "#b8b8d0",
  "#a6544d", "#575961", "#9e4fb5", "#ab5c00", "#754f45", "#428296", "#420066", "#007d00", "#70abfa", "#00baff",
  "#00a1ff", "#008fff", "#0080ff", "#006bff", "#545cf2", "#785ce3", "#8a4fe3", "#a136d4", "#b31fd4", "#b31fba",
  "#b30da6", "#bd0d87", "#c70066", "#cc0059"];

const NAMED = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", lime: "#00ff00", blue: "#0000ff",
  yellow: "#ffff00", cyan: "#00ffff", magenta: "#ff00ff", gray: "#808080", grey: "#808080", orange: "#ffa500",
  purple: "#800080", violet: "#ee82ee", salmon: "#fa8072", steelblue: "#4682b4", maroon: "#800000",
  firebrick: "#b22222", forestgreen: "#228b22", royalblue: "#4169e1", gold: "#ffd700", teal: "#008080",
  orchid: "#da70d6", navy: "#000080", silver: "#c0c0c0", pink: "#ffc0cb", brown: "#a52a2a", darkred: "#8b0000",
  darkorange: "#ff8c00", mediumseagreen: "#3cb371", goldenrod: "#daa520", coral: "#ff7f50", hotpink: "#ff69b4",
  mediumpurple: "#9370db", lightgray: "#d3d3d3", lightgrey: "#d3d3d3", darkgray: "#a9a9a9", darkgrey: "#a9a9a9",
};

export function parseColor(c, fallback = [0.5, 0.5, 0.5, 1]) {
  if (c == null) return fallback.slice();
  if (Array.isArray(c) || ArrayBuffer.isView(c)) {
    const a = Array.from(c);
    const big = a.slice(0, 3).some((v) => v > 1);
    const k = big ? 1 / 255 : 1;
    return [a[0] * k, a[1] * k, a[2] * k, a.length > 3 ? (big && a[3] > 1 ? a[3] / 255 : a[3]) : 1];
  }
  let s = String(c).trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  let m = /^#?([0-9a-f]{3})$/.exec(s);
  if (m) {
    const h = m[1];
    return [parseInt(h[0] + h[0], 16) / 255, parseInt(h[1] + h[1], 16) / 255, parseInt(h[2] + h[2], 16) / 255, 1];
  }
  m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) {
    const v = parseInt(m[1], 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(parseFloat);
    if (p.length >= 3) return [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1];
  }
  return fallback.slice();
}

export function toHex(rgb) {
  return "#" + [0, 1, 2].map((k) => Math.round(Math.min(1, Math.max(0, rgb[k])) * 255).toString(16).padStart(2, "0")).join("");
}

const hexTo255 = (h) => parseColor(h).slice(0, 3).map((v) => Math.round(v * 255));

export function rgbToHls(r, g, b) {
  const maxc = Math.max(r, g, b), minc = Math.min(r, g, b);
  const sumc = maxc + minc, rangec = maxc - minc;
  const l = sumc / 2;
  if (minc === maxc) return [0, l, 0];
  const s = l <= 0.5 ? rangec / sumc : rangec / (2 - sumc);
  const rc = (maxc - r) / rangec, gc = (maxc - g) / rangec, bc = (maxc - b) / rangec;
  let h;
  if (r === maxc) h = bc - gc;
  else if (g === maxc) h = 2 + rc - bc;
  else h = 4 + gc - rc;
  h = (((h / 6) % 1) + 1) % 1;
  return [h, l, s];
}

function _v(m1, m2, hue) {
  hue = ((hue % 1) + 1) % 1;
  if (hue < 1 / 6) return m1 + (m2 - m1) * hue * 6;
  if (hue < 0.5) return m2;
  if (hue < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - hue) * 6;
  return m1;
}

export function hlsToRgb(h, l, s) {
  if (s === 0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const m1 = 2 * l - m2;
  return [_v(m1, m2, h + 1 / 3), _v(m1, m2, h), _v(m1, m2, h - 1 / 3)];
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const pyMod = (a, n) => ((a % n) + n) % n;

function fromHls255(hDeg, l, s) {
  const [r, g, b] = hlsToRgb(pyMod(hDeg, 360) / 360, l, s);
  return [Math.trunc(r * 255), Math.trunc(g * 255), Math.trunc(b * 255)];
}

export function xyzrDarken(c, strength = 1, hsf = 0.2, lsf = 0.2, ssf = 0.2) {
  const [h0, l0, s0] = rgbToHls(c[0] / 255, c[1] / 255, c[2] / 255);
  const h = h0 * 360;
  const l = clamp01(l0 * (1 - lsf * strength * 3));
  const d = pyMod(240 - h + 180, 360) - 180;
  const nh = pyMod(h + d * hsf * strength, 360);
  const s = clamp01(s0 + (1 - s0) * ssf * strength);
  return fromHls255(nh, l, s);
}

export function xyzrLighten(c, strength = 1, hsf = 0.2, lsf = 0.2, ssf = 0.2) {
  const [h0, l0, s0] = rgbToHls(c[0] / 255, c[1] / 255, c[2] / 255);
  const h = h0 * 360;
  const l = clamp01(l0 + lsf * strength * (1 - l0));
  const d = pyMod(60 - h + 180, 360) - 180;
  const nh = pyMod(h + d * hsf * strength, 360);
  const s = clamp01(s0 * (1 - ssf * strength));
  return fromHls255(nh, l, s);
}

export function gradientStops(c, { strength = 1, hueShift = 0.1, lightShift = 0.15, satShift = 0.15 } = {}) {
  return {
    hi: xyzrLighten(c, strength, hueShift, lightShift, satShift),
    base: c.slice(0, 3),
    lo: xyzrDarken(c, strength, hueShift, lightShift, satShift),
  };
}

export function blend255(a, b, t) {
  return [0, 1, 2].map((k) => Math.min(255, Math.max(0, Math.trunc(a[k] + t * (b[k] - a[k])))));
}

export function labFromRgb255(c) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : t * (841 / 108) + 4 / 29);
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  const fx = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const fy = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const fz = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE76(c1, c2) {
  const a = labFromRgb255(c1), b = labFromRgb255(c2);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function legibleFog(base, fog, minDelta = 10) {
  if (deltaE76(base, fog) <= minDelta) return 0;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (deltaE76(blend255(base, fog, mid), fog) >= minDelta) lo = mid;
    else hi = mid;
  }
  return lo;
}

export const DEFAULT_STYLE = Object.freeze({
  name: "Classic",
  representation: "ballstick",
  palette: "jmol",
  colors: {},
  radii: {},
  atom: {
    radius: "vdw", scale: 0.22, uniform: 0.3, hydrogenScale: 1.0, minRadius: 0,
    grid: 0, gridColor: "#1a1a1a", gridWidth: 1, gridFrame: "molecule", gridTilt: 30, gridCorner: "bottom-right",
    vdwTable: "alvarez", ionRadii: false,
    material: "standard", glass: { type: "clear", lens: "exact", cells: "bubble" },
  },
  bond: {
    radius: 0.1,
    color: "split",
    uniformColor: "#808080",
    orderColors: { 1: "#00a000", 2: "#a00000", 3: "#2040c0", 4: "#ff8c00", 5: "#808080", 6: "#808080" },
    split: "half",
    showOrders: true,
    gap: 0.115,
    multipleScale: 0.55,
    aromatic: "axis",
    aromaticScale: 1,
    aromaticDashScale: 0,
    dash: { aromatic: [1.1, 0.9], hbond: [0.7, 0.9], partial: [1.5, 1.1] },
    dashMode: { aromatic: "spacing", hbond: "spacing", partial: "spacing" },
    dashCount: { aromatic: 3, hbond: 5, partial: 3 },
    hbondScale: 0.45,
    partialScale: 0.75,
    shade: 1,
    gloss: 1,
    trim: 0,
    lineWidth: 2,
    gradient: { enabled: false, strength: 0.3 },
    outline: 0,
    material: "atoms",
    glass: { type: "atoms" },
    joints: "plain",
    jointSize: 0.12,
  },
  shading: "lit",
  flatDepth: "3d",
  ambient: 0.32,
  diffuse: 0.72,
  specular: 0.42,
  shininess: 48,
  lightDirection: [-0.35, 0.45, 1.0],
  dots: { shine: 0.15 },
  gradient: { enabled: true, strength: 1.0, hueShift: 0.1, lightShift: 0.15, satShift: 0.15 },
  outline: { enabled: false, width: 1.25, units: "px", color: "#000000", post: false, postStrength: 1.0 },
  fog: { enabled: true, mode: "linear", start: 0.3, strength: 0.5, color: null, blur: 0, blurStart: 0.3, focus: "centre" },
  ao: { enabled: false, radius: 1.6, intensity: 1.0, strength: 0.8 },
  background: "#ffffff",
  selectionColor: "#ffaa00",
  selection: { mode: "halo", width: 3, tint: 0.3 },
  ghostOpacity: 0.35,
  labels: { font: "Segoe UI, Arial, sans-serif", size: 12, color: "#000000", halo: true, bold: false },
  axes: { show: false, size: 64, position: "bottom-left" },
  quality: { supersample: "auto", fxaa: true, lodPointsBelowPx: 1.5, transparency: "peel", peelLayers: 4, fastMotion: true },
  vectors: { color: "#1f5fd6", radius: 0.05, headScale: 1.1 },
  ellipsoids: {
    enabled: false, probability: 50, hydrogens: "fixed", hydrogenRadius: 0.1,
    markings: "flat", profile: "round", markColor: "black", markWidth: 0.025, bondRadius: 0,
    raisedWidth: 0.06, relief: 0.5,
  },
});

const XR = 1 / 126.667;
const XYZR_BASE = {
  representation: "ballstick",
  palette: "xyzrender",
  colors: { C: "#aaaaaa" },
  atom: { radius: "xyzrender", scale: 2.5 * 0.075, hydrogenScale: 0.6 },
  bond: {
    radius: 10 * XR, color: "uniform", uniformColor: "#000000", split: "radius", showOrders: true,
    gap: 0.6 * 20 * XR, multipleScale: 0.7, aromatic: "pair",
    dash: { aromatic: [0.7, 1.4], hbond: [0.08, 2.0], partial: [1.2, 2.2] },
    hbondScale: 1.0, partialScale: 1.2, trim: 0.9, gradient: { enabled: false, strength: 0.3 }, outline: 0,
  },
  shading: "xyzrender",
  gradient: { enabled: true, strength: 1.0, hueShift: 0.1, lightShift: 0.15, satShift: 0.15 },
  outline: { enabled: true, width: 8 * XR, units: "A", color: "#000000", post: false },
  fog: { enabled: true, mode: "xyzrender", start: 0, strength: 1.2, color: null },
  background: "#ffffff",
};

const PATON = {
  ...XYZR_BASE,
  name: "Paton",
  colors: { C: "#d9d9d9", H: "#fafafa", N: "#7f7fbf" },
  bond: { ...XYZR_BASE.bond, showOrders: false },
  gradient: { enabled: true, strength: 1.0, hueShift: 0.15, lightShift: 0.1, satShift: 0.1 },
  outline: { enabled: true, width: 3 * XR, units: "A", color: "#000000", post: false },
  fog: { enabled: true, mode: "xyzrender", start: 0, strength: 1.0, color: null },
};

const HOUKMOL = {
  name: "HOUKMOL",
  representation: "ballstick",
  palette: "jmol",
  colors: { C: "#c7c7c7", H: "#f4f4f4", O: "#ff1a00" },
  radii: { N: 0.295, O: 0.29 },
  atom: {
    radius: "covalent", scale: 0.405, hydrogenScale: 1.35, grid: 1, gridColor: "#141414", gridWidth: 1.5,
    gridFrame: "view", gridTilt: 30, gridCorner: "bottom-right",
  },
  bond: {
    radius: 0.085, color: "uniform", uniformColor: "#000000", split: "half", showOrders: true, gap: 0.05,
    multipleScale: 0.4, aromatic: "axis", aromaticScale: 0.85, aromaticDashScale: 0.35,
    dash: { aromatic: [0.6, 0.6], hbond: [0.5, 0.8], partial: [1.0, 0.8] },
    hbondScale: 0.5, partialScale: 0.8, trim: 0, shade: 1, gloss: 0,
  },
  shading: "lit",
  ambient: 0.62, diffuse: 0.54, specular: 0.3, shininess: 40,
  lightDirection: [-0.58, 0.62, 0.55],
  outline: { enabled: true, width: 0.015, units: "A", color: "#000000", post: false, postStrength: 1.0 },
  fog: { enabled: true, mode: "linear", start: 0.3, strength: 0.6, color: null, blur: 0.4, blurStart: 0.3, focus: "front" },
  ao: { enabled: false },
  background: "#ffffff",
};

const GLASS_SCULPTURE = {
  ...HOUKMOL,
  name: "Glass sculpture",
  atom: { ...HOUKMOL.atom, material: "glass", glass: { type: "clear", lens: "exact" } },
  bond: { ...HOUKMOL.bond, material: "atoms", glass: { type: "atoms" } },
};

export const PRESETS = {
  Classic: {},
  xyzrender: { name: "xyzrender", ...XYZR_BASE },
  Paton: PATON,
  HOUKMOL,
  "Glass sculpture": GLASS_SCULPTURE,
  "X-ray": {
    ...PATON,
    name: "X-ray",
    ellipsoids: {
      enabled: true, probability: 50, hydrogens: "fixed", hydrogenRadius: 0.1,
      markings: "flat", profile: "round", markColor: "black", markWidth: 0.025, bondRadius: 5 * XR,
      raisedWidth: 0.06, relief: 0.5,
    },
    labels: { font: "Arial, Helvetica, sans-serif", size: 7, unit: "pt", color: "#000000", halo: false, bold: false, format: "xray", gap: 1 },
    measure: {
      format: "xray", font: "Arial, Helvetica, sans-serif", size: 6.5, unit: "pt", width: 0.6, color: "#000000", labelColor: "#000000",
      halo: false, dash: true, planes: false,
    },
  },
  Flat: {
    ...XYZR_BASE,
    name: "Flat",
    gradient: { ...XYZR_BASE.gradient, enabled: false },
  },
  "xyzrender tube": {
    ...XYZR_BASE,
    name: "xyzrender tube",
    representation: "tube",
    colors: { C: "#aaaaaa", H: "#e5e5e5" },
    bond: {
      ...XYZR_BASE.bond, radius: 25 * XR, color: "split", split: "half", showOrders: false, trim: 0,
      dash: { aromatic: [0.7, 1.4], hbond: [0.032, 0.8], partial: [0.2, 1.2] }, hbondScale: 0.6, partialScale: 0.72,
      gradient: { enabled: true, strength: 0.2 }, outline: 3 * XR,
    },
    gradient: { enabled: false, strength: 1.0, hueShift: 0.05, lightShift: 0.08, satShift: 0.05 },
    outline: { enabled: false, width: 0, units: "A", color: "#000000", post: false },
  },
  Tube: {
    name: "Tube",
    representation: "tube",
    atom: { radius: "uniform", uniform: 0.16, scale: 1, hydrogenScale: 1 },
    bond: { radius: 0.16, color: "split", split: "half", showOrders: false },
    specular: 0.5,
  },
  Wireframe: {
    name: "Wireframe",
    representation: "wireframe",
    shading: "flat",
    bond: { color: "split", showOrders: false, lineWidth: 2 },
    fog: { enabled: true, mode: "linear", start: 0.2, strength: 0.6 },
  },
  Spacefill: {
    name: "Spacefill",
    representation: "spacefill",
    atom: { radius: "vdw", scale: 1.0, hydrogenScale: 1.0 },
    specular: 0.35,
    shininess: 32,
    ao: { enabled: true, radius: 2.0, intensity: 1.0, strength: 0.85 },
  },
  "Publication (edges)": {
    name: "Publication (edges)",
    atom: { radius: "vdw", scale: 0.24 },
    bond: { radius: 0.11 },
    ambient: 0.38,
    diffuse: 0.7,
    specular: 0.3,
    outline: { enabled: true, width: 1.6, units: "px", color: "#000000", post: true, postStrength: 1.0 },
    fog: { enabled: false },
    ao: { enabled: true, radius: 1.4, intensity: 0.8, strength: 0.6 },
  },
  Toon: {
    name: "Toon",
    shading: "toon",
    outline: { enabled: true, width: 1.5, units: "px", color: "#000000", post: true },
    fog: { enabled: false },
  },
  Quick: {
    name: "Quick",
    representation: "wireframe",
    shading: "flat",
    bond: { color: "order", showOrders: false, lineWidth: 2 },
    fog: { enabled: false },
  },
  "2D style": {
    ...XYZR_BASE,
    name: "2D style",
    palette: "grayscale",
    colors: { H: "#ffffff", C: "#ffffff", N: "#5a5a5a", O: "#d4d4d4", S: "#a8a8a8", P: "#9a9a9a", Cl: "#bcbcbc", Br: "#808080", I: "#6a6a6a" },
    atom: { radius: "xyzrender", scale: 0.17, hydrogenScale: 0.65 },
    bond: {
      ...XYZR_BASE.bond, radius: 0.05, color: "uniform", uniformColor: "#9a9a9a", split: "half", showOrders: true,
      gap: 0.11, multipleScale: 0.75, aromatic: "pair", outline: 0.022, hbondScale: 0.8,
    },
    gradient: { ...XYZR_BASE.gradient, enabled: false },
    outline: { enabled: true, width: 0.05, units: "A", color: "#000000", post: false },
    fog: { enabled: false, mode: "xyzrender", start: 0, strength: 1.2, color: null },
  },
};

export const presetNames = () => Object.keys(PRESETS);

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(patch)) return out;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (isObj(v) && isObj(base?.[k])) out[k] = deepMerge(base[k], v);
    else if (isObj(base?.[k])) continue; // null / scalar / array where a group is expected: keep the defaults
    else if (isObj(v)) out[k] = deepMerge({}, v);
    else out[k] = Array.isArray(v) ? v.slice() : v;
  }
  return out;
}

const deepCopy = (o) => JSON.parse(JSON.stringify(o));

export function getPreset(name) {
  name = currentName(FORMER_SCHEME_NAMES, name);
  const p = PRESETS[name] ?? PRESETS.Classic;
  const s = normalizeStyle(p);
  s.name = PRESETS[name] ? name : "Classic";
  return s;
}

export const MATERIALS = ["standard", "glossy", "lacquer", "glazed", "satin", "metal", "glass"];
export const GLASS_TYPES = ["clear", "tinted", "frosted"];
export const GLASS_LENSES = ["exact", "magnify"];
export const GLASS_CELLS = ["bubble", "spheres"];
const GLASS_NUMBERS = ["tint", "frost", "refraction", "rim", "ior", "body", "skin", "thick", "steps", "margin"];

const ENUMS = {
  representation: ["ballstick", "spacefill", "sticks", "tube", "wireframe", "points"],
  palette: ["jmol", "xyzrender", "grayscale"],
  shading: ["lit", "xyzrender", "flat", "toon"],
  flatDepth: ["3d", "painter"],
  "atom.radius": ["covalent", "vdw", "uniform", "xyzrender"],
  "atom.vdwTable": RADIUS_TABLE_IDS,
  "atom.gridFrame": ["molecule", "view"],
  "atom.gridCorner": ["bottom-right", "bottom-left", "top-right", "top-left"],
  "atom.material": MATERIALS,
  "atom.glass.type": GLASS_TYPES,
  "atom.glass.lens": GLASS_LENSES,
  "atom.glass.cells": GLASS_CELLS,
  "bond.material": ["atoms", ...MATERIALS],
  "bond.glass.type": ["atoms", ...GLASS_TYPES],
  "bond.joints": ["plain", "fused"],
  "bond.color": ["split", "uniform", "order"],
  "bond.split": ["half", "radius"],
  "bond.aromatic": ["axis", "pair", "circle"],
  "bond.dashMode.aromatic": ["spacing", "count"],
  "bond.dashMode.hbond": ["spacing", "count"],
  "bond.dashMode.partial": ["spacing", "count"],
  "outline.units": ["px", "A"],
  "fog.mode": ["linear", "xyzrender"],
  "fog.focus": ["centre", "front"],
  "selection.mode": ["halo", "tint", "both"],
  "axes.position": ["bottom-left", "bottom-right", "top-left", "top-right"],
  "quality.transparency": ["peel", "wboit", "blend"],
  "ellipsoids.hydrogens": ["fixed", "adp"],
  "ellipsoids.markings": ["flat", "raised", "none"],
  "ellipsoids.profile": ["round", "square"],
  "ellipsoids.markColor": ["black", "element"],
};

function getPath(o, path) { return path.split(".").reduce((a, k) => (a == null ? a : a[k]), o); }
function setPath(o, path, v) {
  const ks = path.split(".");
  let a = o;
  for (const k of ks.slice(0, -1)) a = a[k];
  a[ks[ks.length - 1]] = v;
}

export function gridTiltAngles(style) {
  const a = style?.atom;
  if (!a || a.gridFrame !== "view") return [0, 0];
  const t = (Math.min(Math.max(+a.gridTilt || 0, 0), 75) * Math.PI) / 180;
  const corner = ENUMS["atom.gridCorner"].includes(a.gridCorner) ? a.gridCorner : "bottom-right";
  return [corner.endsWith("left") ? -t : t, corner.startsWith("top") ? t : -t];
}

export function partLook(style) {
  const s = style || DEFAULT_STYLE, a = s.atom || {}, b = s.bond || {}, o = s.outline || {};
  const L = s.lightDirection || DEFAULT_STYLE.lightDirection;
  const n = Math.hypot(L[0], L[1], L[2]) || 1;
  const on = !!o.enabled && +o.width > 0;
  const grid = Math.max(0, +a.grid || 0);
  return {
    light: [+s.ambient, +s.diffuse, +s.specular, +s.shininess],
    dir: [L[0] / n, L[1] / n, L[2] / n],
    shading: ENUMS.shading.indexOf(s.shading),
    outline: { px: on && o.units === "px" ? +o.width : 0, A: on && o.units === "A" ? +o.width : 0, color: on ? o.color : null },
    grid: grid > 0
      ? { n: grid, px: +a.gridWidth > 0 ? +a.gridWidth : 1, color: a.gridColor || "#1a1a1a", frame: a.gridFrame === "view" ? 1 : 0,
          tilt: gridTiltAngles(s) }
      : null,
    bond: {
      shade: Number.isFinite(b.shade) ? b.shade : 1, gloss: Number.isFinite(b.gloss) ? b.gloss : 1,
      sel: [1, b.multipleScale, b.hbondScale, b.partialScale, b.aromaticScale ?? 1,
        b.aromaticDashScale > 0 ? b.aromaticDashScale : b.multipleScale],
      gap: b.gap, dash: b.dash, dashMode: b.dashMode, dashCount: b.dashCount,
    },
  };
}

export function atomMaterial(style) {
  const m = style?.atom?.material;
  return MATERIALS.includes(m) ? m : "standard";
}
export function bondMaterial(style) {
  const m = style?.bond?.material;
  return MATERIALS.includes(m) ? m : atomMaterial(style);
}
export function bondGlassType(style) {
  const t = style?.bond?.glass?.type;
  if (GLASS_TYPES.includes(t)) return t;
  const a = style?.atom?.glass?.type;
  return GLASS_TYPES.includes(a) ? a : "clear";
}
export function usesGlass(style) {
  return (style?.shading ?? DEFAULT_STYLE.shading) === "lit" && (atomMaterial(style) === "glass" || bondMaterial(style) === "glass");
}
export function fusedJoints(style) {
  if (style?.bond?.joints !== "fused") return null;
  if ((style.shading ?? DEFAULT_STYLE.shading) !== "lit" || (style.representation ?? DEFAULT_STYLE.representation) !== "ballstick") return null;
  const a = atomMaterial(style) === "glass", b = bondMaterial(style) === "glass";
  return a && b ? "glass" : !a && !b ? "solid" : null;
}

export function normalizeStyle(style) {
  const s = deepMerge(deepCopy(DEFAULT_STYLE), isObj(style) ? style : {});
  for (const g of [s.atom.glass, s.bond.glass]) {
    for (const k of GLASS_NUMBERS) {
      const v = g[k];
      if (v === undefined) continue;
      const x = typeof v === "string" && v.trim() !== "" ? +v : v;
      if (typeof x === "number" && Number.isFinite(x)) g[k] = x; else delete g[k];
    }
  }
  if (typeof s.atom.vdwTable === "string" && !RADIUS_TABLE_IDS.includes(s.atom.vdwTable)) {
    const t = radiusTableId(s.atom.vdwTable);
    if (t !== "alvarez" || s.atom.vdwTable.trim().toLowerCase() === "elements") s.atom.vdwTable = t;
  }
  for (const [path, allowed] of Object.entries(ENUMS)) {
    if (!allowed.includes(getPath(s, path))) setPath(s, path, getPath(DEFAULT_STYLE, path));
  }
  s.atom.ionRadii = s.atom.ionRadii === true;
  for (const k of ["aromatic", "hbond", "partial"]) {
    const d = s.bond.dash?.[k];
    if (!Array.isArray(d) || d.length !== 2 || !d.every((x) => Number.isFinite(x) && x >= 0)) {
      s.bond.dash[k] = DEFAULT_STYLE.bond.dash[k].slice();
    }
  }
  for (const f of STYLE_SCHEMA) {
    if (f.type !== "number") continue;
    let v = getPath(s, f.path);
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(+v)) v = +v;
    if (!Number.isFinite(v)) v = getPath(DEFAULT_STYLE, f.path);
    if (f.min != null && v < f.min) v = f.min;
    if (f.max != null && v > f.max) v = f.max;
    setPath(s, f.path, v);
  }
  if (!Array.isArray(s.lightDirection) || s.lightDirection.length !== 3 || !s.lightDirection.every(Number.isFinite)) {
    s.lightDirection = DEFAULT_STYLE.lightDirection.slice();
  }
  for (const k of ["aromatic", "hbond", "partial"]) s.bond.dashCount[k] = Math.round(s.bond.dashCount[k]);
  if (!isObj(s.colors)) s.colors = {};
  if (!isObj(s.radii)) s.radii = {};
  for (const [k, v] of Object.entries(s.radii)) if (!(Number.isFinite(+v) && +v > 0)) delete s.radii[k];
  if (typeof s.name !== "string" || !s.name) s.name = "Custom";
  if (s.representation === "sticks") s.representation = "tube";
  return s;
}

export const STYLE_SCHEMA = [
  { path: "representation", type: "enum", label: "Representation", options: ENUMS.representation },
  { path: "palette", type: "enum", label: "Element colours", options: ENUMS.palette },
  { path: "atom.radius", type: "enum", label: "Atom radius table", options: ENUMS["atom.radius"] },
  { path: "atom.vdwTable", type: "enum", label: "Radius table", options: ENUMS["atom.vdwTable"],
    help: "The van der Waals radii used when the atom radius table is Van der Waals radii: Alvarez 2013 (crystal contacts, the default), Bondi/Mantina (Bondi 1964 completed by Mantina 2009, H 1.10 Å), Rahm 2016 (free-atom electron density 0.001 e/bohr³: larger H and heavy halogens) or Charry & Tkatchenko 2024 (from the atomic polarizability, as xyzrender). An element a table lacks takes the Alvarez value (2.0 Å when Alvarez has none either)" },
  { path: "atom.ionRadii", type: "boolean", label: "Free ions use ionic radii (Shannon)",
    help: "Single atoms with no bonds that are monatomic ions (Na⁺, K⁺, Ca²⁺, Cl⁻… : the charge from the file, else group 1 → +1, group 2 → +2, F, Cl, Br, I → −1) are drawn with Shannon's effective ionic radius (coordination 6) × the atom size scale, whatever the radius table. Noble gases and neutral atoms keep their radius" },
  { path: "atom.scale", type: "number", label: "Atom size scale", min: 0, max: 5, step: 0.01 },
  { path: "atom.uniform", type: "number", label: "Uniform atom radius (Å)", min: 0, max: 5, step: 0.01 },
  { path: "atom.hydrogenScale", type: "number", label: "Hydrogen size factor", min: 0, max: 5, step: 0.05 },
  { path: "atom.minRadius", type: "number", label: "Minimum atom radius (Å)", min: 0, max: 5, step: 0.01 },
  { path: "atom.grid", type: "number", label: "Grid lines on atoms (0 = none)", min: 0, max: 24, step: 1,
    help: "Fixed to the molecule: bands from pole to pole (2 = three great circles). Fixed to the view: lines in each direction (1 = one cross, HOUKMOL)" },
  { path: "atom.gridColor", type: "color", label: "Atom grid colour" },
  { path: "atom.gridWidth", type: "number", label: "Atom grid line width (px)", min: 0.25, max: 4, step: 0.25 },
  { path: "atom.gridFrame", type: "enum", label: "Atom grid fixed to", options: ENUMS["atom.gridFrame"],
    help: "The molecule: latitude / longitude lines that turn with the molecule. The view: quadrant lines that stay put on the screen, as in CYLview's Houkmol style" },
  { path: "atom.gridTilt", type: "number", label: "Quadrant lines: offset (°)", min: 0, max: 75, step: 1,
    help: "0 = the lines cross at the middle of each ball; 30 (HOUKMOL) = each line half a radius off the middle, crossing toward the corner below" },
  { path: "atom.gridCorner", type: "enum", label: "Quadrant lines cross toward", options: ENUMS["atom.gridCorner"] },
  { path: "atom.material", type: "enum", label: "Atom material", options: ENUMS["atom.material"],
    help: "Standard, Glossy (sharper highlight), Lacquer (clear coat), Glazed (glazed ceramic), Satin (soft sheen), Metal (coloured reflections). Glass (see-through): real refraction, the scene behind is seen through each ball and stick. Drawn on the screen and in PNG exports only (SVG, PDF, EMF, the PowerPoint vector layers and command-line pictures draw solid atoms), slower on big structures, drawn solid above 400 glass balls and sticks. Lit shading only (Paton, X-ray, xyzrender and Flat: duplicate the scheme and set Shading to Lit)" },
  { path: "atom.glass.type", type: "enum", label: "Glass type", options: ENUMS["atom.glass.type"],
    help: "Clear glass, tinted (the element colour stronger) or frosted (milky, blurred view through)" },
  { path: "atom.glass.lens", type: "enum", label: "Lens", options: ENUMS["atom.glass.lens"],
    help: "Exact lens: the true refraction of a glass ball or stick. Magnifier: a simpler, faster magnifying shift. Atoms and bonds" },
  { path: "atom.glass.cells", type: "enum", label: "Glass cells", options: ENUMS["atom.glass.cells"],
    help: "Glass balls that overlap (Spacefill and any style whose balls touch): Bubbles = the outside stays the union of the balls and the inside has flat shared walls, as a cluster of soap bubbles; Whole spheres = every ball drawn whole through its neighbours. Balls that do not overlap look the same either way" },
  { path: "bond.radius", type: "number", label: "Bond radius (Å)", min: 0, max: 2, step: 0.005 },
  { path: "bond.color", type: "enum", label: "Bond colouring", options: ENUMS["bond.color"] },
  { path: "bond.uniformColor", type: "color", label: "Uniform bond colour" },
  { path: "bond.split", type: "enum", label: "Half-bond split", options: ENUMS["bond.split"] },
  { path: "bond.showOrders", type: "boolean", label: "Show bond orders" },
  { path: "bond.gap", type: "number", label: "Multiple-bond spacing (Å)", min: 0, max: 2, step: 0.005 },
  { path: "bond.multipleScale", type: "number", label: "Multiple-bond line radius factor", min: 0.05, max: 2, step: 0.05 },
  { path: "bond.aromatic", type: "enum", label: "Aromatic bonds", options: ENUMS["bond.aromatic"] },
  { path: "bond.aromaticScale", type: "number", label: "Aromatic solid line radius factor", min: 0.05, max: 2, step: 0.05 },
  { path: "bond.aromaticDashScale", type: "number", label: "Aromatic dashed line radius factor (0 = multiple-bond)", min: 0, max: 2, step: 0.05 },
  { path: "bond.hbondScale", type: "number", label: "H-bond radius factor", min: 0.05, max: 3, step: 0.05 },
  ...[["hbond", "H-bond / weak"], ["partial", "Partial / TS"], ["aromatic", "Aromatic dashed line"]].flatMap(([k, nm]) => [
    { path: `bond.dashMode.${k}`, type: "enum", label: `${nm}: dash pattern`, options: ["spacing", "count"] },
    { path: `bond.dashCount.${k}`, type: "number", label: `${nm}: dashes per bond`, min: 1, max: 20, step: 1 },
    { path: `bond.dash.${k}.0`, type: "number", label: `${nm}: dash length (bond widths, 0 = dots)`, min: 0, max: 20, step: 0.01 },
    { path: `bond.dash.${k}.1`, type: "number", label: `${nm}: gap (bond widths)`, min: 0, max: 20, step: 0.01 },
  ]),
  { path: "bond.partialScale", type: "number", label: "Partial-bond radius factor", min: 0.05, max: 3, step: 0.05 },
  { path: "bond.shade", type: "number", label: "Bond brightness (1 = as the atoms, < 1 darker)", min: 0.2, max: 1.5, step: 0.01 },
  { path: "bond.gloss", type: "number", label: "Bond highlight (1 = as the atoms, 0 = matte)", min: 0, max: 1, step: 0.05 },
  { path: "bond.material", type: "enum", label: "Bond material", options: ENUMS["bond.material"],
    help: "As the atoms, or a material of their own (glass bonds on solid atoms, solid bonds on glass atoms…); the bond highlight scales the opaque ones (glass sticks keep their own). Glass (see-through): real refraction, the scene behind is seen through each stick; in Tube the joints are glass too. Drawn on the screen and in PNG exports only (SVG, PDF, EMF, the PowerPoint vector layers and command-line pictures draw solid bonds), slower on big structures, drawn solid above 400 glass balls and sticks. Lit shading only" },
  { path: "bond.glass.type", type: "enum", label: "Bond glass type", options: ENUMS["bond.glass.type"],
    help: "The glass of glass bonds: as the atoms' glass type, or clear, tinted or frosted. The lens is the atoms' (Atoms tab)" },
  { path: "bond.joints", type: "enum", label: "Joints", options: ENUMS["bond.joints"],
    help: "Plain: each stick runs into its ball. Fused (molten): each stick swells into its ball through a small rounded collar, as pieces of molten glass pressed together. Lit shading and ball and stick only; atoms and bonds both glass or both opaque (a glass / solid mix keeps plain joints). The sticks keep the bond colouring (Split: a smooth gradient instead of the hard change). Dashed bonds, atoms with more than 8 bond lines (a double bond counts 2), ellipsoids and crystals with a cell keep plain joints; plain while the view moves with the faster frames. Slower than plain joints" },
  { path: "bond.jointSize", type: "number", label: "Joint collar (Å)", min: 0.05, max: 0.4, step: 0.01,
    help: "Size of the rounded collar of fused joints (smaller on small atoms such as H)" },
  { path: "bond.trim", type: "number", label: "Bond trim (fraction of atom radius)", min: 0, max: 1, step: 0.05 },
  { path: "bond.lineWidth", type: "number", label: "Wireframe width (px)", min: 0.5, max: 12, step: 0.5 },
  { path: "bond.gradient.enabled", type: "boolean", label: "Shaded flat bonds" },
  { path: "bond.gradient.strength", type: "number", label: "Flat-bond shading strength", min: 0, max: 2, step: 0.05 },
  { path: "bond.outline", type: "number", label: "Flat-bond outline (Å)", min: 0, max: 0.5, step: 0.005 },
  { path: "shading", type: "enum", label: "Shading", options: ENUMS.shading },
  { path: "flatDepth", type: "enum", label: "Flat atoms and bonds meet", options: ENUMS.flatDepth },
  { path: "ambient", type: "number", label: "Ambient", min: 0, max: 1.5, step: 0.01 },
  { path: "diffuse", type: "number", label: "Diffuse", min: 0, max: 1.5, step: 0.01 },
  { path: "specular", type: "number", label: "Specular", min: 0, max: 1.5, step: 0.01,
    help: "Highlight on the atoms and bonds (0 = matte). Lit and Toon shading only: xyzrender and Flat shading draw no highlight" },
  { path: "shininess", type: "number", label: "Shininess", min: 1, max: 256, step: 1,
    help: "Size of the highlight on the atoms and bonds: higher = smaller, sharper spot. Lit and Toon shading only" },
  { path: "dots.shine", type: "number", label: "Dot shine (0 = matte)", min: 0, max: 1, step: 0.05,
    help: "Highlight on the dots of the basin dots and of the Dots style of orbitals and other surfaces: 0 = matte, 0.15 = soft (default), 0.35 = as the solid surfaces" },
  { path: "gradient.enabled", type: "boolean", label: "Atom gradient (xyzrender)" },
  { path: "gradient.strength", type: "number", label: "Atom gradient strength", min: 0, max: 3, step: 0.05 },
  { path: "gradient.hueShift", type: "number", label: "Gradient hue shift", min: 0, max: 1, step: 0.01 },
  { path: "gradient.lightShift", type: "number", label: "Gradient lightness shift", min: 0, max: 1, step: 0.01 },
  { path: "gradient.satShift", type: "number", label: "Gradient saturation shift", min: 0, max: 1, step: 0.01 },
  { path: "outline.enabled", type: "boolean", label: "Outlines" },
  { path: "outline.width", type: "number", label: "Outline width", min: 0, max: 20, step: 0.01 },
  { path: "outline.units", type: "enum", label: "Outline width units", options: ENUMS["outline.units"] },
  { path: "outline.color", type: "color", label: "Outline colour" },
  { path: "outline.post", type: "boolean", label: "Depth-edge outlines" },
  { path: "outline.postStrength", type: "number", label: "Depth-edge strength", min: 0, max: 1, step: 0.05 },
  { path: "ao.enabled", type: "boolean", label: "Ambient occlusion (idle frames, export)" },
  { path: "ao.radius", type: "number", label: "Ambient occlusion radius (Å)", min: 0.2, max: 10, step: 0.1 },
  { path: "ao.intensity", type: "number", label: "Ambient occlusion intensity", min: 0, max: 5, step: 0.05 },
  { path: "ao.strength", type: "number", label: "Ambient occlusion strength", min: 0, max: 1, step: 0.05 },
  { path: "fog.enabled", type: "boolean", label: "Depth fog", help: "Fades distant atoms toward the background; independent of the focal blur" },
  { path: "fog.mode", type: "enum", label: "Fog model", options: ENUMS["fog.mode"] },
  { path: "fog.start", type: "number", label: "Fog start (fraction of depth)", min: 0, max: 1, step: 0.01,
    help: "Where the fog begins, from the front (0) to the back (1) of the structure; 1 = no fog. Linear model only (the xyzrender model fades from the front)" },
  { path: "fog.strength", type: "number", label: "Fog strength", min: 0, max: 3, step: 0.05,
    help: "How far the farthest atoms fade toward the background (linear model: 1 = fully at the back); 0 = no fog" },
  { path: "fog.blur", type: "number", label: "Focal blur (% of the view height at the far end, 0 = off)", min: 0, max: 1.5, step: 0.05,
    help: "Works with or without the depth fog: fog only, blur only, or both together" },
  { path: "fog.focus", type: "enum", label: "Focal blur: sharp at", options: ENUMS["fog.focus"],
    help: "Nothing in front of this plane is blurred; the blur grows behind it, full at the farthest atom" },
  { path: "fog.blurStart", type: "number", label: "Focal blur: starts at (fraction of depth)", min: 0, max: 0.95, step: 0.05,
    help: "How far behind the sharp plane the blur begins, as a fraction of the depth to the farthest atom (like the fog start); it then grows smoothly to its full size at that atom" },
  { path: "background", type: "color", label: "Background" },
  { path: "selectionColor", type: "color", label: "Selection colour" },
  { path: "selection.mode", type: "enum", label: "Selection marker", options: ENUMS["selection.mode"] },
  { path: "selection.width", type: "number", label: "Selection halo width (px)", min: 0, max: 20, step: 0.5 },
  { path: "selection.tint", type: "number", label: "Selection tint", min: 0, max: 1, step: 0.05 },
  { path: "ghostOpacity", type: "number", label: "Ghost atom opacity", min: 0, max: 1, step: 0.05 },
  { path: "labels.size", type: "number", label: "Label size (px)", min: 4, max: 96, step: 1 },
  { path: "labels.color", type: "color", label: "Label colour" },
  { path: "labels.halo", type: "boolean", label: "Label halo" },
  { path: "labels.bold", type: "boolean", label: "Bold labels" },
  { path: "axes.show", type: "boolean", label: "Axes indicator" },
  { path: "axes.size", type: "number", label: "Axes indicator size (px)", min: 24, max: 256, step: 1 },
  { path: "axes.position", type: "enum", label: "Axes indicator corner", options: ENUMS["axes.position"] },
  { path: "quality.fxaa", type: "boolean", label: "FXAA anti-aliasing" },
  { path: "quality.lodPointsBelowPx", type: "number", label: "Point LOD below (px)", min: 0, max: 10, step: 0.1 },
  { path: "quality.transparency", type: "enum", label: "Transparent surfaces", options: ENUMS["quality.transparency"] },
  { path: "quality.peelLayers", type: "number", label: "Transparency layers", min: 2, max: 8, step: 1 },
  { path: "quality.fastMotion", type: "boolean", label: "Faster frames when moving gets slow" },
  { path: "vectors.color", type: "color", label: "Arrow colour (normal-mode displacements)" },
  { path: "vectors.radius", type: "number", label: "Arrow radius (Å)", min: 0.005, max: 0.5, step: 0.005 },
  { path: "vectors.headScale", type: "number", label: "Arrow head size factor", min: 0.2, max: 4, step: 0.05 },
  { path: "ellipsoids.enabled", type: "boolean", label: "Thermal ellipsoids (crystal structures with ADPs)" },
  { path: "ellipsoids.probability", type: "number", label: "Probability level (%)", min: 10, max: 99, step: 1 },
  { path: "ellipsoids.hydrogens", type: "enum", label: "Hydrogen atoms", options: ENUMS["ellipsoids.hydrogens"] },
  { path: "ellipsoids.hydrogenRadius", type: "number", label: "Hydrogen sphere radius (Å)", min: 0.02, max: 1, step: 0.01 },
  { path: "ellipsoids.markings", type: "enum", label: "Principal-ellipse markings", options: ENUMS["ellipsoids.markings"] },
  { path: "ellipsoids.profile", type: "enum", label: "Raised marking profile", options: ENUMS["ellipsoids.profile"] },
  { path: "ellipsoids.raisedWidth", type: "number", label: "Raised marking width (Å)", min: 0.005, max: 0.3, step: 0.005 },
  { path: "ellipsoids.relief", type: "number", label: "Raised marking height (× its width)", min: 0.1, max: 1.5, step: 0.05 },
  { path: "ellipsoids.markColor", type: "enum", label: "Marking colour", options: ENUMS["ellipsoids.markColor"] },
  { path: "ellipsoids.markWidth", type: "number", label: "Flat marking width (Å)", min: 0.002, max: 0.2, step: 0.001 },
  { path: "ellipsoids.bondRadius", type: "number", label: "Bond radius with ellipsoids (Å, 0 = the bond radius)", min: 0, max: 1, step: 0.005 },
];

function colorOverride(Z, colors) {
  if (!colors) return null;
  const sym = SYMBOLS[Z] ?? "X";
  const v = colors[sym] ?? colors[sym.toUpperCase()] ?? colors[String(Z)];
  return v == null ? null : parseColor(v).slice(0, 3);
}

export function elementColor(Z, style) {
  const o = colorOverride(Z, style?.colors);
  if (o) return o;
  if (style?.palette === "xyzrender") {
    const h = Z >= 0 && Z < XYZR_CPK.length ? XYZR_CPK[Z] : "#a0a0a0";
    return parseColor(h).slice(0, 3);
  }
  if (style?.palette === "grayscale") {
    const [r, g, b] = elemColor(Z, "jmol");
    const v = 0.35 + 0.65 * (0.299 * r + 0.587 * g + 0.114 * b);
    return [v, v, v];
  }
  return elemColor(Z, "jmol");
}

function overrideRadius(Z, style) {
  const ro = style?.radii;
  if (!ro) return null;
  const sym = SYMBOLS[Z] ?? "X";
  const v = ro[sym] ?? ro[String(Z)];
  return v != null && +v > 0 ? +v : null;
}

export function atomRadius(Z, style, charge = null) {
  const a = style?.atom ?? DEFAULT_STYLE.atom;
  const o = overrideRadius(Z, style);
  if (o != null) return o;
  let r;
  const ion = charge && a.ionRadii === true && a.radius !== "uniform" ? ionicRadius(Z, charge) : null;
  if (ion != null) return Math.max(ion * a.scale, a.minRadius || 0);
  switch (a.radius) {
    case "covalent": r = covalentRadius(Z); break;
    case "uniform": r = a.uniform; break;
    case "xyzrender": r = Z >= 0 && Z < XYZR_VDW.length ? XYZR_VDW[Z] : 1.5; break;
    default: r = tableVdwRadius(a.vdwTable, Z);
  }
  if (a.radius !== "uniform") r *= a.scale;
  if (Z === 1) r *= a.hydrogenScale;
  return Math.max(r, a.minRadius || 0);
}

export function freeIonRadii(structure, style) {
  const a = style?.atom;
  if (!structure?.n || a?.ionRadii !== true || a.radius === "uniform") return null;
  const rep = style.representation ?? DEFAULT_STYLE.representation;
  if (rep !== "ballstick" && rep !== "spacefill" && rep !== "points") return null;
  const ions = freeIons(structure);
  if (!ions.size) return null;
  const out = new Float32Array(structure.n);
  let any = false;
  for (const [i, q] of ions) {
    const Z = structure.Z[i];
    if (overrideRadius(Z, style) != null || ionicRadius(Z, q) == null) continue;
    out[i] = atomRadius(Z, style, q);
    any = true;
  }
  return any ? out : null;
}

export function bondColorForOrder(code, style) {
  const t = style?.bond?.orderColors ?? DEFAULT_STYLE.bond.orderColors;
  return parseColor(t[code] ?? t[1] ?? "#808080").slice(0, 3);
}

export { hexTo255 };
