export const VIGNETTE_PT = 36;
export const LOOKS = Object.freeze(["b", "logo", "view", "xyz"]);
export const BGS = Object.freeze(["dark", "white"]);
export const LOOK_NAMES = Object.freeze({ b: "B", logo: "Logo", view: "View", xyz: "xyz" });
export const BG_NAMES = Object.freeze({ dark: "Dark", white: "White" });

const DARK = "linear-gradient(135deg, #123552 0%, #0a1a2b 100%)";
const CREAM = "#f2d7a0";
const BLUE = "#123552";

export const TEXT_SIZES = Object.freeze([10, 12, 14, 18, 24]);
export const TEXT_SIZE = 12;
export const TONES = Object.freeze(["pale", "grey", "strong", "orange"]);
export const TONE = "pale";
export const TONE_NAMES = Object.freeze({ pale: "Pale", grey: "Grey", strong: "Strong", orange: "Orange" });
export const WORD_LOOKS = Object.freeze(["view", "xyz"]);
const TONE_INK = Object.freeze({ pale: ["#6f8399", "#b3bbc4"], grey: ["#9fb3c8", "#6b7684"], strong: ["#ffffff", "#1b2633"], orange: ["#ff9a4d", "#e2603a"] });
export const textColor = (tone, bg) => (TONE_INK[tone] || TONE_INK[TONE])[bg === "white" ? 1 : 0];

const WORDS = Object.freeze({
  view: { text: "View", advance: 2.109, right: 2.105, ascent: 0.734, descent: 0.016 },
  xyz: { text: "xyz", advance: 1.395, right: 1.38, ascent: 0.531, descent: 0.234 },      // ascent: Arial's (taller)
});
const PAD_PT = 1;
const r1 = (x) => Math.round(x * 10) / 10;
const sizeOf = (size) => (TEXT_SIZES.includes(size) ? size : TEXT_SIZE);
const wordBox = (look, size) => {
  const w = WORDS[look], z = sizeOf(size);
  return { width: r1(w.right * z + 2 * PAD_PT), height: r1((w.ascent + w.descent) * z + 2 * PAD_PT) };
};

export function vignetteSize(look, side = VIGNETTE_PT, { size } = {}) {
  const k = side > 0 ? side / VIGNETTE_PT : 1;
  if (WORDS[look]) { const b = wordBox(look, size); return { width: r1(b.width * k), height: r1(b.height * k) }; }
  return { width: VIGNETTE_PT * k, height: VIGNETTE_PT * k };
}
const LEGACY = [{ width: 41, height: 22 }, { width: 29, height: 22 }];
const LEGACY_OF = Object.freeze({ view: LEGACY[0], xyz: LEGACY[1] });
const near = (a, b, tol) => Math.abs(a / b - 1) <= tol;
export function legacyBox(look, frame) {
  const old = LEGACY_OF[look];
  if (!old || !(frame?.w > 0 && frame?.h > 0)) return null;
  const a = frame.w / frame.h;
  if (!near(a, old.width / old.height, 0.04)) return null;
  const now = TEXT_SIZES.map((size) => wordBox(look, size));
  return now.some((b) => near(a, b.width / b.height, 0.04)) ? null : { ...old };
}
export function wordSizes(side = VIGNETTE_PT) {
  const k = side > 0 ? side / VIGNETTE_PT : 1;
  const out = WORD_LOOKS.flatMap((l) => TEXT_SIZES.map((size) => vignetteSize(l, side, { size })));
  return [...out, ...LEGACY.map((b) => ({ width: b.width * k, height: b.height * k }))];
}

export function vignetteBackground(bg) {
  return bg === "white" ? "#ffffff" : DARK;
}

const svg = (viewBox, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">${body}</svg>`;

function logo(white) {
  const ring = white ? BLUE : CREAM;
  return svg("8 8 240 240",
    `<g fill="none" stroke="${ring}" stroke-width="15"><circle cx="128" cy="128" r="58"/><circle cx="128" cy="128" r="94"/></g>`
    + `<g fill="#c98b4a"><circle cx="72" cy="114" r="2.5"/><circle cx="93" cy="176" r="2"/><circle cx="184" cy="146" r="2.5"/>`
    + `<circle cx="58" cy="62" r="2.5"/><circle cx="120" cy="35" r="2"/><circle cx="214" cy="104" r="2.5"/><circle cx="170" cy="212" r="2"/></g>`
    + `<g transform="translate(128 128)" stroke="#0f2a44" stroke-width="3"><circle cx="-9" cy="-7" r="11" fill="#ff9a4d"/><circle cx="10" cy="-8" r="11" fill="#e2603a"/>`
    + `<circle cx="-8" cy="10" r="11" fill="#e2603a"/><circle cx="10" cy="9" r="11" fill="#ff9a4d"/></g>`
    + `<g fill="#3fb8ff" stroke="#0f2a44" stroke-width="5" paint-order="stroke"><circle cx="169" cy="87" r="11"/><circle cx="61.5" cy="194.5" r="11"/></g>`);
}

export function vignetteSvg(look, bg, { size, tone, frame = null } = {}) {
  const white = bg === "white";
  const ink = white ? BLUE : CREAM;
  if (look === "logo") return logo(white);
  if (WORDS[look]) {
    const z = sizeOf(size);
    const { width, height } = legacyBox(look, frame) || wordBox(look, z);
    const w = WORDS[look];
    const x = (width - w.right * z) / 2, y = (height - (w.ascent + w.descent) * z) / 2 + w.ascent * z;
    return svg(`0 0 ${width} ${height}`, `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" textLength="${(w.advance * z).toFixed(2)}" lengthAdjust="spacingAndGlyphs" font-family="'Segoe UI', Arial, sans-serif" font-size="${z}" fill="${textColor(tone, bg)}">${w.text}</text>`);
  }
  return svg("0 0 100 100", `<text x="50" y="76" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="76" font-weight="700" fill="${ink}">B</text>`);
}
