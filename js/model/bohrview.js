export const FORMAT = "bohrview";
export const VERSION = 4;
export const EXT = "bohrview";
export const LIMITS = Object.freeze({
  maxFileBytes: 9_000_000,       // 12 stored pieces of 1 MB of base64 in the slide
  maxAtoms: 100_000,
  maxTriangles: 4_000_000,
  maxJsonBytes: 96_000_000,      // decompressed text (a 9 MB file is about 20–30 MB of JSON)
  maxTitle: 120,
  maxText: 200,
  maxLabel: 40,
  plainArray: 64,
});

export class BohrviewError extends Error {
  constructor(code, message, extra = null) {
    super(message || code);
    this.name = "BohrviewError";
    this.code = code;
    if (extra) Object.assign(this, extra);
  }
}
const damaged = (msg) => new BohrviewError("damaged", msg);

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_CODE = new Uint8Array(64);
const B64_REV = new Int8Array(128).fill(-1);
for (let i = 0; i < 64; i++) { B64_CODE[i] = B64.charCodeAt(i); B64_REV[B64.charCodeAt(i)] = i; }

function asciiText(codes) {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(codes);
  let s = "";
  for (let i = 0; i < codes.length; i += 8192) s += String.fromCharCode.apply(null, codes.subarray(i, i + 8192));
  return s;
}

export function bytesToBase64(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const n = src.length;
  const out = new Uint8Array(4 * Math.ceil(n / 3));
  let o = 0, i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
    out[o++] = B64_CODE[v >> 18]; out[o++] = B64_CODE[(v >> 12) & 63]; out[o++] = B64_CODE[(v >> 6) & 63]; out[o++] = B64_CODE[v & 63];
  }
  if (n - i === 1) {
    const v = src[i] << 16;
    out[o++] = B64_CODE[v >> 18]; out[o++] = B64_CODE[(v >> 12) & 63]; out[o++] = 61; out[o++] = 61;
  } else if (n - i === 2) {
    const v = (src[i] << 16) | (src[i + 1] << 8);
    out[o++] = B64_CODE[v >> 18]; out[o++] = B64_CODE[(v >> 12) & 63]; out[o++] = B64_CODE[(v >> 6) & 63]; out[o++] = 61;
  }
  return asciiText(out);
}

export function base64ToBytes(text) {
  if (typeof text !== "string") throw damaged("base64: not a text");
  const L = text.length;
  if (L % 4 !== 0) throw damaged("base64: the length is not a multiple of 4");
  if (!L) return new Uint8Array(0);
  const pad = text.charCodeAt(L - 1) === 61 ? (text.charCodeAt(L - 2) === 61 ? 2 : 1) : 0;
  const out = new Uint8Array((L / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < L; i += 4) {
    const last = i + 4 === L;
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const c = text.charCodeAt(i + k);
      let q = c < 128 ? B64_REV[c] : -1;
      if (q < 0) {
        if (c === 61 && last && k >= 4 - pad) q = 0;
        else throw damaged("base64: unexpected character");
      }
      v = (v << 6) | q;
    }
    if (!last || pad === 0) { out[o++] = (v >> 16) & 255; out[o++] = (v >> 8) & 255; out[o++] = v & 255; }
    else if (pad === 1) { out[o++] = (v >> 16) & 255; out[o++] = (v >> 8) & 255; }
    else out[o++] = (v >> 16) & 255;
  }
  return out;
}

let CRC_TABLE = null;
export function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let c = 0xffffffff;
  for (let i = 0; i < src.length; i++) c = CRC_TABLE[(c ^ src[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const RAW = { u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array };
const INT_RANGE = { u8: [0, 255], u16: [0, 65535], u32: [0, 4294967295], i32: [-2147483648, 2147483647] };

const isTyped = (a) => ArrayBuffer.isView(a) && !(a instanceof DataView);
const isList = (a) => Array.isArray(a) || isTyped(a);

function swapped(bytes, size) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += size) for (let k = 0; k < size; k++) out[i + k] = bytes[i + size - 1 - k];
  return out;
}
function leBytes(ta) {
  const b = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);
  return LITTLE || ta.BYTES_PER_ELEMENT === 1 ? b : swapped(b, ta.BYTES_PER_ELEMENT);
}
function fromLe(bytes, C) {
  const size = C.BYTES_PER_ELEMENT;
  const b = LITTLE || size === 1 ? bytes.slice() : swapped(bytes, size);
  return new C(b.buffer, 0, b.length / size);
}

export function encArray(typed, t, opts = {}) {
  if (!isList(typed)) throw new TypeError("encArray: an array or a typed array is expected");
  if (RAW[t]) {
    const C = RAW[t];
    const a = typed instanceof C ? typed : C.from(typed);
    return { t, n: a.length, b: bytesToBase64(leBytes(a)) };
  }
  if (t === "q16") {
    const d = Math.max(1, opts.d | 0 || 3);
    const n = Math.floor(typed.length / d);
    const given = Array.isArray(opts.min) && Array.isArray(opts.max) && opts.min.length === d && opts.max.length === d;
    const min = new Array(d).fill(0), max = new Array(d).fill(0);
    if (given) {
      for (let c = 0; c < d; c++) { min[c] = Math.min(+opts.min[c], +opts.max[c]); max[c] = Math.max(+opts.min[c], +opts.max[c]); }
    } else if (n) {
      min.fill(Infinity); max.fill(-Infinity);
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < d; c++) {
          const v = +typed[i * d + c];
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
      for (let c = 0; c < d; c++) if (!(min[c] <= max[c])) { min[c] = 0; max[c] = 0; }
    }
    const q = new Uint16Array(n * d);
    for (let c = 0; c < d; c++) {
      const lo = min[c], span = max[c] - min[c];
      const k = span > 0 ? 65535 / span : 0;
      for (let i = 0; i < n; i++) {
        const x = Math.round((+typed[i * d + c] - lo) * k);
        q[i * d + c] = x > 0 ? (x < 65535 ? x : 65535) : 0;     // clamped; a non-finite value is stored as the lower bound
      }
    }
    return { t, n, b: bytesToBase64(leBytes(q)), d, min, max };
  }
  if (t === "oct16") {
    const n = Math.floor(typed.length / 3);
    const q = new Int16Array(2 * n);
    for (let i = 0; i < n; i++) {
      const x = +typed[3 * i], y = +typed[3 * i + 1], z = +typed[3 * i + 2];
      const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z);
      if (!(l1 > 0) || !Number.isFinite(l1)) continue;         // zero / non-finite: (0, 0) = +z
      let u = x / l1, v = y / l1;
      if (z < 0) {
        const ou = u;
        u = (1 - Math.abs(v)) * (ou >= 0 ? 1 : -1);
        v = (1 - Math.abs(ou)) * (v >= 0 ? 1 : -1);
      }
      q[2 * i] = Math.round(u * 32767);
      q[2 * i + 1] = Math.round(v * 32767);
    }
    return { t, n, b: bytesToBase64(leBytes(q)) };
  }
  if (t === "du32") {
    const n = typed.length;
    const q = new Int32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) { const v = typed[i] >>> 0; q[i] = (v - prev) | 0; prev = v; }
    return { t, n, b: bytesToBase64(leBytes(q)) };
  }
  throw new TypeError(`encArray: unknown type "${t}"`);
}

const A_KEYS = new Set(["t", "n", "b", "d", "min", "max"]);
const finiteList = (a, len) => Array.isArray(a) && a.length === len && a.every((v) => typeof v === "number" && Number.isFinite(v));

export function decArray(A, as = null) {
  if (Array.isArray(A)) {
    if (A.length > LIMITS.plainArray) throw damaged(`a plain array holds more than ${LIMITS.plainArray} values`);
    if (!A.every((v) => typeof v === "number")) throw damaged("a plain array holds something else than numbers");
    return convert(Float64Array.from(A), as);
  }
  if (!A || typeof A !== "object" || isTyped(A)) throw damaged("an array value is expected");
  for (const k of Object.keys(A)) if (!A_KEYS.has(k)) throw damaged(`array value: unknown key "${k}"`);
  const { t, n, b } = A;
  if (!Number.isInteger(n) || n < 0 || n > 0x7fffffff) throw damaged("array value: bad count");
  if (typeof b !== "string") throw damaged("array value: no data");
  const d = t === "q16" ? A.d : 1;
  if (t === "q16" && (!Number.isInteger(d) || d < 1 || d > 16)) throw damaged("q16: bad component count");
  const per = RAW[t] ? RAW[t].BYTES_PER_ELEMENT : t === "q16" ? 2 * d : t === "oct16" || t === "du32" ? 4 : 0;
  if (!per) throw damaged(`array value: unknown type "${t}"`);
  if (b.length !== 4 * Math.ceil((n * per) / 3)) throw damaged(`${t}: the data do not hold ${n} elements`);
  const bytes = base64ToBytes(b);
  if (bytes.length !== n * per) throw damaged(`${t}: the data do not hold ${n} elements`);
  let out;
  if (RAW[t]) out = fromLe(bytes, RAW[t]);
  else if (t === "q16") {
    if (!finiteList(A.min, d) || !finiteList(A.max, d)) throw damaged("q16: bad bounds");
    const q = fromLe(bytes, Uint16Array);
    out = new Float32Array(n * d);
    for (let c = 0; c < d; c++) {
      const lo = A.min[c], k = (A.max[c] - A.min[c]) / 65535;
      for (let i = 0; i < n; i++) out[i * d + c] = lo + q[i * d + c] * k;
    }
  } else if (t === "oct16") {
    const q = fromLe(bytes, Int16Array);
    out = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const u = Math.max(-1, q[2 * i] / 32767), v = Math.max(-1, q[2 * i + 1] / 32767);
      const z = 1 - Math.abs(u) - Math.abs(v);
      const s = Math.max(-z, 0);
      const x = u + (u >= 0 ? -s : s), y = v + (v >= 0 ? -s : s);
      const l = Math.hypot(x, y, z) || 1;
      out[3 * i] = x / l; out[3 * i + 1] = y / l; out[3 * i + 2] = z / l;
    }
  } else {
    const q = fromLe(bytes, Int32Array);
    out = new Uint32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) { prev = (prev + q[i]) >>> 0; out[i] = prev; }
  }
  return convert(out, as);
}

function convert(a, as) {
  const C = as ? RAW[as] : null;
  if (!C || a instanceof C) return a;
  const r = INT_RANGE[as];
  if (r) {
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (!Number.isInteger(v) || v < r[0] || v > r[1]) throw damaged(`a value does not fit the type ${as}`);
    }
  }
  return C.from(a);
}

const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAME_RE = /^[A-Za-z]{1,3}[0-9]{1,7}$/;
const GENERATOR_RE = /^Bohrrito [0-9A-Za-z.+-]{1,24}$/;
const IDENT_RE = /^[A-Za-z0-9-]{1,24}$/;
const STYLE_KEY_RE = /^[A-Za-z0-9]{1,24}$/;
const STYLE_STR_RE = /^[#A-Za-z0-9 ,.'"()%+-]*$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const LABEL_BAD_RE = /[\u0000-\u001f\u007f/\\:@]/;
const IRREP_RE = /^[A-Za-z0-9'"_+-]{1,12}$/;
const STYLE_DEPTH = 4, STYLE_STR = 80, STYLE_ITEMS = 512;

const obj = (fields) => ({
  k: "obj",
  fields: Object.entries(fields).map(([key, spec]) => (key.endsWith("?") ? { key: key.slice(0, -1), spec, optional: true } : { key, spec, optional: false })),
});
const arr = (t, o = {}) => ({ k: "arr", t, ...o });
const list = (of, max = Infinity, min = 0) => ({ k: "list", of, max, min });
const num = (min = -Infinity, max = Infinity, o = {}) => ({ k: "num", min, max, ...o });
const int = (min = 0, max = Number.MAX_SAFE_INTEGER) => ({ k: "num", min, max, int: true });
const nums = (n, min = -Infinity, max = Infinity, o = {}) => ({ k: "nums", n, min, max, ...o });
const en = (...v) => ({ k: "enum", v });
const str = (re, max) => ({ k: "str", re, max });
const text = (max) => ({ k: "text", max });
const nullable = (of) => ({ k: "nullable", of });
const BOOL = { k: "bool" };
const COLOR = str(COLOR_RE, 9);
const STYLE = { k: "style" };
const RAMP = { k: "ramp" };
const LABEL = { k: "label" };
const ROW = { k: "row" };
const COLOR4 = nums(4, 0, 1);

const OUTLINE = nullable(obj({ color: COLOR, scale: num(0) }));
const PATH_LOOK = obj({
  mode: en("tube", "line", "none"),
  radius: num(0), weakRadius: num(0), lineWidth: num(0), weakLineWidth: num(0),
  lit: BOOL, specular: num(), shininess: num(),
  outline: OUTLINE,
  weak: obj({ style: en("solid", "dashed", "dotted"), on: num(0), off: num(0), "unit?": num(0) }),
  lineDash: nullable(nums(2, 0)),
  "reason?": { k: "styleStr" }, "representation?": str(IDENT_RE, 24), "shading?": str(IDENT_RE, 24),
  "shade?": en("flat", "lit", "gradient"), "post?": BOOL, "colorMode?": en("split", "uniform"),
  "color?": nullable(COLOR), "lighten?": num(0, 1),
});
const MATERIAL = obj({
  alphaFace: num(0, 1), alphaRim: num(0, 1), rimPow: num(0.1, 64), outline: num(0, 1), bands: int(0, 64), wrap: num(0, 4),
  specTint: num(0, 1), glow: num(0, 4), spec: num(0, 16), shine: num(1, 4096), spec2: num(0, 16), specAdd: num(0, 1),
  diffuse: num(0, 4), ambient: num(0, 4),
});
const MESH = obj({
  role: en("surface", "weak", "other"),
  positions: arr("q16", { d: 3 }), "normals?": arr("oct16"), "indices?": arr("du32"), "colors?": arr("u8"),
  color: COLOR4, opacity: num(0, 1), wireframe: BOOL, doubleSided: BOOL, flipNormals: BOOL,
  lit: BOOL, specular: num(), shininess: num(),
  "scalars?": arr("q16", { d: 1, range: "scalarRange" }), "scalarRange?": nums(2), "ramp?": RAMP, "rampPos?": nums(5, 0, 1),
  "material?": MATERIAL,
});
const LINE = obj({
  "positions?": arr("f32"), "atoms?": arr("u32"), "colors?": arr("u8"), color: COLOR4, width: num(0),
  dash: nums(2, 0), onTop: BOOL, fog: BOOL,
});
const VECTOR = obj({
  "origins?": arr("f32"), "atoms?": arr("u32"), vectors: arr("f32"), "colors?": arr("u8"), color: COLOR4,
  radius: num(0), headScale: num(0), scale: num(), minLength: num(0), anchor: en("start", "center"),
});
const TEXT = obj({
  "positions?": arr("f32"), "atoms?": arr("u32"), texts: list(LABEL, 4096, 1), "colors?": list(COLOR, 4096),
  color: COLOR, size: num(4, 96), bold: BOOL, dx: num(-500, 500), dy: num(-500, 500), halo: nullable(COLOR), stack: BOOL,
  "align?": en("left", "center"),
});
const CLIP = obj({ normal: nums(3, -1e6, 1e6), offset: num(-1e6, 1e6), vdw: BOOL, meshes: list(int(0, 1e6), 4096) });
const TOPOLOGY = obj({
  look: obj({
    tone: en("light", "dark"), labels: en("none", "numbers", "kind"), showAtoms: BOOL,
    cps: obj({ lit: BOOL, specular: num(), shininess: num(), outline: OUTLINE }),
    path: PATH_LOOK,
  }),
  pathLooks: list(PATH_LOOK, 255, 1),
  cps: obj({ index: arr("u32"), kind: arr("u8"), pos: arr("f32"), r: arr("f32"), color: list(COLOR), label: list(LABEL) }),
  paths: obj({
    bcp: arr("u32"), weak: arr("u8"), split: arr("i32"), count: arr("u32"), pts: arr("q16", { d: 3 }),
    lookA: arr("u8"), lookB: arr("u8"), colorA: list(COLOR), colorB: list(COLOR),
  }),
  sheets: list(obj({
    cp: int(), badge: text(LIMITS.maxText), title: text(LIMITS.maxText), subtitle: text(LIMITS.maxText), weak: BOOL,
    groups: list(obj({ title: text(LIMITS.maxText), "note?": text(LIMITS.maxText), rows: list(ROW, 1024) }), 256),
  })),
});
const SCENE = obj({
  format: en(FORMAT), version: int(1, VERSION), generator: str(GENERATOR_RE, 40), title: text(LIMITS.maxTitle),
  structure: obj({
    n: int(0), Z: arr("u8"), pos: arr("f32"), bonds: arr("idx"), orders: arr("u8"), names: list(str(NAME_RE, 10)),
    "ghost?": arr("u8"), "cell?": nums(9), "cellCounts?": nums(3, 1, 1000, { int: true }),
    "adp?": arr("f32", { nan: true }), "uiso?": arr("f32", { nan: true }), "adpNpd?": arr("u8"),
  }),
  display: obj({
    style: STYLE, "hidden?": arr("u8"), "atomColors?": arr("u8"), "atomAlpha?": arr("u8"), "atomRadii?": arr("f32"),
    "mixed?": obj({ styles: list(STYLE, 255, 1), assign: arr("u8") }),
    "bondColors?": arr("u8"), "bondRadii?": arr("f32"),
    "vdw?": obj({ scale: num(0), opacity: num(0, 1), color: nullable(COLOR), table: en("elements", "xyzrender", "alvarez", "bondi", "rahm", "charry"),
      "look?": en("bubbles", "flat") }),
    "periodicBonds?": en("hide", "show"),
  }),
  camera: obj({
    state: obj({
      rotation: nums(4), center: nums(3), pan: nums(2), halfHeight: num(0, Infinity, { positive: true }),
      projection: en("orthographic", "perspective"), fov: num(1, 179),
    }),
    view: nums(2, 1),
  }),
  meshes: list(MESH), lines: list(LINE), vectors: list(VECTOR),
  "topology?": TOPOLOGY,
  "colorbar?": obj({ range: nums(2), ramp: RAMP, rampPos: nums(5, 0, 1), unit: { k: "styleStr", max: 16 } }),
  "vibration?": obj({
    index: int(1, 1_000_000), freq: num(-1e6, 1e6), "irrep?": str(IRREP_RE, 12), "ir?": num(0), d: arr("f32"),
    amplitude: num(0.01, 2), period: num(200, 20000),
  }),
  "texts?": list(TEXT, 256),
  "clip?": list(CLIP, 6),
});

const MEM = { u8: Uint8Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, idx: Uint32Array, q16: Float32Array, oct16: Float32Array, du32: Uint32Array };
const MEM_AS = { u8: "u8", u32: "u32", i32: "i32", f32: "f32", idx: "u32", q16: "f32", oct16: "f32", du32: "u32" };
const isPlain = (v) => {
  if (!v || typeof v !== "object" || Array.isArray(v) || isTyped(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const absent = (v, spec) => v === undefined || (v === null && spec.k !== "nullable");

function checker() {
  const list_ = [];
  let more = 0;
  return {
    list: list_,
    add(path, msg) { if (list_.length < 50) list_.push(`${path}: ${msg}`); else more++; },
    done() { if (more) list_.push(`… and ${more} more`); return list_; },
  };
}

function checkStyleString(v, path, P, max = STYLE_STR) {
  if (typeof v !== "string") { P.add(path, "a text is expected"); return; }
  if (v.length > max) P.add(path, `text longer than ${max} characters`);
  else if (!STYLE_STR_RE.test(v)) P.add(path, "text with a character that is not allowed here");
}

function checkStyle(st, path, P) {
  if (!isPlain(st)) { P.add(path, "a style object is expected"); return; }
  let items = 0;
  const walk = (o, p, depth) => {
    for (const [key, v] of Object.entries(o)) {
      const q = `${p}.${key}`;
      if (++items > 4096) { if (items === 4097) P.add(path, "too many style values"); return; }
      if (!STYLE_KEY_RE.test(key)) { P.add(p, "style key that is not allowed"); continue; }
      if (v === null || typeof v === "boolean") continue;
      if (typeof v === "number") { if (!Number.isFinite(v)) P.add(q, "not a finite number"); continue; }
      if (typeof v === "string") { checkStyleString(v, q, P); continue; }
      if (Array.isArray(v)) {
        if (v.length > STYLE_ITEMS) P.add(q, "list too long");
        else if (!v.every((x) => (typeof x === "number" && Number.isFinite(x)) || (typeof x === "string" && COLOR_RE.test(x)))) P.add(q, "a list of numbers or colours is expected");
        continue;
      }
      if (isPlain(v)) {
        if (depth + 1 > STYLE_DEPTH) P.add(q, `style nested deeper than ${STYLE_DEPTH} levels`);
        else if (Object.keys(v).length > STYLE_ITEMS) P.add(q, "too many keys");
        else walk(v, q, depth + 1);
        continue;
      }
      P.add(q, "value of a kind that is not allowed in a style");
    }
  };
  if (Object.keys(st).length > STYLE_ITEMS) { P.add(path, "too many keys"); return; }
  walk(st, path, 1);
  if ("name" in st && st.name !== "exported") P.add(`${path}.name`, 'the name of an exported style must be "exported"');
}

function checkNumber(spec, v, path, P) {
  if (typeof v !== "number" || !Number.isFinite(v)) { P.add(path, "a finite number is expected"); return; }
  if (spec.int && !Number.isInteger(v)) P.add(path, "a whole number is expected");
  else if (v < spec.min || v > spec.max || (spec.positive && !(v > 0))) P.add(path, "number out of range");
}

function checkArr(spec, v, path, P) {
  if (!isList(v)) { P.add(path, "an array is expected"); return; }
  const C = MEM[spec.t];
  const r = INT_RANGE[MEM_AS[spec.t]];
  if (r) {
    if (v instanceof C) return;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (!Number.isInteger(x) || x < r[0] || x > r[1]) { P.add(path, `value ${i} does not fit the type`); return; }
    }
    return;
  }
  if (spec.nan) {
    if (!isTyped(v) && !v.every((x) => typeof x === "number")) P.add(path, "numbers are expected");
    return;
  }
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "number" || !Number.isFinite(v[i])) { P.add(path, `value ${i} is not a finite number`); return; }
  }
}

function checkNode(spec, v, path, P) {
  switch (spec.k) {
    case "obj": {
      if (!isPlain(v)) { P.add(path, "an object is expected"); return; }
      const known = new Set();
      for (const f of spec.fields) {
        known.add(f.key);
        const x = v[f.key];
        if (absent(x, f.spec)) { if (!f.optional) P.add(`${path}.${f.key}`, "missing"); continue; }
        checkNode(f.spec, x, `${path}.${f.key}`, P);
      }
      for (const key of Object.keys(v)) if (!known.has(key) && v[key] !== undefined) P.add(`${path}.${STYLE_KEY_RE.test(key) ? key : "?"}`, "unknown key");
      return;
    }
    case "list": {
      if (!Array.isArray(v)) { P.add(path, "a list is expected"); return; }
      if (v.length > spec.max || v.length < spec.min) { P.add(path, "list of a length that is not allowed"); return; }
      for (let i = 0; i < v.length; i++) checkNode(spec.of, v[i], `${path}[${i}]`, P);
      return;
    }
    case "arr": checkArr(spec, v, path, P); return;
    case "num": checkNumber(spec, v, path, P); return;
    case "nums": {
      if (!isList(v) || v.length !== spec.n) { P.add(path, `${spec.n} numbers are expected`); return; }
      for (let i = 0; i < spec.n; i++) checkNumber(spec, v[i], `${path}[${i}]`, P);
      return;
    }
    case "bool": if (typeof v !== "boolean") P.add(path, "true or false is expected"); return;
    case "enum": if (!spec.v.includes(v)) P.add(path, "value that is not allowed"); return;
    case "str":
      if (typeof v !== "string" || v.length > spec.max || !spec.re.test(v)) P.add(path, "text of a form that is not allowed");
      return;
    case "text":
      if (typeof v !== "string") P.add(path, "a text is expected");
      else if (v.length > spec.max) P.add(path, `text longer than ${spec.max} characters`);
      else if (CONTROL_RE.test(v)) P.add(path, "text with a control character");
      return;
    case "label":
      if (typeof v !== "string" || v.length > LIMITS.maxLabel || LABEL_BAD_RE.test(v)) P.add(path, "label of a form that is not allowed");
      return;
    case "styleStr": checkStyleString(v, path, P, spec.max ?? STYLE_STR); return;
    case "row":
      if (!Array.isArray(v) || v.length !== 3) { P.add(path, "a row [label, value, unit] is expected"); return; }
      for (let i = 0; i < 3; i++) checkNode(text(LIMITS.maxText), v[i], `${path}[${i}]`, P);
      return;
    case "ramp":
      if (!Array.isArray(v) || v.length !== 5) { P.add(path, "5 colour stops are expected"); return; }
      for (let i = 0; i < 5; i++) checkNode(nums(3, 0, 1), v[i], `${path}[${i}]`, P);
      return;
    case "style": checkStyle(v, path, P); return;
    case "nullable": if (v !== null) checkNode(spec.of, v, path, P); return;
    default: P.add(path, "internal: unknown schema node");
  }
}

const len = (a) => (isList(a) ? a.length : -1);
const has = (a) => a !== undefined && a !== null;

function checkIndices(a, limit, path, P, what) {
  if (!isList(a)) return;
  for (let i = 0; i < a.length; i++) if (!(a[i] < limit)) { P.add(path, `value ${i} is not ${what}`); return; }
}

function trianglesOf(m) {
  if (!m || !isList(m.positions)) return 0;
  return has(m.indices) && isList(m.indices) ? Math.floor(m.indices.length / 3) : Math.floor(m.positions.length / 9);
}

function checkConsistency(s, P) {
  const st = s.structure, n = st.n;
  const want = (a, k, path, what) => { if (has(a) && len(a) !== k) P.add(path, `${k} values are expected (${what}), found ${len(a)}`); };
  if (n > LIMITS.maxAtoms) P.add("structure.n", `more than ${LIMITS.maxAtoms} atoms`);
  want(st.Z, n, "structure.Z", "n");
  want(st.pos, 3 * n, "structure.pos", "3 n");
  const m = len(st.bonds) >> 1;
  if (len(st.bonds) % 2) P.add("structure.bonds", "an even number of values is expected");
  checkIndices(st.bonds, n, "structure.bonds", P, "an atom of the structure");
  want(st.orders, m, "structure.orders", "one per bond");
  if (isList(st.orders)) for (let i = 0; i < st.orders.length; i++) if (st.orders[i] > 6) { P.add("structure.orders", "bond order code above 6"); break; }
  want(st.names, n, "structure.names", "n");
  want(st.ghost, n, "structure.ghost", "n");
  want(st.adp, 6 * n, "structure.adp", "6 n");
  want(st.uiso, n, "structure.uiso", "n");
  want(st.adpNpd, n, "structure.adpNpd", "n");
  const d = s.display;
  want(d.hidden, n, "display.hidden", "n");
  want(d.atomColors, 4 * n, "display.atomColors", "4 n");
  want(d.atomAlpha, 4 * n, "display.atomAlpha", "4 n");
  want(d.atomRadii, n, "display.atomRadii", "n");
  if (has(d.mixed)) {
    want(d.mixed.assign, n, "display.mixed.assign", "n");
    checkIndices(d.mixed.assign, d.mixed.styles.length + 1, "display.mixed.assign", P, "a style of the list");
  }
  want(d.bondColors, 4 * m, "display.bondColors", "4 per bond");
  want(d.bondRadii, m, "display.bondRadii", "one per bond");
  if (!(s.camera.view[0] > 0 && s.camera.view[1] > 0)) P.add("camera.view", "a size is expected");

  let triangles = 0;
  s.meshes.forEach((me, i) => {
    const p = `meshes[${i}]`;
    const np = len(me.positions);
    if (np % 3) P.add(`${p}.positions`, "3 values per vertex are expected");
    const v = Math.floor(np / 3);
    want(me.normals, 3 * v, `${p}.normals`, "3 per vertex");
    want(me.colors, 4 * v, `${p}.colors`, "4 per vertex");
    if (has(me.indices)) {
      if (len(me.indices) % 3) P.add(`${p}.indices`, "3 values per triangle are expected");
      checkIndices(me.indices, v, `${p}.indices`, P, "a vertex of the mesh");
    } else if (np % 9) P.add(`${p}.positions`, "without indices, 3 vertices per triangle are expected");
    if (has(me.scalars)) {
      want(me.scalars, v, `${p}.scalars`, "one per vertex");
      if (!has(me.scalarRange)) P.add(`${p}.scalarRange`, "missing (the mesh has scalars)");
    }
    if (has(me.rampPos) && isList(me.rampPos)) {
      const r = me.rampPos;
      if (r[0] !== 0 || r[4] !== 1 || [1, 2, 3, 4].some((k) => r[k] < r[k - 1])) P.add(`${p}.rampPos`, "5 increasing positions from 0 to 1 are expected");
    }
    triangles += trianglesOf(me);
  });
  if (triangles > LIMITS.maxTriangles) P.add("meshes", `more than ${LIMITS.maxTriangles} triangles`);

  s.lines.forEach((l, i) => {
    const p = `lines[${i}]`;
    if (has(l.positions) === has(l.atoms)) { P.add(p, "either positions or atoms is expected"); return; }
    let k;
    if (has(l.positions)) { if (len(l.positions) % 6) P.add(`${p}.positions`, "6 values per segment are expected"); k = Math.floor(len(l.positions) / 6); }
    else { if (len(l.atoms) % 2) P.add(`${p}.atoms`, "2 atoms per segment are expected"); k = len(l.atoms) >> 1; checkIndices(l.atoms, n, `${p}.atoms`, P, "an atom of the structure"); }
    want(l.colors, 4 * k, `${p}.colors`, "4 per segment");
  });
  s.vectors.forEach((ve, i) => {
    const p = `vectors[${i}]`;
    if (len(ve.vectors) % 3) P.add(`${p}.vectors`, "3 values per arrow are expected");
    const k = Math.floor(len(ve.vectors) / 3);
    if (has(ve.origins) === has(ve.atoms)) { P.add(p, "either origins or atoms is expected"); return; }
    want(ve.origins, 3 * k, `${p}.origins`, "3 per arrow");
    want(ve.atoms, k, `${p}.atoms`, "one per arrow");
    checkIndices(ve.atoms, n, `${p}.atoms`, P, "an atom of the structure");
    want(ve.colors, 4 * k, `${p}.colors`, "4 per arrow");
  });

  const t = s.topology;
  if (has(t)) {
    const c = len(t.cps.index);
    want(t.cps.kind, c, "topology.cps.kind", "one per critical point");
    checkIndices(t.cps.kind, 5, "topology.cps.kind", P, "a kind 0–4");
    want(t.cps.pos, 3 * c, "topology.cps.pos", "3 per critical point");
    want(t.cps.r, c, "topology.cps.r", "one per critical point");
    want(t.cps.color, c, "topology.cps.color", "one per critical point");
    want(t.cps.label, c, "topology.cps.label", "one per critical point");
    const p = len(t.paths.bcp);
    for (const key of ["weak", "split", "count", "lookA", "lookB", "colorA", "colorB"]) want(t.paths[key], p, `topology.paths.${key}`, "one per path");
    checkIndices(t.paths.lookA, t.pathLooks.length, "topology.paths.lookA", P, "a look of pathLooks");
    checkIndices(t.paths.lookB, t.pathLooks.length, "topology.paths.lookB", P, "a look of pathLooks");
    if (isList(t.paths.count) && len(t.paths.count) === p) {
      let total = 0;
      for (let i = 0; i < p; i++) total += t.paths.count[i];
      want(t.paths.pts, 3 * total, "topology.paths.pts", "3 per path point");
      if (isList(t.paths.split) && len(t.paths.split) === p) {
        for (let i = 0; i < p; i++) if (t.paths.split[i] < -1 || t.paths.split[i] >= Math.max(1, t.paths.count[i])) { P.add("topology.paths.split", `path ${i}: not a point of the path`); break; }
      }
    }
    if (t.sheets.length > Math.max(c, 0)) P.add("topology.sheets", "more sheets than critical points");
  }
  const cb = s.colorbar;
  if (has(cb) && isList(cb.rampPos)) {
    const r = cb.rampPos;
    if (r[0] !== 0 || r[4] !== 1 || [1, 2, 3, 4].some((k) => r[k] < r[k - 1])) P.add("colorbar.rampPos", "5 increasing positions from 0 to 1 are expected");
  }
  if (isList(s.meshes) && s.meshes.some((m) => has(m?.material)) && s.version < 3) P.add("meshes.material", "a mesh material needs format version 3");
  if (has(s.texts)) {
    if (s.texts.length && s.version < 4) P.add("texts", "texts need format version 4");
    s.texts.forEach((t, i) => {
      const p = `texts[${i}]`;
      if (has(t.positions) === has(t.atoms)) { P.add(p, "either positions or atoms is expected"); return; }
      const k = t.texts.length;
      want(t.positions, 3 * k, `${p}.positions`, "3 per text");
      want(t.atoms, k, `${p}.atoms`, "one per text");
      checkIndices(t.atoms, n, `${p}.atoms`, P, "an atom of the structure");
      want(t.colors, k, `${p}.colors`, "one per text");
    });
  }
  if (has(s.clip)) {
    if (s.clip.length && s.version < 4) P.add("clip", "clip planes need format version 4");
    const nm = isList(s.meshes) ? s.meshes.length : 0;
    s.clip.forEach((q, i) => {
      const p = `clip[${i}]`;
      if (!(Math.hypot(q.normal[0], q.normal[1], q.normal[2]) > 1e-9)) P.add(`${p}.normal`, "a normal that is not zero is expected");
      if (q.meshes.some((j) => j >= nm)) P.add(`${p}.meshes`, "an index of a mesh of the scene is expected");
    });
  }
  if (has(s.vibration)) {
    if (s.version < 2) P.add("vibration", "a vibration needs format version 2");
    want(s.vibration.d, 3 * n, "vibration.d", "3 n");
  }
}

export function validateScene(scene) {
  const P = checker();
  checkNode(SCENE, scene, "scene", P);
  if (!P.list.length) {
    try { checkConsistency(scene, P); } catch (e) { P.add("scene", `could not be checked (${String(e?.message || e)})`); }
  }
  return P.done();
}

function sortedStyle(v) {
  if (Array.isArray(v)) return v.slice();
  if (!isPlain(v)) return v;
  const out = {};
  for (const key of Object.keys(v).sort()) if (v[key] !== undefined) out[key] = sortedStyle(v[key]);
  return out;
}

function encodeField(spec, v, parent) {
  switch (spec.t) {
    case "idx": {
      let big = false;
      for (let i = 0; i < v.length; i++) if (v[i] > 65535) { big = true; break; }
      return encArray(v, big ? "u32" : "u16");
    }
    case "q16": {
      const r = spec.range ? parent?.[spec.range] : null;
      if (r && isList(r) && r.length === 2 && Number.isFinite(+r[0]) && Number.isFinite(+r[1])) return encArray(v, "q16", { d: spec.d, min: [+r[0]], max: [+r[1]] });
      return encArray(v, "q16", { d: spec.d });
    }
    default: return encArray(v, spec.t);
  }
}

function encodeNode(spec, v, parent) {
  switch (spec.k) {
    case "obj": {
      const out = {};
      for (const f of spec.fields) {
        const x = v[f.key];
        if (absent(x, f.spec)) continue;
        out[f.key] = encodeNode(f.spec, x, v);
      }
      return out;
    }
    case "list": return v.map((x) => encodeNode(spec.of, x, null));
    case "arr": return encodeField(spec, v, parent);
    case "nums": return Array.from(v, Number);
    case "ramp": return v.map((c) => Array.from(c, Number));
    case "row": return v.slice();
    case "style": return sortedStyle(v);
    case "nullable": return v === null ? null : encodeNode(spec.of, v, parent);
    default: return v;
  }
}

export function versionOf(scene) {
  if ((Array.isArray(scene?.texts) && scene.texts.length) || (Array.isArray(scene?.clip) && scene.clip.length)) return 4;
  if (Array.isArray(scene?.meshes) && scene.meshes.some((m) => has(m?.material))) return 3;
  return has(scene?.vibration) ? 2 : 1;
}

export function sceneToJSON(scene) {
  const out = encodeNode(SCENE, scene, null);
  out.version = versionOf(scene);
  return JSON.stringify(out);
}

function decodeNode(spec, v) {
  switch (spec.k) {
    case "obj": {
      if (!isPlain(v)) return v;
      const out = {};
      const byKey = new Map(spec.fields.map((f) => [f.key, f.spec]));
      for (const [key, x] of Object.entries(v)) out[key] = byKey.has(key) && x !== null ? decodeNode(byKey.get(key), x) : x;
      return out;
    }
    case "list": return Array.isArray(v) ? v.map((x) => decodeNode(spec.of, x)) : v;
    case "arr": return decArray(v, MEM_AS[spec.t]);
    case "nullable": return v === null ? null : decodeNode(spec.of, v);
    default: return v;
  }
}

export function sceneFromJSON(obj) {
  if (!isPlain(obj) || obj.format !== FORMAT) throw new BohrviewError("not-bohrview", "This is not a Bohrrito view file");
  if (!Number.isInteger(obj.version) || obj.version < 1) throw damaged("The file has no usable version number");
  if (obj.version > VERSION) throw new BohrviewError("newer", `The file was made by a newer Bohrrito (format version ${obj.version}; this viewer reads up to ${VERSION})`, { version: obj.version });
  return decodeNode(SCENE, obj);
}

async function pump(stream, bytes, cap) {
  const writer = stream.writable.getWriter();
  const written = writer.write(bytes).then(() => writer.close());
  written.catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) throw new BohrviewError("too-large", "The file is too large");
      chunks.push(value);
    }
    await written;
  } catch (e) {
    try { await reader.cancel(); } catch (_) { /* already closed */ }
    try { await writer.abort(); } catch (_) { /* already closed */ }
    throw e;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function packScene(scene, { allowLarge = false } = {}) {
  const problems = validateScene(scene);
  if (problems.length) {
    const large = problems.some((p) => /more than \d+ (atoms|triangles)/.test(p));
    throw new BohrviewError(large ? "too-large" : "invalid", `The scene cannot be written: ${problems[0]}`, { problems });
  }
  if (typeof CompressionStream === "undefined") throw new Error("packScene: CompressionStream is not available here");
  const text = new TextEncoder().encode(sceneToJSON(scene));
  const bytes = await pump(new CompressionStream("gzip"), text, Infinity);
  if (bytes.length > LIMITS.maxFileBytes && !allowLarge) {
    throw new BohrviewError("too-large", `The file would be ${(bytes.length / 1e6).toFixed(1)} MB (limit ${LIMITS.maxFileBytes / 1e6} MB)`, { bytes: bytes.length });
  }
  return bytes;
}

const HEAD = `{"format":"${FORMAT}"`;

export async function unpackScene(input) {
  let bytes = input;
  if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input) && !(input instanceof Uint8Array)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new BohrviewError("not-bohrview", "This is not a Bohrrito view file");
  if (bytes.length > LIMITS.maxFileBytes) throw new BohrviewError("too-large", `The file is ${(bytes.length / 1e6).toFixed(1)} MB (limit ${LIMITS.maxFileBytes / 1e6} MB)`, { bytes: bytes.length });
  let raw;
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (gz) {
    if (typeof DecompressionStream === "undefined") throw new Error("unpackScene: DecompressionStream is not available here");
    try { raw = await pump(new DecompressionStream("gzip"), bytes, LIMITS.maxJsonBytes); } catch (e) {
      if (e instanceof BohrviewError) throw e;
      throw damaged("The file is damaged (it cannot be decompressed)");
    }
    const L = bytes.length;
    if (L >= 18) {
      const crc = (bytes[L - 8] | (bytes[L - 7] << 8) | (bytes[L - 6] << 16) | (bytes[L - 5] << 24)) >>> 0;
      const size = (bytes[L - 4] | (bytes[L - 3] << 8) | (bytes[L - 2] << 16) | (bytes[L - 1] << 24)) >>> 0;
      if (size !== raw.length >>> 0 || crc !== crc32(raw)) throw damaged("The file is damaged (its checksum does not match)");
    } else throw damaged("The file is damaged (too short)");
  } else {
    let i = 0;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;      // UTF-8 byte-order mark
    while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
    if (bytes[i] !== 0x7b) throw new BohrviewError("not-bohrview", "This is not a Bohrrito view file");
    raw = bytes.subarray(i);
  }
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch (_) {
    throw new BohrviewError(gz ? "damaged" : "not-bohrview", gz ? "The file is damaged" : "This is not a Bohrrito view file");
  }
  let obj;
  try { obj = JSON.parse(text); } catch (_) {
    if (text.slice(0, 96).replace(/\s+/g, "").startsWith(HEAD)) throw damaged("The file is damaged (it is cut or changed)");
    throw new BohrviewError("not-bohrview", "This is not a Bohrrito view file");
  }
  const scene = sceneFromJSON(obj);
  const problems = validateScene(scene);
  if (problems.length) {
    const large = problems.some((p) => /more than \d+ (atoms|triangles)/.test(p));
    throw new BohrviewError(large ? "too-large" : "damaged", large ? "The file holds more than the viewer accepts" : `The file is damaged (${problems[0]})`, { problems });
  }
  return scene;
}

export function sceneStats(scene) {
  const st = scene?.structure ?? {};
  const out = { atoms: st.n | 0, bonds: len(st.bonds) > 0 ? len(st.bonds) >> 1 : 0, hidden: 0, meshes: 0, vertices: 0, triangles: 0, lines: 0, vectors: 0, texts: 0, cps: 0, paths: 0, pathPoints: 0, sheets: 0, vibration: has(scene?.vibration) ? 1 : 0 };
  const hid = scene?.display?.hidden;
  if (isList(hid)) for (let i = 0; i < hid.length; i++) if (hid[i]) out.hidden++;
  for (const m of scene?.meshes ?? []) {
    out.meshes++;
    out.vertices += Math.max(0, Math.floor(len(m?.positions) / 3));
    out.triangles += trianglesOf(m);
  }
  for (const l of scene?.lines ?? []) out.lines += has(l?.positions) ? Math.floor(len(l.positions) / 6) : Math.max(0, len(l?.atoms) >> 1);
  for (const v of scene?.vectors ?? []) out.vectors += Math.max(0, Math.floor(len(v?.vectors) / 3));
  for (const x of scene?.texts ?? []) out.texts += Array.isArray(x?.texts) ? x.texts.length : 0;
  const t = scene?.topology;
  if (t) {
    out.cps = Math.max(0, len(t.cps?.index));
    out.paths = Math.max(0, len(t.paths?.bcp));
    if (isList(t.paths?.count)) for (let i = 0; i < t.paths.count.length; i++) out.pathPoints += t.paths.count[i];
    out.sheets = Array.isArray(t.sheets) ? t.sheets.length : 0;
  }
  return out;
}

const KIND_NAMES = ["NCP", "NNA", "BCP", "RCP", "CCP"];
const copyJSON = (o) => (o == null ? null : JSON.parse(JSON.stringify(o)));

export function planOf(topology) {
  const plan = { cps: [], paths: [] };
  if (!topology) return { plan, look: null };
  const c = topology.cps, p = topology.paths;
  const nc = c?.index?.length ?? 0;
  for (let i = 0; i < nc; i++) {
    plan.cps.push({
      index: c.index[i], kind: KIND_NAMES[c.kind[i]] ?? "BCP", pos: [c.pos[3 * i], c.pos[3 * i + 1], c.pos[3 * i + 2]],
      r: c.r[i], color: c.color[i], label: c.label?.[i] ?? "",
    });
  }
  const looks = (topology.pathLooks ?? []).map(copyJSON);
  const np = p?.bcp?.length ?? 0;
  let o = 0;
  for (let i = 0; i < np; i++) {
    const k = p.count[i];
    const pts = Float64Array.from(p.pts.subarray ? p.pts.subarray(3 * o, 3 * (o + k)) : p.pts.slice(3 * o, 3 * (o + k)));
    o += k;
    plan.paths.push({
      bcp: p.bcp[i], pts, split: p.split[i] >= 0 ? p.split[i] : null, weak: !!p.weak[i],
      looks: [looks[p.lookA[i]], looks[p.lookB[i]]], colors: [p.colorA[i], p.colorB[i]],
    });
  }
  return { plan, look: copyJSON(topology.look) };
}

const numOr = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
function outlineOf(o) {
  return o && typeof o.color === "string" ? { color: o.color, scale: numOr(o.scale, 1.35) } : null;
}
function pathLookOf(L) {
  const l = L || {};
  const out = {
    mode: l.mode === "line" || l.mode === "none" ? l.mode : "tube",
    radius: numOr(l.radius, 0.04), weakRadius: numOr(l.weakRadius, 0.018), lineWidth: numOr(l.lineWidth, 1.2),
    weakLineWidth: numOr(l.weakLineWidth, numOr(l.lineWidth, 1.2)),
    lit: !!l.lit, specular: numOr(l.specular, 0.42), shininess: numOr(l.shininess, 48),
    outline: outlineOf(l.outline),
    weak: { style: ["solid", "dashed", "dotted"].includes(l.weak?.style) ? l.weak.style : "solid", on: numOr(l.weak?.on, 0), off: numOr(l.weak?.off, 0) },
    lineDash: isList(l.lineDash) && l.lineDash.length === 2 ? [+l.lineDash[0], +l.lineDash[1]] : null,
  };
  if (typeof l.weak?.unit === "number" && Number.isFinite(l.weak.unit)) out.weak.unit = l.weak.unit;
  if (typeof l.reason === "string" && l.reason.length <= STYLE_STR && STYLE_STR_RE.test(l.reason)) out.reason = l.reason;
  if (typeof l.representation === "string" && IDENT_RE.test(l.representation)) out.representation = l.representation;
  if (typeof l.shading === "string" && IDENT_RE.test(l.shading)) out.shading = l.shading;
  if (["flat", "lit", "gradient"].includes(l.shade)) out.shade = l.shade;
  if (typeof l.post === "boolean") out.post = l.post;
  if (l.colorMode === "split" || l.colorMode === "uniform") out.colorMode = l.colorMode;
  if (l.color === null || (typeof l.color === "string" && COLOR_RE.test(l.color))) out.color = l.color;
  if (typeof l.lighten === "number" && l.lighten >= 0 && l.lighten <= 1) out.lighten = l.lighten;
  return out;
}

export function topologyOf(plan, look, { labels = null, sheets = [] } = {}) {
  const cps = plan?.cps ?? [], paths = plan?.paths ?? [];
  const lk = look || {};
  const pathLooks = [pathLookOf(lk.path)];
  const keys = [JSON.stringify(pathLooks[0])];
  const lookIndex = (L) => {
    const clean = pathLookOf(L ?? lk.path);
    const key = JSON.stringify(clean);
    let i = keys.indexOf(key);
    if (i < 0) { keys.push(key); pathLooks.push(clean); i = keys.length - 1; }
    return i;
  };
  const c = cps.length, p = paths.length;
  const out = {
    look: {
      tone: lk.tone === "dark" ? "dark" : "light",
      labels: lk.labels === "numbers" || lk.labels === "kind" ? lk.labels : "none",
      showAtoms: lk.showAtoms !== false,
      cps: { lit: !!lk.cps?.lit, specular: numOr(lk.cps?.specular, 0.42), shininess: numOr(lk.cps?.shininess, 48), outline: outlineOf(lk.cps?.outline) },
      path: pathLooks[0],
    },
    pathLooks,
    cps: {
      index: new Uint32Array(c), kind: new Uint8Array(c), pos: new Float32Array(3 * c), r: new Float32Array(c),
      color: new Array(c), label: new Array(c),
    },
    paths: {
      bcp: new Uint32Array(p), weak: new Uint8Array(p), split: new Int32Array(p), count: new Uint32Array(p), pts: null,
      lookA: new Uint8Array(p), lookB: new Uint8Array(p), colorA: new Array(p), colorB: new Array(p),
    },
    sheets: sheets ?? [],
  };
  cps.forEach((q, i) => {
    const kind = Math.max(0, KIND_NAMES.indexOf(q.kind));
    out.cps.index[i] = q.index;
    out.cps.kind[i] = KIND_NAMES.includes(q.kind) ? kind : 2;
    out.cps.pos.set([q.pos[0], q.pos[1], q.pos[2]], 3 * i);
    out.cps.r[i] = q.r;
    out.cps.color[i] = q.color;
    out.cps.label[i] = labels?.[i] ?? q.label ?? `${KIND_NAMES[out.cps.kind[i]]} ${q.index + 1}`;
  });
  let total = 0;
  for (const q of paths) total += Math.floor((q.pts?.length ?? 0) / 3);
  const pts = new Float32Array(3 * total);
  let o = 0;
  paths.forEach((q, i) => {
    const k = Math.floor((q.pts?.length ?? 0) / 3);
    out.paths.bcp[i] = q.bcp;
    out.paths.weak[i] = q.weak ? 1 : 0;
    out.paths.split[i] = Number.isInteger(q.split) && q.split >= 0 && q.split < Math.max(1, k) ? q.split : -1;
    out.paths.count[i] = k;
    for (let j = 0; j < 3 * k; j++) pts[3 * o + j] = q.pts[j];
    o += k;
    out.paths.lookA[i] = lookIndex(q.looks?.[0] ?? q.looks?.[1]);
    out.paths.lookB[i] = lookIndex(q.looks?.[1] ?? q.looks?.[0]);
    out.paths.colorA[i] = q.colors?.[0] ?? "#808080";
    out.paths.colorB[i] = q.colors?.[1] ?? q.colors?.[0] ?? "#808080";
  });
  out.paths.pts = pts;
  return out;
}
