export const VIGNETTE_PT = 36;
export const LOOKS = Object.freeze(["b", "logo", "view", "xyz"]);
export const BGS = Object.freeze(["dark", "white"]);
export const LOOK_NAMES = Object.freeze({ b: "B", logo: "Logo", view: "View", xyz: "xyz" });
export const BG_NAMES = Object.freeze({ dark: "Dark", white: "White" });

const DARK = "linear-gradient(135deg, #123552 0%, #0a1a2b 100%)";
const CREAM = "#f2d7a0";
const BLUE = "#123552";

const WORD_PT = 14;
const WORDS = Object.freeze({ view: { text: "View", em: 2.19 }, xyz: { text: "xyz", em: 1.39 } });
const PAD_PT = 5, WORD_H_PT = 22;
const wordBox = (look) => { const w = WORDS[look]; return { width: Math.round(w.em * WORD_PT + 2 * PAD_PT), height: WORD_H_PT }; };

export function vignetteSize(look, side = VIGNETTE_PT) {
  const k = side > 0 ? side / VIGNETTE_PT : 1;
  if (WORDS[look]) { const b = wordBox(look); return { width: b.width * k, height: b.height * k }; }
  return { width: VIGNETTE_PT * k, height: VIGNETTE_PT * k };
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

export function vignetteSvg(look, bg) {
  const white = bg === "white";
  const ink = white ? BLUE : CREAM;
  if (look === "logo") return logo(white);
  if (WORDS[look]) {
    const quiet = white ? "#6b7684" : "#9fb3c8";
    const { width, height } = wordBox(look);
    const w = WORDS[look];
    return svg(`0 0 ${width} ${height}`, `<text x="${width / 2}" y="${(height / 2 + WORD_PT * 0.36).toFixed(2)}" text-anchor="middle" textLength="${(w.em * WORD_PT).toFixed(2)}" lengthAdjust="spacingAndGlyphs" font-family="'Segoe UI', Arial, sans-serif" font-size="${WORD_PT}" fill="${quiet}">${w.text}</text>`);
  }
  return svg("0 0 100 100", `<text x="50" y="76" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="76" font-weight="700" fill="${ink}">B</text>`);
}
