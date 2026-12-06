export const KEY_INDEX = "bv1.index";
export const KEY_VIEW = "bv1.view";
export const PIECE_CHARS = 1_000_000;
export const MAX_PIECES = 12;
export const LABEL_MODES = Object.freeze(["off", "heavy", "all"]);
export const SPIN_SPEEDS = Object.freeze([5, 10, 20]);
export const ROCK_SPANS = Object.freeze([15, 30, 45, 60]);
export const MEASURE_SIZES = Object.freeze(["s", "m", "l"]);
export const VIB_AMPS = Object.freeze([0.5, 1, 2]);
export const WINDOW_SIZES = Object.freeze([60, 80, 100]);
export const DEFAULT_WINDOW_SIZE = 80;
export const VIGNETTE_LOOKS = Object.freeze(["b", "logo", "view", "xyz", "label"]);
export const VIGNETTE_BGS = Object.freeze(["dark", "white"]);
export const VIGNETTE_SIZES = Object.freeze([2, 3, 4, 6, 8, 10, 12, 14, 18, 24]);
export const VIGNETTE_TONES = Object.freeze(["grey", "blue", "orange"]);
const OLD_TONES = Object.freeze({ pale: ["grey", 30], grey: ["grey", 60], strong: ["grey", 100], orange: ["orange", 100] });   // 1.1.5
export const pieceKey = (i) => `bv1.p.${i}`;

export class StorageError extends Error {
  constructor(code, message, extra = null) {
    super(message || code);
    this.name = "StorageError";
    this.code = code;
    if (extra) Object.assign(this, extra);
  }
}

export function splitPieces(text) {
  const out = [];
  for (let o = 0; o < text.length; o += PIECE_CHARS) out.push(text.slice(o, o + PIECE_CHARS));
  return out;
}

const isInt = (v) => Number.isInteger(v) && v >= 0;
const finiteList = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === "number" && Number.isFinite(v));
const errText = (e) => String(e?.message ?? e ?? "unknown error").slice(0, 200);

const points = (x) => typeof x === "number" && Number.isFinite(x) && x > 0 && x < 10000;
export function cleanVignette(v) {
  const o = v && typeof v === "object" ? v : {};
  const f = o.full && typeof o.full === "object" ? o.full : null;
  const out = {
    on: o.on === true,
    look: VIGNETTE_LOOKS.includes(o.look) ? o.look : "b",
    bg: VIGNETTE_BGS.includes(o.bg) ? o.bg : "dark",
    full: f && points(f.width) && points(f.height) ? { width: f.width, height: f.height } : null,
  };
  if (VIGNETTE_SIZES.includes(o.size) && o.size !== 4) out.size = o.size;
  const sat = Number.isFinite(o.sat) ? Math.max(0, Math.min(100, Math.round(o.sat))) : null;
  let tone = "grey", s = 30;
  if (OLD_TONES[o.tone] && sat == null) [tone, s] = OLD_TONES[o.tone];
  else if (VIGNETTE_TONES.includes(o.tone)) { tone = o.tone; s = sat ?? 30; } else if (OLD_TONES[o.tone]) { tone = OLD_TONES[o.tone][0]; s = sat; } else if (sat != null) s = sat;
  if (tone !== "grey") { out.tone = tone; out.sat = s; } else if (s !== 30) out.sat = s;
  const b = o.box && typeof o.box === "object" ? o.box : null;
  if (b && points(b.width) && points(b.height)) out.box = { width: b.width, height: b.height };
  const label = cleanLabel(o.label);
  if (label) out.label = label;
  return out;
}

export const LABEL_DEFAULTS = Object.freeze({ font: "Segoe UI", size: 12, align: "center", lh: 1.15 });
const FONT_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const num = (x) => typeof x === "number" && Number.isFinite(x);
export function cleanLabel(v) {
  if (!v || typeof v !== "object") return null;
  const out = {};
  if (typeof v.text === "string") {
    const t = v.text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
    out.text = t.split("\n").slice(0, 8).join("\n").slice(0, 500);
  }
  if (typeof v.font === "string" && FONT_RE.test(v.font) && v.font.trim() === v.font && v.font !== LABEL_DEFAULTS.font) out.font = v.font;
  if (num(v.size)) { const z = Math.round(Math.max(2, Math.min(96, v.size)) * 2) / 2; if (z !== LABEL_DEFAULTS.size) out.size = z; }
  for (const k of ["b", "i", "u", "s"]) if (v[k] === true) out[k] = true;
  if (v.align === "left" || v.align === "right") out.align = v.align;
  if (typeof v.color === "string" && COLOR_RE.test(v.color)) out.color = v.color.toLowerCase();
  if (num(v.lh)) { const l = Math.round(Math.max(1, Math.min(2, v.lh)) * 100) / 100; if (l !== LABEL_DEFAULTS.lh) out.lh = l; }
  if (num(v.pad)) out.pad = Math.round(Math.max(0, Math.min(10, v.pad)) * 10) / 10;
  if (typeof v.bgc === "string" && COLOR_RE.test(v.bgc)) out.bgc = v.bgc.toLowerCase();
  const b = v.box && typeof v.box === "object" ? v.box : null;
  const pt = (x) => num(x) && x > 0 && x <= 4000;
  if (b && pt(b.width) && pt(b.height) && num(b.asc) && b.asc >= 0 && b.asc <= b.height && Array.isArray(b.lines) && b.lines.length <= 8
    && b.lines.every((w) => num(w) && w >= 0 && w <= 4000)) out.box = { width: b.width, height: b.height, asc: b.asc, lines: b.lines.slice() };
  return Object.keys(out).length ? out : null;
}

export function cleanVib(v) {
  const o = v && typeof v === "object" ? v : {};
  return { ...(o.on === false && { on: false }), ...(VIB_AMPS.includes(o.amp) && o.amp !== 1 && { amp: o.amp }) };
}

export function cleanView(v) {
  if (!v || typeof v !== "object") return null;
  const c = v.camera;
  if (typeof v.scene !== "string" || !/^[0-9a-f]{8}$/.test(v.scene) || !c || typeof c !== "object") return null;
  if (!finiteList(c.rotation, 4) || !finiteList(c.center, 3) || !finiteList(c.pan, 2)) return null;
  if (!(typeof c.halfHeight === "number" && Number.isFinite(c.halfHeight) && c.halfHeight > 0)) return null;
  if (c.projection !== "orthographic" && c.projection !== "perspective") return null;
  if (!(typeof c.fov === "number" && Number.isFinite(c.fov) && c.fov > 0)) return null;
  if (!finiteList(v.view, 2) || !(v.view[0] > 0 && v.view[1] > 0)) return null;
  const spin = v.spin && typeof v.spin === "object" ? v.spin : {};
  const vib = cleanVib(v.vib);
  return {
    scene: v.scene,
    camera: { rotation: c.rotation.slice(), center: c.center.slice(), pan: c.pan.slice(), halfHeight: c.halfHeight, projection: c.projection, fov: c.fov },
    view: [v.view[0], v.view[1]],
    labels: LABEL_MODES.includes(v.labels) ? v.labels : "off",
    spin: {
      on: spin.on === true, speed: SPIN_SPEEDS.includes(spin.speed) ? spin.speed : 10,
      ...(spin.mode === "rock" && { mode: "rock" }), ...(ROCK_SPANS.includes(spin.span) && spin.span !== 30 && { span: spin.span }),
    },
    measureSize: MEASURE_SIZES.includes(v.measureSize) ? v.measureSize : "m",
    bar: v.bar !== false,
    windowSize: WINDOW_SIZES.includes(v.windowSize) ? v.windowSize : DEFAULT_WINDOW_SIZE,
    vignette: cleanVignette(v.vignette),
    ...(Object.keys(vib).length && { vib }),
  };
}

export function viewText(view) {
  const v = cleanView(view);
  return v ? JSON.stringify(v) : "";
}

export function createStorage({ bytesToBase64, base64ToBytes, crc32, maxFileBytes = 9_000_000, randomId = null, now = null } = {}) {
  const clock = now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const hex8 = (n) => (n >>> 0).toString(16).padStart(8, "0");

  function newId() {
    if (randomId) return String(randomId());
    let n;
    if (typeof crypto !== "undefined" && crypto.getRandomValues) n = crypto.getRandomValues(new Uint32Array(1))[0];
    else n = Math.floor(Math.random() * 4294967296);
    return hex8(n);
  }

  const getText = (settings, key) => {
    let v = null;
    try { v = settings.get(key); } catch (_) { v = null; }
    return typeof v === "string" ? v : null;
  };

  function parseIndex(raw) {
    let ix = null;
    try { ix = JSON.parse(raw); } catch (_) { return null; }
    if (!ix || typeof ix !== "object" || ix.v !== 1) return null;
    if (typeof ix.id !== "string" || !/^[0-9a-f]{8}$/.test(ix.id)) return null;
    if (typeof ix.crc32 !== "string" || !/^[0-9a-f]{8}$/.test(ix.crc32)) return null;
    if (!isInt(ix.pieces) || ix.pieces < 1 || ix.pieces > MAX_PIECES) return null;
    if (!isInt(ix.bytes) || ix.bytes < 1 || !isInt(ix.chars)) return null;
    if (ix.chars !== 4 * Math.ceil(ix.bytes / 3) || ix.pieces !== Math.ceil(ix.chars / PIECE_CHARS)) return null;
    return { v: 1, id: ix.id, pieces: ix.pieces, chars: ix.chars, bytes: ix.bytes, crc32: ix.crc32, title: typeof ix.title === "string" ? ix.title.slice(0, 120) : "" };
  }

  function readScene(settings) {
    let raw = null;
    try { raw = settings.get(KEY_INDEX); } catch (_) { raw = null; }
    if (raw == null || raw === "") return { empty: true };
    const ix = typeof raw === "string" ? parseIndex(raw) : null;
    if (!ix) return { error: "index" };
    const parts = [], missing = [];
    for (let i = 0; i < ix.pieces; i++) {
      const want = i < ix.pieces - 1 ? PIECE_CHARS : ix.chars - PIECE_CHARS * (ix.pieces - 1);
      const p = getText(settings, pieceKey(i));
      if (p == null || p.length !== want) missing.push(i);
      else parts.push(p);
    }
    if (missing.length) return { error: "damaged", missing, pieces: ix.pieces, id: ix.id };
    let bytes = null;
    try { bytes = base64ToBytes(parts.join("")); } catch (_) { bytes = null; }
    if (!bytes || bytes.length !== ix.bytes || hex8(crc32(bytes)) !== ix.crc32) return { error: "damaged", missing: [], pieces: ix.pieces, id: ix.id };
    return { bytes, id: ix.id, title: ix.title, index: ix };
  }

  function snapshot(settings) {
    const old = { index: null, view: null, pieces: [] };
    try { old.index = settings.get(KEY_INDEX) ?? null; } catch (_) { old.index = null; }
    try { old.view = settings.get(KEY_VIEW) ?? null; } catch (_) { old.view = null; }
    for (let i = 0; i < MAX_PIECES; i++) {
      let p = null;
      try { p = settings.get(pieceKey(i)) ?? null; } catch (_) { p = null; }
      old.pieces.push(p);
    }
    return old;
  }
  function clear(settings) {
    settings.remove(KEY_INDEX);
    settings.remove(KEY_VIEW);
    for (let i = 0; i < MAX_PIECES; i++) settings.remove(pieceKey(i));
  }
  function restore(settings, old) {
    clear(settings);
    old.pieces.forEach((p, i) => { if (p != null) settings.set(pieceKey(i), p); });
    if (old.index != null) settings.set(KEY_INDEX, old.index);
    if (old.view != null) settings.set(KEY_VIEW, old.view);
  }

  async function writeScene(settings, input, { title = "", id = null } = {}) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!bytes.length) throw new StorageError("empty", "There is nothing to store");
    if (bytes.length > maxFileBytes) {
      throw new StorageError("too-large", `The file is ${(bytes.length / 1e6).toFixed(1)} MB (limit ${maxFileBytes / 1e6} MB)`, { bytes: bytes.length, limit: maxFileBytes });
    }
    const text = bytesToBase64(bytes);
    const pieces = splitPieces(text);
    if (pieces.length > MAX_PIECES) throw new StorageError("too-large", "The file is too large for one slide", { bytes: bytes.length, limit: maxFileBytes });
    const index = { v: 1, id: id || newId(), pieces: pieces.length, chars: text.length, bytes: bytes.length, crc32: hex8(crc32(bytes)), title: String(title ?? "").slice(0, 120) };
    const old = snapshot(settings);
    const t0 = clock();
    clear(settings);
    pieces.forEach((p, i) => settings.set(pieceKey(i), p));
    settings.set(KEY_INDEX, JSON.stringify(index));
    try {
      await settings.save();
    } catch (e) {
      let restored = true;
      try { restore(settings, old); await settings.save(); } catch (_) { restored = false; }
      return { ok: false, reason: "save", error: errText(e), restored };
    }
    const ms = clock() - t0;
    let verified = null;
    if (typeof settings.refresh === "function") {
      let fresh = false;
      try { fresh = (await settings.refresh()) === true; } catch (_) { fresh = false; }
      if (fresh) {
        const back = readScene(settings);
        verified = !!back.bytes && back.id === index.id && back.bytes.length === bytes.length && back.index.crc32 === index.crc32;
        if (!verified) {
          const what = back.empty ? "nothing was kept" : back.error === "damaged" && back.missing?.length
            ? `piece ${back.missing[0] + 1} of ${back.pieces} is missing` : "the copy read back differs";
          return { ok: false, reason: "check", error: what, id: index.id };
        }
      }
    }
    return { ok: true, id: index.id, pieces: index.pieces, chars: index.chars, bytes: index.bytes, verified, ms };
  }

  async function removeScene(settings) {
    const old = snapshot(settings);
    clear(settings);
    try {
      await settings.save();
    } catch (e) {
      try { restore(settings, old); await settings.save(); } catch (_) { /* the old values stay in memory */ }
      return { ok: false, error: errText(e) };
    }
    return { ok: true };
  }

  function readView(settings, id) {
    const raw = getText(settings, KEY_VIEW);
    if (!raw) return null;
    let v = null;
    try { v = cleanView(JSON.parse(raw)); } catch (_) { v = null; }
    return v && v.scene === id ? v : null;
  }

  async function writeView(settings, view) {
    const text = viewText(view);
    if (!text) return { ok: false, error: "not a view", ms: 0 };
    const t0 = clock();
    settings.set(KEY_VIEW, text);
    try {
      await settings.save();
    } catch (e) {
      return { ok: false, error: errText(e), ms: clock() - t0 };
    }
    return { ok: true, ms: clock() - t0 };
  }

  function stats(settings) {
    let pieces = 0, chars = 0;
    for (let i = 0; i < MAX_PIECES; i++) {
      const p = getText(settings, pieceKey(i));
      if (p != null) { pieces++; chars += p.length; }
    }
    return { index: getText(settings, KEY_INDEX) != null, pieces, chars, view: getText(settings, KEY_VIEW) != null };
  }

  return { readScene, writeScene, removeScene, readView, writeView, stats, newId };
}
