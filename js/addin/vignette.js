export const VIGNETTE_PT = 36;
export const LOOKS = Object.freeze(["b", "logo", "view", "xyz", "label"]);
export const BGS = Object.freeze(["dark", "white"]);
export const LOOK_NAMES = Object.freeze({ b: "B", logo: "Logo", view: "View", xyz: "xyz", label: "Text" });
export const BG_NAMES = Object.freeze({ dark: "Dark", white: "White" });

const DARK = "linear-gradient(135deg, #123552 0%, #0a1a2b 100%)";
const CREAM = "#f2d7a0";
const BLUE = "#123552";

export const TEXT_SIZES = Object.freeze([2, 3, 4, 6, 8, 10, 12, 14, 18, 24]);
export const TEXT_SIZE = 4;
export const TONES = Object.freeze(["grey", "blue", "orange"]);
export const TONE = "grey";
export const SAT = 30;
export const TONE_NAMES = Object.freeze({ grey: "Grey", blue: "Blue", orange: "Orange" });
const OLD_TONES = Object.freeze({ pale: ["grey", SAT], grey: ["grey", 60], strong: ["grey", 100], orange: ["orange", 100] });
export function toneOf(tone, sat) {
  const s = Number.isFinite(+sat) && sat !== null && sat !== "" ? Math.max(0, Math.min(100, Math.round(+sat))) : null;
  if (OLD_TONES[tone] && s == null) return { tone: OLD_TONES[tone][0], sat: OLD_TONES[tone][1] };
  if (TONES.includes(tone)) return { tone, sat: s ?? SAT };
  return { tone: OLD_TONES[tone]?.[0] ?? TONE, sat: s ?? SAT };
}
export const WORD_LOOKS = Object.freeze(["view", "xyz"]);
const TONE_INK = Object.freeze({ grey: ["#ffffff", "#1b2633"], blue: ["#3fb8ff", "#1f6fb2"], orange: ["#ff9a4d", "#e2603a"] });
const PAPER = Object.freeze(["#0e2840", "#ffffff"]);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function textColor(tone, bg, sat = SAT) {
  const t = toneOf(tone, sat);
  const i = bg === "white" ? 1 : 0;
  const a = rgb(PAPER[i]), b = rgb(TONE_INK[t.tone][i]), k = t.sat / 100;
  return "#" + a.map((x, j) => Math.round(x + (b[j] - x) * k).toString(16).padStart(2, "0")).join("");
}

const WORDS = Object.freeze({
  view: { text: "View", advance: 2.109, right: 2.105, ascent: 0.734, descent: 0.016 },
  xyz: { text: "xyz", advance: 1.395, right: 1.38, ascent: 0.531, descent: 0.234 },      // ascent: Arial's (taller)
});
const PAD_EM = 1 / 12;
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const sizeOf = (size) => (TEXT_SIZES.includes(size) ? size : TEXT_SIZE);
const boxOf = (w, z, pad) => ({ width: r2(w.right * z + 2 * pad), height: r2((w.ascent + w.descent) * z + 2 * pad) });
const wordBox = (look, size) => { const z = sizeOf(size); return boxOf(WORDS[look], z, PAD_EM * z); };

export function vignetteSize(look, side = VIGNETTE_PT, { size, label = null, title = "" } = {}) {
  const k = side > 0 ? side / VIGNETTE_PT : 1;
  if (WORDS[look]) { const b = wordBox(look, size); return { width: r2(b.width * k), height: r2(b.height * k) }; }
  if (look === "label" && label && typeof label === "object") {
    const b = labelBoxOf(labelOf(label), title);
    return { width: r2(b.width * k), height: r2(b.height * k) };
  }
  return { width: VIGNETTE_PT * k, height: VIGNETTE_PT * k };
}
const LEGACY = [{ width: 41, height: 22 }, { width: 29, height: 22 }];
const OLD_115 = ["view", "xyz"].flatMap((l) => [10, 12, 14, 18, 24].map((z) => { const b = boxOf(WORDS[l], z, 1); return { width: r1(b.width), height: r1(b.height) }; }));
const LEGACY_OF = Object.freeze({ view: LEGACY[0], xyz: LEGACY[1] });
const span = (w, h, tol) => [((w - 1) / (h + 1)) * (1 - tol), ((w + 1) / Math.max(h - 1, 0.5)) * (1 + tol)];
const within = (a, [lo, hi]) => a >= lo && a <= hi;
export function legacyBox(look, frame) {
  const old = LEGACY_OF[look];
  if (!old || !(frame?.w >= 16 && frame?.h >= 10)) return null;
  const s = span(frame.w, frame.h, 0.03);
  if (!within(old.width / old.height, s)) return null;
  const now = TEXT_SIZES.map((size) => wordBox(look, size));
  return now.some((b) => within(b.width / b.height, s)) ? null : { ...old };
}
export function wordSizes(side = VIGNETTE_PT) {
  const k = side > 0 ? side / VIGNETTE_PT : 1;
  const out = WORD_LOOKS.flatMap((l) => TEXT_SIZES.map((size) => vignetteSize(l, side, { size })));
  return [...out, ...[...OLD_115, ...LEGACY].map((b) => ({ width: r2(b.width * k), height: r2(b.height * k) }))];
}

export function vignetteBackground(bg, label = null) {
  const c = label && typeof label === "object" && COLOR_RE.test(label.bgc ?? "") ? label.bgc.toLowerCase() : null;
  if (c) return c;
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

export function keptBox(look, size, box) {
  if (!WORDS[look] || !box || !(box.width > 0 && box.height > 0)) return null;
  const b = wordBox(look, size);
  return box.width >= b.width - 0.05 && box.height >= b.height - 0.05 && (box.width - b.width > 0.3 || box.height - b.height > 0.3)
    ? { width: r2(box.width), height: r2(box.height) } : null;
}
export function vignetteSvg(look, bg, { size, tone, sat, frame = null, box = null, label = null, title = "" } = {}) {
  const white = bg === "white";
  const ink = white ? BLUE : CREAM;
  if (look === "logo") return logo(white);
  if (look === "label") return labelSvg(label || {}, bg, { title, box });
  if (WORDS[look]) {
    const z = sizeOf(size);
    const { width, height } = keptBox(look, z, box) || legacyBox(look, frame) || wordBox(look, z);
    const w = WORDS[look];
    const x = (width - w.right * z) / 2, y = (height - (w.ascent + w.descent) * z) / 2 + w.ascent * z;
    return svg(`0 0 ${width} ${height}`, `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" textLength="${(w.advance * z).toFixed(2)}" lengthAdjust="spacingAndGlyphs" font-family="'Segoe UI', Arial, sans-serif" font-size="${z}" fill="${textColor(tone, bg, sat)}">${w.text}</text>`);
  }
  return svg("0 0 100 100", `<text x="50" y="76" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="76" font-weight="700" fill="${ink}">B</text>`);
}

export const LABEL_MAX_LINES = 8;
export const LABEL_MAX_CHARS = 500;
export const LABEL_SIZES = Object.freeze([2, 96]);           // pt, any value between (0.5 pt steps)
export const LABEL_SIZE = 12;
export const LABEL_FONT = "Segoe UI";
export const LABEL_ALIGNS = Object.freeze(["left", "center", "right"]);
export const LABEL_ALIGN = "center";
export const LABEL_LHS = Object.freeze([1, 2]);              // line spacing, × the size
export const LABEL_LH = 1.15;
export const LABEL_PADS = Object.freeze([0, 10]);            // pt; absent: 1/12 of the size, as the words
export const LABEL_BOX_MAX = 4000;                           // pt (a slide is at most 56 in = 4032 pt)
export const LABEL_FONTS = Object.freeze([
  "Segoe UI", "Calibri", "Aptos", "Arial", "Cambria", "Times New Roman", "Georgia", "Verdana", "Tahoma", "Trebuchet MS",
  "Candara", "Constantia", "Corbel", "Century Gothic", "Garamond", "Palatino Linotype", "Book Antiqua", "Consolas",
  "Courier New", "Cambria Math", "Segoe UI Symbol",
]);
export const LABEL_SYMBOLS = Object.freeze(["α", "β", "γ", "δ", "ε", "η", "κ", "λ", "μ", "ν", "π", "σ", "χ", "ω", "Δ", "‡", "°", "·", "•", "→", "⇌", "⇄", "±", "≈", "×", "−", "′", "Å", "ℏ"]);
export const SCRIPT_K = 0.65;
const SUB_DY = 0.2, SUP_DY = -0.38;
const FONT_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const clampTo = (x, [lo, hi]) => Math.max(lo, Math.min(hi, x));
const fin = (x) => typeof x === "number" && Number.isFinite(x);

export function escapeXml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export const isFontName = (name) => typeof name === "string" && FONT_RE.test(name) && name.trim() === name;
export const isColor = (c) => typeof c === "string" && COLOR_RE.test(c);
export function labelText(text) {
  const s = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
  return s.split("\n").slice(0, LABEL_MAX_LINES).join("\n").slice(0, LABEL_MAX_CHARS);
}
function boxOfLabel(b) {
  if (!b || typeof b !== "object") return null;
  const ok = (x) => fin(x) && x > 0 && x <= LABEL_BOX_MAX;
  if (!ok(b.width) || !ok(b.height) || !(fin(b.asc) && b.asc >= 0 && b.asc <= b.height)) return null;
  if (!Array.isArray(b.lines) || b.lines.length > LABEL_MAX_LINES || !b.lines.every((w) => fin(w) && w >= 0 && w <= LABEL_BOX_MAX)) return null;
  return { width: b.width, height: b.height, asc: b.asc, lines: b.lines.slice() };
}
export function labelOf(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    text: typeof o.text === "string" ? labelText(o.text) : null,
    font: isFontName(o.font) ? o.font : LABEL_FONT,
    size: fin(o.size) ? Math.round(clampTo(o.size, LABEL_SIZES) * 2) / 2 : LABEL_SIZE,
    b: o.b === true, i: o.i === true, u: o.u === true, s: o.s === true,
    align: LABEL_ALIGNS.includes(o.align) ? o.align : LABEL_ALIGN,
    color: isColor(o.color) ? o.color.toLowerCase() : null,
    lh: fin(o.lh) ? Math.round(clampTo(o.lh, LABEL_LHS) * 100) / 100 : LABEL_LH,
    pad: fin(o.pad) ? Math.round(clampTo(o.pad, LABEL_PADS) * 10) / 10 : null,
    bgc: isColor(o.bgc) ? o.bgc.toLowerCase() : null,
    box: boxOfLabel(o.box),
  };
}
const textOf = (L, title) => (L.text != null && L.text.trim() !== "" ? L.text : labelText(title || "") || "View");
const padOf = (L) => (L.pad != null ? L.pad : L.size / 12);

export function parseLabel(text) {
  const src = labelText(text);
  const lines = [];
  let line = [], b = false, i = false;
  const push = (t, v = "") => {
    if (!t) return;
    const last = line[line.length - 1];
    if (last && last.b === b && last.i === i && last.v === v) last.t += t;
    else line.push({ t, b, i, v });
  };
  let k = 0;
  while (k < src.length) {
    const c = src[k];
    if (c === "\n") { lines.push(line); line = []; b = false; i = false; k++; continue; }
    if (c === "\\" && k + 1 < src.length && "_^*\\{}".includes(src[k + 1])) { push(src[k + 1]); k += 2; continue; }
    if (c === "*") { if (src[k + 1] === "*") { b = !b; k += 2; } else { i = !i; k++; } continue; }
    if (c === "_" || c === "^") {
      const r = scriptAt(src, k + 1, c === "^");
      if (r) { push(r.t, c === "_" ? "sub" : "sup"); k = r.end; continue; }
    }
    const cp = String.fromCodePoint(src.codePointAt(k));
    push(cp);
    k += cp.length;
  }
  lines.push(line);
  return lines;
}
function scriptAt(src, k, sup) {
  if (k >= src.length || src[k] === "\n" || /\s/.test(src[k])) return null;
  if (src[k] === "{") {
    let t = "", j = k + 1;
    for (; j < src.length && src[j] !== "}" && src[j] !== "\n"; j++) {
      if (src[j] === "\\" && j + 1 < src.length && "_^*\\{}".includes(src[j + 1])) { t += src[j + 1]; j++; } else t += src[j];
    }
    return j < src.length && src[j] === "}" ? { t, end: j + 1 } : null;
  }
  const m = (sup ? /^(?:[0-9]+[+\-−]?|[+\-−])/ : /^[0-9]+/).exec(src.slice(k));
  if (m) return { t: m[0], end: k + m[0].length };
  if (src[k] === "\\" || src[k] === "*" || src[k] === "_" || src[k] === "^") return null;
  const cp = String.fromCodePoint(src.codePointAt(k));
  return { t: cp, end: k + cp.length };
}
export const plainLines = (text) => parseLabel(text).map((l) => l.map((r) => r.t).join(""));

export function formulaMarkup(text) {
  const s = labelText(text);
  const end = (ch) => ch === undefined || /[\s,;.)\]]/.test(ch);
  let out = "", k = 0;
  while (k < s.length) {
    const c = s[k], prev = s[k - 1] ?? "";
    if (c === "\\") { out += s.slice(k, k + 2); k += 2; continue; }
    if (c === "_" || c === "^") {
      if (s[k + 1] === "{") { const e = s.indexOf("}", k + 2); if (e > 0) { out += s.slice(k, e + 1); k = e + 1; continue; } }
      const m = (c === "^" ? /^(?:[0-9]+[+\-−]?|[+\-−])/ : /^[0-9]+/).exec(s.slice(k + 1));
      if (m) { out += c + m[0]; k += 1 + m[0].length; continue; }
      out += c; k++; continue;
    }
    if (/[0-9]/.test(c) && /[\p{L})\]]/u.test(prev)) {
      const digits = /^[0-9]+/.exec(s.slice(k))[0], j = k + digits.length;
      if (prev === "]" && /[+\-−]/.test(s[j] ?? "") && end(s[j + 1])) { out += `^${digits}${s[j]}`; k = j + 1; continue; }
      out += `_${digits}`; k = j; continue;
    }
    if (/[+\-−]/.test(c) && /[\p{L}0-9)\]]/u.test(prev) && end(s[k + 1])) { out += `^${c}`; k++; continue; }
    out += c; k++;
  }
  return out;
}

export const familyCss = (font) => { const f = isFontName(font) ? font : LABEL_FONT; return `"${f}", ${f === "Segoe UI" ? "" : '"Segoe UI", '}Arial, sans-serif`; };
export const labelFontCss = (font, px, bold, italic) => `${italic ? "italic " : ""}${bold ? 700 : 400} ${px}px ${familyCss(font)}`;
export function estimateMeasure(font, text) {
  const px = +(/(\d+(?:\.\d+)?)px/.exec(String(font))?.[1] ?? 100);
  return { width: 0.55 * px * [...String(text)].length, ascent: 0.72 * px, descent: 0.21 * px };
}
const MEASURE_PX = 100;
export function measureLabel(label, measure = estimateMeasure, { title = "" } = {}) {
  const L = labelOf(label);
  const lines = parseLabel(textOf(L, title));
  const z = L.size, pad = padOf(L);
  const one = (font, t) => {
    let m = null;
    try { m = measure(font, t); } catch (_) { m = null; }
    const e = estimateMeasure(font, t);
    return { width: fin(m?.width) && m.width >= 0 ? m.width : e.width, ascent: fin(m?.ascent) ? m.ascent : e.ascent, descent: fin(m?.descent) ? m.descent : e.descent };
  };
  const per = lines.map((runs) => {
    if (!runs.length) return { adv: 0, asc: 0.7 * z, desc: 0.2 * z };
    let adv = 0, asc = 0, desc = 0;
    for (const r of runs) {
      const zz = r.v ? z * SCRIPT_K : z, shift = r.v === "sub" ? SUB_DY * z : r.v === "sup" ? SUP_DY * z : 0;
      const m = one(labelFontCss(L.font, MEASURE_PX, L.b !== r.b, L.i !== r.i), r.t);
      const k = zz / MEASURE_PX;
      adv += m.width * k;
      asc = Math.max(asc, m.ascent * k - shift);
      desc = Math.max(desc, m.descent * k + shift);
    }
    return { adv, asc, desc };
  });
  const n = per.length;
  const width = Math.max(...per.map((p) => p.adv)) + 2 * pad;
  const height = 2 * pad + per[0].asc + (n - 1) * L.lh * z + per[n - 1].desc;
  const cap = (x) => r2(Math.max(0.5, Math.min(LABEL_BOX_MAX, x)));
  return { width: cap(width), height: cap(height), asc: r2(Math.max(0, per[0].asc)), lines: per.map((p) => r2(p.adv)) };
}
const labelBoxOf = (L, title) => L.box || measureLabel(L, estimateMeasure, { title });

export function labelColor(label, bg) {
  const L = labelOf(label);
  if (L.color) return L.color;
  if (L.bgc) { const [r, g, b] = rgb(L.bgc); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? TONE_INK.grey[1] : TONE_INK.grey[0]; }
  return textColor("grey", bg, 100);
}
export const labelPresets = (bg) => TONES.map((t) => [t, TONE_NAMES[t], textColor(t, bg === "white" ? "white" : "dark", 100)]);

const f2 = (x) => String(Math.round(x * 100) / 100);
export function labelSvg(label, bg, { title = "", box = null } = {}) {
  const L = labelOf(label);
  const lines = parseLabel(textOf(L, title));
  const B = labelBoxOf(L, title);
  const z = L.size, pad = padOf(L);
  const fill = labelColor(L, bg);
  const kept = box && fin(box.width) && fin(box.height) && box.width >= B.width - 0.05 && box.height >= B.height - 0.05
    && (box.width - B.width > 0.3 || box.height - B.height > 0.3) ? { width: r2(box.width), height: r2(box.height) } : null;
  const W = B.width;
  const anchor = { left: "start", center: "middle", right: "end" }[L.align];
  const x = L.align === "left" ? pad : L.align === "right" ? W - pad : W / 2;
  let body = "";
  lines.forEach((runs, n) => {
    const y = pad + B.asc + n * L.lh * z;
    const adv = B.lines[n] ?? null;
    let cur = 0, spans = "";
    for (const r of runs) {
      const want = r.v === "sub" ? SUB_DY * z : r.v === "sup" ? SUP_DY * z : 0;
      const a = [];
      if (r.b) a.push(`font-weight="${L.b ? 400 : 700}"`);
      if (r.i) a.push(`font-style="${L.i ? "normal" : "italic"}"`);
      if (r.v) a.push(`font-size="${f2(z * SCRIPT_K)}"`);
      if (want !== cur) { a.push(`dy="${f2(want - cur)}"`); cur = want; }
      spans += a.length ? `<tspan ${a.join(" ")}>${escapeXml(r.t)}</tspan>` : escapeXml(r.t);
    }
    if (!runs.length) return;
    const fit = adv > 0 ? ` textLength="${f2(adv)}" lengthAdjust="spacingAndGlyphs"` : "";
    body += `<text x="${f2(x)}" y="${f2(y)}" text-anchor="${anchor}"${fit} xml:space="preserve" style="white-space:pre">${spans}</text>`;
    if ((L.u || L.s) && adv > 0) {
      const x0 = L.align === "left" ? pad : L.align === "right" ? W - pad - adv : (W - adv) / 2;
      const t = Math.max(0.06 * z, 0.1);
      if (L.u) body += `<rect x="${f2(x0)}" y="${f2(y + 0.1 * z)}" width="${f2(adv)}" height="${f2(t)}" fill="${fill}"/>`;
      if (L.s) body += `<rect x="${f2(x0)}" y="${f2(y - 0.3 * z)}" width="${f2(adv)}" height="${f2(t)}" fill="${fill}"/>`;
    }
  });
  const g = `<g font-family="${escapeXml(familyCss(L.font)).replace(/&quot;/g, "'")}" font-size="${f2(z)}" fill="${fill}" font-weight="${L.b ? 700 : 400}" font-style="${L.i ? "italic" : "normal"}"`;
  const off = kept ? ` transform="translate(${f2((kept.width - W) / 2)} ${f2((kept.height - B.height) / 2)})"` : "";
  return svg(`0 0 ${kept ? kept.width : W} ${kept ? kept.height : B.height}`, `${g}${off}>${body}</g>`);
}

export function labelNative(label, { title = "", bg = "dark" } = {}) {
  const L = labelOf(label);
  const lines = parseLabel(textOf(L, title));
  const runs = [];
  let text = "";
  lines.forEach((line, n) => {
    if (n) text += "\n";
    for (const r of line) {
      runs.push({ start: text.length, length: r.t.length, b: L.b !== r.b, i: L.i !== r.i, v: r.v });
      text += r.t;
    }
  });
  return {
    text, runs, font: L.font, size: L.size, bold: L.b, italic: L.i, underline: L.u, strike: L.s,
    align: { left: "Left", center: "Center", right: "Right" }[L.align], color: labelColor(L, bg),
    fill: L.bgc || (bg === "white" ? "#ffffff" : PAPER[0]), pad: r2(padOf(L)), lines: lines.length,
  };
}
