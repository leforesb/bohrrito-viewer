export const MATERIAL_BASE = Object.freeze({
  alphaFace: 1, alphaRim: 1, rimPow: 2, outline: 0, bands: 0, wrap: 0, specTint: 0, glow: 0,
  spec: 0.35, shine: 40, spec2: 0, specAdd: 0, diffuse: 1, ambient: 1,
});

export const MATERIALS = Object.freeze({
  blownGlass: { label: "Blown glass", tip: "Tinted, clear glass with sharp highlights (VMD BlownGlass)",
    alphaFace: 0.22, alphaRim: 0.9, rimPow: 2.2, spec: 1.0, shine: 110, spec2: 0.45, specAdd: 1, diffuse: 0.75, ambient: 0.8 },
  glassBubble: { label: "Glass bubble", tip: "Almost clear face-on, dense at the edges, bright highlights (VMD GlassBubble)",
    alphaFace: 0.05, alphaRim: 0.95, rimPow: 3.0, spec: 1.0, shine: 140, spec2: 0.6, specAdd: 1, glow: 0.25, diffuse: 0.6, ambient: 0.9 },
});
export const MATERIAL_NAMES = Object.freeze(Object.keys(MATERIALS));

export function material(m) {
  if (!m) return null;
  const src = typeof m === "string" ? MATERIALS[m] : m;
  if (!src || typeof src !== "object") return null;
  const out = { ...MATERIAL_BASE };
  for (const k of Object.keys(MATERIAL_BASE)) {
    const v = Number(src[k]);
    if (src[k] != null && Number.isFinite(v)) out[k] = v;
  }
  out.alphaFace = Math.min(1, Math.max(0, out.alphaFace));
  out.alphaRim = Math.min(1, Math.max(0, out.alphaRim));
  out.rimPow = Math.max(0.1, out.rimPow);
  out.bands = Math.max(0, Math.round(out.bands));
  out.shine = Math.max(1, out.shine);
  return out;
}

export function materialOpaque(mat) {
  return !mat || (mat.alphaFace >= 0.999 && mat.alphaRim >= 0.999);
}

export function materialUniforms(mat) {
  const m = mat || MATERIAL_BASE;
  return {
    A: [m.alphaFace, m.alphaRim, m.rimPow, m.outline],
    B: [m.bands, m.specTint, m.wrap, m.glow],
    C: [m.spec, m.shine, m.spec2, m.specAdd],
    D: [m.diffuse, m.ambient],
  };
}
