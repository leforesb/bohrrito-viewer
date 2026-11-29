export const VIGNETTE_PT = 36;
export const LOOKS = Object.freeze(["b", "logo", "view", "xyz"]);
export const BGS = Object.freeze(["dark", "white"]);
export const LOOK_NAMES = Object.freeze({ b: "B", logo: "Logo", view: "View", xyz: "xyz" });
export const BG_NAMES = Object.freeze({ dark: "Dark", white: "White" });

const DARK = "linear-gradient(135deg, #123552 0%, #0a1a2b 100%)";
const CREAM = "#f2d7a0";
const BLUE = "#123552";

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
  if (look === "view") {
    return svg("0 0 100 100", `<text x="50" y="62" text-anchor="middle" font-family="'Segoe UI', Arial, sans-serif" font-size="33" font-weight="600" fill="${ink}">View</text>`);
  }
  if (look === "xyz") {
    const quiet = white ? "#6b7684" : "#9fb3c8";
    return svg("0 0 100 100", `<text x="50" y="58" text-anchor="middle" font-family="Consolas, 'Courier New', monospace" font-size="28" fill="${quiet}">xyz</text>`);
  }
  return svg("0 0 100 100", `<text x="50" y="76" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="76" font-weight="700" fill="${ink}">B</text>`);
}
