import { Camera } from "./camera.js";
import { boundsOf, dequantizePositions, mat4Invert, toHalf } from "./math.js";
import { volumeTexTransform, normalizeVolume } from "./geometry.js";
import { loadElements } from "../model/elements.js";
import { vdwRadius as tableRadius } from "../model/radii.js";
import { usableCell } from "../model/cell.js";
import { DEFAULT_STYLE, normalizeStyle, elementColor, atomRadius, parseColor, toHex, labFromRgb255, bondColorForOrder, gridTiltAngles, partLook, fusedJoints } from "./styles.js";
import { buildBondInstances, bondDegrees, medianOf, bondStyleOf, bondInstanceStyles, meshEdges } from "./geometry.js";
import { createContext, probeCaps, ProgramCache, programKey, createTexture, updateTexture, createBuffer, Target, TEX_WIDTH } from "./gl.js";
import { ATOM_VS, ATOM_FS } from "./shaders/atoms.js";
import { BOND_VS, BOND_FS } from "./shaders/bonds.js";
import { LINE_VS, LINE_FS, POINTS_VS, POINTS_FS } from "./shaders/lines.js";
import { MESH_VS, MESH_FS, ARROW_VS, ARROW_FS, arrowTemplate, MAX_CLIP } from "./shaders/mesh.js";
import { material, materialOpaque, materialUniforms } from "./materials.js";
import { POST_VS, OIT_COMPOSITE_FS, COPY_FS, FADE_FS, RESOLVE_FS, AO_FS, AO_BLUR_FS, DOF_FS, DOF_DOWN_FS, DOF_COMPOSITE_FS, DOF_FAST_FS, DOF_MAX_FS } from "./shaders/post.js";
import { decodePickPixel, pickFromBlock, cpuPickAtom, cpuPickBond, atomsInRect, atomsInPolygon, VECTOR_SHIFT, VECTOR_SLOTS } from "./picking.js";
import { planExport, exportMargin, tileBox, tileFrustum, exportHalfHeight, unpremultiplyFlip, pngWithDpi } from "./export.js";
import { Overlay } from "./overlay.js";
import { Interaction } from "./interaction.js";
import { drawFallback2D } from "./fallback2d.js";
import { normalizeSpheres, sphereBounds, quadBuffers, attachFallback, dropFallback, DOT_SHINE_DEFAULT } from "./dots.js";
import { buildEllipsoids } from "./ellipsoids.js";
import { CellCache, packCells, cellOrder, cellKey } from "./cells.js";
import { dashUniforms } from "./dashes.js";
import { adpOf, uisoOf, npdOf } from "../model/adp.js";

const SHADING_CODE = { lit: 0, xyzrender: 1, flat: 2, toon: 3 };
const MATERIAL_CODE = { standard: 0, lacquer: 1, glazed: 2, satin: 3, metal: 4, glossy: 5, glass: 2 };
const GLASS_DEFAULTS = { tint: 0.6, frost: 0, refraction: 0.18, rim: 0.7, ior: 1.5, thick: 0.6, steps: 64, margin: 0.5, body: 0.15, skin: 0.25 };
const GLASS_TYPES = { clear: {}, tinted: { tint: 2.2 }, frosted: { frost: 0.7 } };
const GLASS_MAX_OBJECTS = 400;       // glass balls + glass sticks above this: drawn solid (one draw per glass object;
const GLASS_MOVING_EXACT = 150;      // more glass objects than this: the "magnify" lens while moving (cheaper)
const FUSED_MAX_LINES = 8;
const FUSED_UNIT = 15;
const FUSED_FROM_J = 4096;           // uFusedNb texel w: added to the code of a line seen from its end j
const BUBBLE_GLASS_WALLS = 32;
const BUBBLE_VDW_WALLS = 64;         // the overlay: more walls = a whole sphere (shaders/bubble.js CELL_MAX_WALLS)
const BUBBLE_VDW_MAX = 20000;        // more visible atoms: the overlay's flat look (the cells' CPU cost)
const CELL_UNIT = 12;
const CELL_ORDER_UNIT = 11;
const BUBBLE_FILM = [0.35, 0.06, 1.2, 0.035];
const BUBBLE_BORDER = [0.25, 0.35, 0.5, 0];
const VDW_TABLES = ["elements", "xyzrender", "alvarez", "bondi", "rahm", "charry"];
const IDLE_MS = 180;
const SLOW_FRAME_MS = 45;            // moving frames further apart than this (below ~22 fps) are too slow: fast motion
const DOF_TAPS = 16;
const DOF_FAST_DEV = 1;
const DOF_FAST_TAPS = 32;          // … and at most this many taps per side there (shaders/post.js DOF_FAST_FS TAPS)
const DOF_FAST_WIN = 5;            // … the search's windows (DOF_MAX_FS, shaders/post.js DOF_FAST_FS WIN): from WIN + 1 taps
const DOF_FAST_BASE = 0.5;
const MAX_CANVAS_SIDE = 32767;      // Chromium 2-D canvas limits (export assembly + PNG encoding)
const MAX_CANVAS_AREA = 268435456;
export const MAX_CLIP_PLANES = MAX_CLIP;  // clip planes at once (setClipPlanes)
const NO_PLANES = Object.freeze([]);
const DEFAULT_RAMP = ["#b40426", "#e8836b", "#f2f2f2", "#7c9fed", "#3b4cc0"]; // red (low) → white → blue (high)

function yieldToEventLoop() {
  return new Promise((resolve) => {
    if (typeof MessageChannel === "undefined") { setTimeout(resolve, 0); return; }
    const ch = new MessageChannel();
    ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
    ch.port2.postMessage(0);
  });
}

function nextFrameOrTimeout(ms = 20) {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(fin);   // 1.5.2: also outside a page (tests)
    setTimeout(fin, ms);
  });
}

function progDefines(kind, defines) {
  return kind === "wire" ? { WIRE: 1, ...defines } : defines;
}

export function warmProgramList(f = {}) {
  const out = [], seen = new Set();
  const add = (kind, defines = {}) => {
    const key = programKey(kind, progDefines(kind, defines));
    if (!seen.has(key)) { seen.add(key); out.push({ kind, defines, key }); }
  };
  const meshDefs = (m, base) => {
    const d = { ...base };
    if (m.scalars) d.SCALAR = 1;
    if (m.volume) { d.VOLUME = 1; delete d.SCALAR; }
    if (m.spheres) d.SPHERES = 1;
    return d;
  };
  const bonds = f.bonds || { cyl: true, wire: false }, meshes = Array.isArray(f.meshes) ? f.meshes : [];
  if (f.atoms !== false) {
    add("atom");
    if (bonds.wire) add("wire");
    if (bonds.cyl) add("bond");
    if (f.fused === "solid") add("atom", { FUSED: 1, NO_DERIV: 1 });
  }
  for (const m of meshes) if (m.opaque) add("mesh", meshDefs(m, {}));
  if (f.atoms !== false && f.glass) {
    if (f.glass.balls) add("atom", { GLASS: 1 });
    if (f.fused === "glass") add("atom", { GLASS: 1, FUSED: 1, NO_DERIV: 1 });
    if (f.glass.sticks) add("bond", { GLASS: 1 });
  }
  if (f.atoms !== false && f.vdw) {
    add("atom", f.vdw === "bubbles" ? { VDW: 1, BUBBLE: 1 } : { VDW: 1 });
    add("fade");
  }
  const clear = meshes.filter((m) => !m.opaque);
  if (clear.length) {
    if (f.transparency === "wboit") {
      for (const m of clear) add("mesh", meshDefs(m, { OIT: 1 }));
      add("oit");
    } else if (f.transparency === "blend") {
      for (const m of clear) add("mesh", meshDefs(m, {}));
    } else {
      add("copy");
      for (const m of clear) add("mesh", meshDefs(m, { PEEL: 1 }));
    }
  }
  if (f.dof) {
    add("dofdown");
    add("doffast");
    add("doffast", { DOF_W: 1 });
    add("dofcomp");
  }
  if (f.lines) add("line");
  if (f.ao) { add("ao"); add("aoblur"); }
  add("resolve");
  return out;
}

export function warmProgramKeys(f = {}) {
  return warmProgramList(f).map((x) => x.key);
}

const WARM_MESHES = Object.freeze([{ opaque: true }, { opaque: false }, { opaque: false, scalars: true }]);

const WARM_UNITS = 16;   // texture units a warm-up draw may use (saved and restored)
const WARM_POST = new Set(["copy", "fade", "oit", "ao", "aoblur", "resolve", "dof", "dofdown", "dofcomp", "doffast", "dofmax"]);
function isSamplerType(gl, t) {
  return [gl.SAMPLER_2D, gl.SAMPLER_3D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_ARRAY_SHADOW,
    gl.SAMPLER_CUBE_SHADOW, gl.INT_SAMPLER_2D, gl.INT_SAMPLER_3D, gl.INT_SAMPLER_CUBE, gl.INT_SAMPLER_2D_ARRAY,
    gl.UNSIGNED_INT_SAMPLER_2D, gl.UNSIGNED_INT_SAMPLER_3D, gl.UNSIGNED_INT_SAMPLER_CUBE, gl.UNSIGNED_INT_SAMPLER_2D_ARRAY].includes(t);
}

function warmDrawState(kind, d) {
  if (kind === "copy") return { depth: null, blend: "under" };
  if (kind === "fade" || kind === "oit") return { depth: null, blend: "over" };
  if (WARM_POST.has(kind)) return { depth: null, blend: null };
  if (kind === "atom" && d.VDW && d.BUBBLE) return { depth: null, blend: "over" };
  if (kind === "mesh" && d.OIT) return { depth: "lequal", blend: "add", mask: false };
  if (kind === "mesh" && d.PEEL) return { depth: "less", blend: null };
  return { depth: "lequal", blend: null };
}

const head = (a, k) => (a.length <= k ? a : a.subarray ? a.subarray(0, k) : a.slice(0, k));

const flat = (a) => {
  if (!a) return a;
  if (Array.isArray(a)) return Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a.flatMap((r) => Array.from(r)) : a;
  return !ArrayBuffer.isView(a) && a.data && a.shape ? a.data : a;
};

export function compositeColorLayers(layers, n) {
  const list = [...(layers || [])].sort((a, b) => a.order - b.order);
  if (!list.length) return { rgba: null, alpha: null };
  if (list.length === 1 && !list[0].alphaOnly) return { rgba: list[0].data, alpha: null };
  let out = null, al = null;
  for (const l of list) {
    const d = l.data;
    if (l.alphaOnly) {
      al ||= new Uint8Array(4 * n);
      for (let i = 0; i < n; i++) if (d[4 * i + 3] > 0) al[4 * i + 3] = d[4 * i + 3];
      continue;
    }
    out ||= new Uint8Array(4 * n);
    for (let i = 0; i < n; i++) {
      if (d[4 * i + 3] > 0) {
        out[4 * i] = d[4 * i]; out[4 * i + 1] = d[4 * i + 1]; out[4 * i + 2] = d[4 * i + 2]; out[4 * i + 3] = d[4 * i + 3];
        if (al) al[4 * i + 3] = 0;
      }
    }
  }
  return { rgba: out, alpha: al };
}

const toMask = (m, n) => {
  if (m == null) return null;
  if (m.mask instanceof Uint8Array) m = m.mask; // Selection
  if (m instanceof Uint8Array) return m.length === n ? m : (() => { const o = new Uint8Array(n); o.set(m.subarray(0, n)); return o; })();
  if (Array.isArray(m) || ArrayBuffer.isView(m)) {
    const o = new Uint8Array(n);
    for (const i of m) if (i >= 0 && i < n) o[i] = 1;
    return o;
  }
  return null;
};

export class Viewer {
  constructor(canvas, { app = null, style = null, mouseMap = null, elementsUrl, contextAttributes = null, halfResMotion = true } = {}) {
    this.canvas = canvas;
    this._halfResMotion = halfResMotion !== false;
    this.app = app;
    this._contextAttributes = contextAttributes && typeof contextAttributes === "object" ? { ...contextAttributes } : null;
    this._pixelScale = 1;            // setPixelScale: factor of every pixel-sized feature (1 in Bohrrito)
    this.style = normalizeStyle(style ?? DEFAULT_STYLE);
    this.structure = null;
    this._n = 0;
    this._pos = new Float32Array(0);
    this._radii = new Float32Array(0);
    this._baseColors = new Uint8Array(0);
    this._colorOverride = null;
    this._radiusOverride = null;
    this._sel = null;
    this._hidden = null;
    this._noPick = null;
    this._alphaOverride = null;
    this._ghost = null;
    this._bonds = new Uint32Array(0);
    this._orders = new Uint8Array(0);
    this._inst = { ends: new Uint32Array(0), params: new Float32Array(0), count: 0 };
    this._instStyle = null;          // per-instance bond styles (mixed schemes / per-bond overrides) or null
    this._bondPasses = { cyl: true, wire: false };
    this._mixedStyles = null;        // [null, style1, style2, …] (setMixedStyles)
    this._atomStyle = null;          // Uint8Array(n) scheme index per atom
    this._bondColorOverride = null;  // Uint8Array(4m)
    this._bondRadiusOverride = null; // Float32Array(m)
    this._degrees = new Uint16Array(0);
    this._nTransparent = 0;
    this._vib = null;
    this._vdw = null;                // van der Waals spheres overlay (setVdwSpheres)
    this._cells = new CellCache();   // bubble cells (render/cells.js): glass atoms, vdW overlay
    this._cellTex = {};              // their textures per kind ({tex, w, h, version}) and the overlay's order
    this._clip = [];                 // clip planes (setClipPlanes)
    this._clipBuf = new Float32Array(4 * MAX_CLIP);
    this._ell = null;                // thermal ellipsoids (_computeEllipsoids, R36)
    this.ellipsoidInfo = { count: 0, npd: [], hasData: false };
    this.meshes = new Map();
    this.vectors = new Map();
    this.lines = new Map();
    this.texts = new Map();          // addTexts: 3-D anchored text labels (drawn on the overlay)
    this._slots = { mesh: new Map(), vector: new Map() }; // id → pick slot (freed on remove, reused)
    this._ev = new Map();
    this._frameCbs = new Set();
    this._raf = 0;
    this._movingUntil = 0;
    this._motion = { last: 0, slow: 0, fast: false };   // _paceMotion: adaptive fast frames while moving
    this._idleTimer = 0;
    this._boundsDirty = true;
    this._pickDirty = true;
    this._viewVersion = 0;
    this._emittedView = -1;
    this._qualityTier = "auto";
    this._dpr = 1;
    this._cssW = 1;
    this._cssH = 1;
    this.info = { webgl2: false, renderer: "", software: false, lowTier: false };

    this.camera = new Camera();
    this.camera.onChange = () => this._cameraChanged();
    this.camera.fitHandler = (opts) => this.fit(opts);
    this.camera.bestViewHandler = () => this._placement?.bestView?.()
      ?? ({ points: this.getDisplayedPositions(), mask: this._hidden, radii: this._radii.map((r) => Math.max(r, 0.3)) });
    this._placement = null;          // setPlacement: displayed positions computed from the camera (gallery board)

    this.overlay = new Overlay(this, canvas);
    this.overlay.add((ctx, frame) => this._drawTexts(ctx, frame), { order: 62, id: "viewer-texts" });
    this.interaction = new Interaction(this, canvas);
    if (mouseMap) this.interaction.setMouseMap(mouseMap);

    this._onLost = (e) => {
      e.preventDefault();
      this._lost = true;
      this.overlay.setNotice("The graphics context was lost — restoring…");
      this._emit("context-lost", {});
    };
    this._onRestored = () => {
      this._lost = false;
      try {
        this._initGL(true);
        this.overlay.setNotice(null);
        this._emit("context-restored", {});
      } catch (err) {
        console.error(err);
        this.overlay.setNotice("Graphics could not be restored. Reload the view.");
      }
      this.requestRender();
    };
    canvas.addEventListener("webglcontextlost", this._onLost);
    canvas.addEventListener("webglcontextrestored", this._onRestored);

    this._initGL(false);
    this._applyStyleDerived();

    this._syncSize(); // the camera needs the real aspect ratio before the first frame (fit, project, pick)
    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => { this._syncSize(); this.requestRender(); });
      try { this._ro.observe(canvas, { box: "device-pixel-content-box" }); } catch (_) { this._ro.observe(canvas); }
    }
    this._onWinResize = () => { this._syncSize(); this.requestRender(); };
    window.addEventListener("resize", this._onWinResize);
    if (app) this._attachApp(app);
    const url = elementsUrl === undefined ? (app ? "/data/elements.json" : null) : elementsUrl;
    if (url) loadElements(url).then((ok) => { if (ok && !this._destroyed) this._restyle(); }).catch(() => {});
    this.requestRender();
  }

  _initGL(restoring) {
    const { gl, caps, reason } = restoring && this.gl ? { gl: this.gl, caps: probeCaps(this.gl) } : createContext(this.canvas, this._contextAttributes ?? undefined);
    if (!gl) {
      this.gl = null;
      this.info = { webgl2: false, renderer: "", software: true, lowTier: true, reason };
      this._ctx2d = this.canvas.getContext("2d");
      this.overlay.setNotice("3-D acceleration (WebGL2) is not available: simplified drawing.\n" + (reason || ""));
      return;
    }
    this.gl = gl;
    this.caps = caps;
    this._bondVao = null;
    this._bondEndsBuf = null;
    this._bondParamsBuf = null;
    this._bondStyleBuf = null;
    this._bondColorBuf = null;
    this._tex = {};
    this._texRows = 0;
    this._fusedTex = null;       // fused joints: the line texture (_uploadFused) and its plan, uploaded again
    this._fusedRows = 0;
    this._fusedUploaded = 0;
    this._cellTex = {};          // bubble cells: uploaded again
    this.info = { webgl2: true, renderer: caps.renderer, vendor: caps.vendor, software: caps.software, maxTexture: caps.maxTexture, lowTier: caps.software };
    if (caps.software && !restoring) {
      this.overlay.setNotice("Software rendering detected (no GPU acceleration): reduced quality for speed.");
      setTimeout(() => this.overlay.setNotice(null), 6000);
    }
    this.programs = new ProgramCache(gl);
    const quad = createBuffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const bquad = createBuffer(gl, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]));
    this._quadBuf = quad;
    this._bquadBuf = bquad;
    this._atomVao = gl.createVertexArray();
    gl.bindVertexArray(this._atomVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this._glassBondVao = null;   // glass sticks (_drawGlass), created on first use
    this._glassFlagBuf = null;   // glass: per bond line, 1 = a glass stick (location 5 of the bond VAO, _glassItems)
    this._glassFb = { active: false, seen: false, key: "" };   // _noteGlassFallback
    this._glassFlagOn = false;
    this._emptyVao = gl.createVertexArray();
    this._arrowTpl = arrowTemplate(16);
    this._arrowBuf = createBuffer(gl, this._arrowTpl);
    this._tex = {};
    this._texRows = 0;
    this._dummyMode = createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: 1, height: 1, data: new Float32Array(4) });
    this._white = createTexture(gl, { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    this._scene = new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR }], depth: "texture" });
    this._aux = {}; // transparency targets of the screen path (created on first use)
    this._pickTarget = new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }], depth: "renderbuffer" });
    this._uploadAtoms(true);
    this._uploadBonds();
    for (const [id, m] of this.meshes) { m.gpu = null; this._uploadMesh(id, m); }
    for (const [id, v] of this.vectors) { v.gpu = null; this._uploadVectors(id, v); }
    for (const [id, l] of this.lines) { l.gpu = null; this._uploadLines(id, l); }
    if (this._vib) this._uploadMode();
    this.programs.prewarm = true;
    try { this._prog("atom"); this._prog("bond"); } finally { this.programs.prewarm = false; }
  }

  _prog(kind, defines = {}) {
    const P = this.programs;
    switch (kind) {
      case "atom": return P.get("atom", ATOM_VS, ATOM_FS, defines);
      case "bond": return P.get("bond", BOND_VS, BOND_FS, defines);
      case "wire": return P.get("wire", LINE_VS, LINE_FS, { WIRE: 1, ...defines });
      case "line": return P.get("line", LINE_VS, LINE_FS, defines);
      case "points": return P.get("points", POINTS_VS, POINTS_FS, defines);
      case "mesh": return P.get("mesh", MESH_VS, MESH_FS, defines);
      case "arrow": return P.get("arrow", ARROW_VS, ARROW_FS, defines);
      case "oit": return P.get("oit", POST_VS, OIT_COMPOSITE_FS, defines);
      case "copy": return P.get("copy", POST_VS, COPY_FS, defines);
      case "fade": return P.get("fade", POST_VS, FADE_FS, defines);
      case "ao": return P.get("ao", POST_VS, AO_FS, defines);
      case "aoblur": return P.get("aoblur", POST_VS, AO_BLUR_FS, defines);
      case "resolve": return P.get("resolve", POST_VS, RESOLVE_FS, defines);
      case "dof": return P.get("dof", POST_VS, DOF_FS, defines);
      case "dofdown": return P.get("dofdown", POST_VS, DOF_DOWN_FS, defines);
      case "dofcomp": return P.get("dofcomp", POST_VS, DOF_COMPOSITE_FS, defines);
      case "doffast": return P.get("doffast", POST_VS, DOF_FAST_FS, defines);
      case "dofmax": return P.get("dofmax", POST_VS, DOF_MAX_FS, defines);
      default: throw new Error(kind);
    }
  }

  _warmFrame({ style = null, meshes = "auto", lines = null } = {}) {
    const s = style ? normalizeStyle(style) : this.style;
    const low = this._lowTier();
    const a = s?.atom?.material || "standard", b0 = s?.bond?.material, b = !b0 || b0 === "atoms" ? a : b0;
    const globalWire = s.representation === "wireframe";
    const bonds = !style && this._bondPasses ? { cyl: !!this._bondPasses.cyl, wire: !!this._bondPasses.wire } : { cyl: !globalWire, wire: globalWire };
    const glass = (a === "glass" || b === "glass") && s.shading === "lit" && !globalWire ? { balls: a === "glass", sticks: b === "glass" && bonds.cyl } : null;
    const fz = fusedJoints(s);
    const fused = fz && !low && bonds.cyl ? (fz === "glass" && glass?.balls && glass?.sticks ? "glass" : "solid") : null;
    let list = [];
    if (Array.isArray(meshes)) list = meshes;
    else if (meshes !== false) {
      for (const m of this.meshes.values()) {
        if (!m.visible || !m.gpu || m.wireframe) continue;
        list.push({ opaque: this._meshOpaque(m), scalars: !!m.gpu.hasScalars, volume: !!m.gpu.vol, spheres: !!m.gpu.spheres });
      }
      if (!this.meshes.size) list = WARM_MESHES;
    }
    const tr = s.quality?.transparency;
    return {
      atoms: true, bonds, glass, fused,
      vdw: this._vdw ? this._vdw.look : null,
      meshes: list,
      transparency: tr === "wboit" && !this.caps?.colorBufferFloat ? "peel" : tr,
      dof: +s.fog?.blur > 0 && !low,
      lines: lines ?? this.lines.size > 0,
      ao: !!s.ao?.enabled && !low,
    };
  }

  warmProgramList(opts = {}) {
    return warmProgramList(this._warmFrame(opts));
  }

  warmUp(opts = {}) {
    const run = () => this._warmUp(opts).catch((e) => ({ skipped: "error: " + String(e?.message || e).split("\n")[0] }));
    this._warmChain = (this._warmChain || Promise.resolve()).then(run, run);
    return this._warmChain;
  }

  async _warmUp(opts) {
    const t0 = performance.now();
    const gl = this.gl, P = this.programs;
    const gone = () => this._destroyed || this._lost || !this.gl || this.gl !== gl || this.programs !== P || gl.isContextLost();
    if (!gl || !P) return { skipped: "no-webgl" };
    if (gone()) return { skipped: "context-lost" };
    if (this._warmCache !== P) { this._warmCache = P; this._warmDone = new Set(); }
    const done = this._warmDone;
    const list = this.warmProgramList(opts).filter((x) => !done.has(x.key) && !P.map.has(x.key));
    if (!list.length) return { programs: 0, ready: 0, drew: 0, ms: performance.now() - t0, waitedMs: 0 };
    P.prewarm = true;
    try {
      for (const x of list) if (!P.map.has(x.key) && !P.pending.has(x.key)) this._prog(x.kind, x.defines);
    } finally { P.prewarm = false; }
    P.flush();
    const maxWait = Math.max(0, Math.min(10000, Number.isFinite(+opts.maxWaitMs) ? +opts.maxWaitMs : 3000));
    const draw = opts.draw !== false;
    const todo = new Set(list);
    let R = null, drew = 0, ready = 0, waitedMs = 0;
    try {
      for (let i = 0; i < 300 + list.length && todo.size; i++) {
        if (gone()) return { skipped: "context-lost" };
        let next = null;
        for (const x of todo) {
          if (P.map.has(x.key)) { todo.delete(x); done.add(x.key); continue; }   // a frame took it meanwhile: warm
          if (P.isReady(x.key) !== false) { next = x; break; }
        }
        if (!next) {
          if (!todo.size || performance.now() - t0 >= maxWait) break;
          const tw = performance.now();
          await nextFrameOrTimeout(20);
          waitedMs += performance.now() - tw;
          continue;
        }
        todo.delete(next);
        done.add(next.key);
        ready++;
        if (draw) {
          R ??= this._warmResources();
          if (R && this._warmStep(next, R)) drew++;
        }
        P.flush();
        await yieldToEventLoop();
      }
    } finally {
      if (R) this._warmFree(R);
    }
    if (gone()) return { skipped: "context-lost" };
    return { programs: list.length, ready, drew, ms: performance.now() - t0, waitedMs };
  }

  _warmSave() {
    const gl = this.gl;
    const st = {
      draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      viewport: gl.getParameter(gl.VIEWPORT), program: gl.getParameter(gl.CURRENT_PROGRAM),
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING), buf: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
      active: gl.getParameter(gl.ACTIVE_TEXTURE),
      blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE),
      scissor: gl.isEnabled(gl.SCISSOR_TEST), depthFunc: gl.getParameter(gl.DEPTH_FUNC),
      depthMask: gl.getParameter(gl.DEPTH_WRITEMASK), colorMask: gl.getParameter(gl.COLOR_WRITEMASK),
      bf: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map((k) => gl.getParameter(k)),
      tex: [],
    };
    for (let i = 0; i < WARM_UNITS; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      st.tex.push([gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.TEXTURE_BINDING_3D)]);
    }
    gl.activeTexture(st.active);
    return st;
  }

  _warmRestore(st) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, st.draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.read);
    if (st.viewport) gl.viewport(st.viewport[0], st.viewport[1], st.viewport[2], st.viewport[3]);
    gl.useProgram(st.program);
    gl.bindVertexArray(st.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
    for (let i = 0; i < WARM_UNITS; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, st.tex[i][0]);
      gl.bindTexture(gl.TEXTURE_3D, st.tex[i][1]);
    }
    gl.activeTexture(st.active);
    for (const [cap, on] of [[gl.BLEND, st.blend], [gl.DEPTH_TEST, st.depth], [gl.CULL_FACE, st.cull], [gl.SCISSOR_TEST, st.scissor]]) {
      if (on) gl.enable(cap); else gl.disable(cap);
    }
    gl.depthFunc(st.depthFunc);
    gl.depthMask(st.depthMask);
    if (st.colorMask) gl.colorMask(st.colorMask[0], st.colorMask[1], st.colorMask[2], st.colorMask[3]);
    gl.blendFuncSeparate(st.bf[0], st.bf[1], st.bf[2], st.bf[3]);
  }

  _warmResources() {
    const gl = this.gl;
    const st = this._warmSave();
    const R = { target: null, tex: {}, vaos: [], bufs: [] };
    try {
      gl.activeTexture(gl.TEXTURE0);
      R.target = new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }], depth: "texture" });
      R.target.resize(16, 16);
      const tex2 = (internalFormat, format, type) => createTexture(gl, { internalFormat, format, type, width: 1, height: 1 });
      R.tex.f32 = tex2(gl.RGBA32F, gl.RGBA, gl.FLOAT);
      R.tex.rgba8 = tex2(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
      R.tex.depth = tex2(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT);
      R.tex.u8 = tex2(gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE);
      R.tex.i32 = tex2(gl.R32I, gl.RED_INTEGER, gl.INT);
      const buf = (data, target = gl.ARRAY_BUFFER) => { const b = createBuffer(gl, data, gl.STATIC_DRAW, target); R.bufs.push(b); return b; };
      const vao = () => { const a = gl.createVertexArray(); R.vaos.push(a); gl.bindVertexArray(a); return a; };
      R.bondVao = vao();
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bquadBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      buf(new Uint32Array(4));
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_INT, 0, 0);
      gl.vertexAttribDivisor(1, 1);
      buf(new Float32Array(4));
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);
      const tri = new Float32Array(9), idx = new Uint32Array([0, 1, 2]);
      for (const scalars of [false, true]) {
        const a = vao();
        buf(tri);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        buf(tri);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
        if (scalars) {
          buf(new Float32Array(3));
          gl.enableVertexAttribArray(3);
          gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
        }
        buf(idx, gl.ELEMENT_ARRAY_BUFFER);
        if (scalars) R.meshVaoS = a; else R.meshVao = a;
      }
      gl.bindVertexArray(null);
    } catch (e) {
      this._warmFree(R);
      return null;
    } finally {
      this._warmRestore(st);
    }
    return R;
  }

  _warmFree(R) {
    const gl = this.gl;
    if (!gl) return;   // destroyed: the context and its objects are gone
    R.target?.destroy();
    for (const t of Object.values(R.tex)) gl.deleteTexture(t);
    for (const a of R.vaos) gl.deleteVertexArray(a);
    for (const b of R.bufs) gl.deleteBuffer(b);
  }

  _warmStep(x, R) {
    const gl = this.gl, P = this.programs;
    let p;
    try {
      p = this._prog(x.kind, x.defines);
    } catch (_) { return false; }
    if (!p || gl.isContextLost()) return false;
    const st = this._warmSave();
    try {
      R.target.bind();
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(true, true, true, true);
      return this._warmDraw(p, x, R);
    } catch (_) {
      return false;
    } finally {
      this._warmRestore(st);
    }
  }

  _warmDraw(p, x, R) {
    const gl = this.gl, d = x.defines, kind = x.kind;
    let draw;
    if (kind === "atom") draw = () => { gl.bindVertexArray(this._atomVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); };
    else if (kind === "bond" || kind === "wire") draw = () => { gl.bindVertexArray(R.bondVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); };
    else if (kind === "mesh" && !d.SPHERES && !d.VOLUME) draw = () => { gl.bindVertexArray(d.SCALAR ? R.meshVaoS : R.meshVao); gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_INT, 0); };
    else if (WARM_POST.has(kind)) draw = () => { gl.bindVertexArray(this._emptyVao); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    else return false;
    const samplers = [];
    const n = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p.program, i);
      if (!info) return false;
      let tex = null;
      if (info.type === gl.SAMPLER_2D) {
        const nm = info.name.replace(/\[0\]$/, "");
        tex = /Depth$/.test(nm) ? R.tex.depth : /^u(Pos|Mode|Ell|Rad|FusedNb|Cells|CellOrder)$/.test(nm) ? R.tex.f32 : R.tex.rgba8;
      } else if (info.type === gl.UNSIGNED_INT_SAMPLER_2D) tex = R.tex.u8;
      else if (info.type === gl.INT_SAMPLER_2D) tex = R.tex.i32;
      else if (isSamplerType(gl, info.type)) return false;   // 3-D, cube, array and shadow samplers: not covered
      else continue;
      if (info.size !== 1 || samplers.length >= WARM_UNITS) return false;
      samplers.push([gl.getUniformLocation(p.program, info.name), tex]);
    }
    const s = warmDrawState(kind, d);
    gl.useProgram(p.program);
    samplers.forEach(([loc, tex], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, i);
    });
    if (s.depth) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(s.depth === "less" ? gl.LESS : gl.LEQUAL); } else gl.disable(gl.DEPTH_TEST);
    gl.depthMask(!!s.depth && s.mask !== false);
    if (!s.blend) gl.disable(gl.BLEND);
    else {
      gl.enable(gl.BLEND);
      if (s.blend === "under") gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE_MINUS_DST_ALPHA, gl.ONE);
      else if (s.blend === "add") gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    try {
      draw();
    } finally {
      for (const [loc] of samplers) gl.uniform1i(loc, 0);
    }
    return true;
  }

  on(type, fn) {
    if (!this._ev.has(type)) this._ev.set(type, new Set());
    this._ev.get(type).add(fn);
    return () => this._ev.get(type)?.delete(fn);
  }

  _emit(type, detail) {
    for (const fn of [...(this._ev.get(type) || [])]) {
      try { fn(detail); } catch (e) { console.error(`viewer listener ${type} failed`, e); }
    }
  }

  onFrame(cb) {
    this._frameCbs.add(cb);
    return () => this._frameCbs.delete(cb);
  }

  _attachApp(app) {
    const offs = [];
    const scene = () => app.scene;
    offs.push(app.on?.("structure-changed", ({ reason } = {}) => {
      const s = scene()?.structure ?? null;
      if (!s) { this.setStructure(null); return; }
      const hidden = scene()?.hidden ?? null;
      if ((reason === "frame" || reason === "vibration") && s === this.structure && s.n === this._n) {
        this.updatePositions(s.pos);
        if (hidden !== this._hidden) this.setHidden(hidden); // unchanged mask: no per-frame flag upload
        return;
      }
      this.setStructure(s, reason === "edit" ? { fit: false } : {});
      this.setHidden(hidden);
      this.setSelection(scene()?.selection ?? null);
    }));
    offs.push(app.on?.("selection-changed", () => this.setSelection(scene()?.selection ?? null)));
    offs.push(app.on?.("visibility-changed", () => this.setHidden(scene()?.hidden ?? null)));
    offs.push(app.on?.("overlays-changed", ({ id } = {}) => this._syncSceneOverlay(id)));
    this._appOffs = offs.filter(Boolean);
  }

  _syncSceneOverlay(id) {
    const obj = this.app?.scene?.overlays?.get(id);
    if (!obj) {
      if (this.meshes.has(id)) this.removeMesh(id);
      if (this.vectors.has(id)) this.removeVectors(id);
      if (this.lines.has(id)) this.removeLines(id);
      return;
    }
    if (obj.type === "mesh") this.addMesh(id, obj);
    else if (obj.type === "vectors") this.addVectors(id, obj);
    else if (obj.type === "lines") this.addLines(id, obj);
  }

  setStructure(s, { fit } = {}) {
    const prev = this.structure;
    const prevN = this._n;
    const n = s ? s.n : 0;
    const otherDoc = !!(prev && s && prev !== s && prev.source?.doc !== s.source?.doc);
    const sameAtoms = !!(prev && s && prevN === n) && !otherDoc;
    this.structure = s || null;
    this._n = n;
    this._pos = new Float32Array(3 * n);
    if (s?.pos) this._pos.set(head(s.pos, 3 * n));
    this._bonds = s?.bonds ? Uint32Array.from(head(s.bonds, s.bonds.length & ~1)) : new Uint32Array(0);
    const m0 = this._bonds.length >> 1;
    this._orders = new Uint8Array(m0).fill(1);
    if (s?.bondOrder) this._orders.set(head(s.bondOrder, m0));
    this._ghost = s?.ghost && s.ghost.length === n ? Uint8Array.from(s.ghost) : null;
    if (this._vib && (this._vib.mode.length !== 3 * n || otherDoc)) this._vib = null;
    if (!sameAtoms) {
      if (this._glassFb) this._glassFb.seen = false;   // a glass fallback is reported again for other atoms
      this._sel = null;
      this._hidden = null;
      this._noPick = null;
      this._colorOverride = null;
      this._alphaOverride = null;
      this._colorLayers?.clear();
      this._radiusOverride = null;
      this._mixedStyles = null;
      this._atomStyle = null;
    }
    const m = this._bonds.length >> 1;
    if (this._bondColorOverride && this._bondColorOverride.length !== 4 * m) this._bondColorOverride = null;
    if (this._bondRadiusOverride && this._bondRadiusOverride.length !== m) this._bondRadiusOverride = null;
    if (!sameAtoms) { this._bondColorOverride = null; this._bondRadiusOverride = null; }
    if (this._hidden && this._hidden.length !== n) this._hidden = null;
    if (this._noPick && this._noPick.length !== n) this._noPick = null;
    this._updateDegrees();
    this._computeAtomAttributes();
    this._buildBondInstances();
    if (this.gl) {
      this._uploadAtoms(true);
      this._uploadBonds();
    }
    this._boundsDirty = true;
    if (this._placement) {
      if (this._placement.structure !== s) this._endPlacement();
      else this._place(true);
    }
    const doFit = fit ?? (!prev || !s || (prev !== s && (prevN !== n || prev.source?.doc !== s.source?.doc)));
    if (s && doFit) this.fit();
    this._emit("structure", { structure: s });
    this.requestRender();
  }

  updatePositions(pos) {
    const n = this._n;
    if (!pos || pos.length < 3 * n) throw new Error("updatePositions: atom count mismatch");
    if (this._placement) { this._place(true); this.requestRender(); return; }   // the board places its own atoms
    if (pos.length === 3 * n && pos instanceof Float32Array) this._pos.set(pos);
    else for (let k = 0; k < 3 * n; k++) this._pos[k] = pos[k];
    if (this.gl) this._uploadPositions();
    this._boundsDirty = true;
    this.requestRender();
  }

  updatePositionsQuantized(u16, origin, scale) {
    if (!u16 || u16.length < 3 * this._n || !origin || origin.length < 3 || !scale || scale.length < 3) {
      throw new Error("updatePositionsQuantized: atom count mismatch");
    }
    if (this._placement) { this._place(true); this.requestRender(); return; }
    dequantizePositions(head(u16, 3 * this._n), origin, scale, this._pos);
    if (this.gl) this._uploadPositions();
    this._boundsDirty = true;
    this.requestRender();
  }

  setStyle(style) {
    this.style = normalizeStyle(style);
    this._applyStyleDerived();
    this._restyle();
  }

  setScreenLook(look) {
    const l = look || {};
    this._look = { background: l.background || null, bondColor: l.bondColor || null, selection: l.selection || null };
    this._applyStyleDerived();
    this.requestRender();
  }

  get screenLook() { return this._look ? { ...this._look } : null; }

  _applyStyleDerived() {
    const s = this.style;
    this._schemeBg = parseColor(s.background, [1, 1, 1, 1]);
    const lb = this._look?.background;
    this._bg = lb ? parseColor(lb, this._schemeBg) : this._schemeBg;
    const fc = s.fog.color ? parseColor(s.fog.color) : this._bg;
    this._fogColor = fc.slice(0, 3);
    this._fogLab = labFromRgb255(this._fogColor.map((v) => Math.round(v * 255)));
    this._screenStyle = lb ? { ...s, background: lb } : s;
    this.overlay.setAxes({ ...s.axes });
    if (this.canvas.style) this.canvas.style.background = lb || s.background;
  }

  setSelection(m) {
    this._sel = toMask(m, this._n);
    this._uploadFlags();
    this.requestRender();
  }

  setUnpickable(m) {
    const k = toMask(m, this._n);
    this._noPick = k && k.some((x) => x) ? Uint8Array.from(k) : null;
    this._uploadFlags();
    this.requestRender();
  }
  _pickMask() {
    const h = this._hidden, u = this._noPick;
    if (!u) return h;
    if (!h) return u;
    const o = new Uint8Array(this._n);
    for (let i = 0; i < this._n; i++) o[i] = h[i] || u[i] ? 1 : 0;
    return o;
  }

  setHidden(m) {
    this._hidden = toMask(m, this._n);
    this._degreesChanged();
    this._uploadFlags();
    this._boundsDirty = true;
    this.requestRender();
  }

  _updateDegrees() {
    const ro = this._bondRadiusOverride;
    this._degrees = bondDegrees(this._n, this._bonds, { hidden: this._hidden, bondHidden: ro ? (b) => ro[b] === -2 : null });
  }

  _degreesChanged() {
    this._updateDegrees();
    const reps = [this.style, ...(this._mixedStyles ? this._mixedStyles.slice(1) : [])].map((s) => s.representation);
    if (!reps.includes("tube") && !reps.includes("wireframe")) return;
    this._computeRadii();
    if (this.gl) this._uploadPositions(); // radii live in the w channel of the position texture
    this._uploadFlags();                  // joint flags
  }

  setAtomColors(rgba) { this.setAtomColorLayer("default", rgba, { order: 0 }); }

  setAtomColorLayer(id, rgba, { order, alphaOnly = false } = {}) {
    const n = this._n;
    const layers = this._colorLayers || (this._colorLayers = new Map());
    if (rgba && rgba.length >= 4 * n && n > 0) {
      const data = Uint8Array.from(rgba.subarray ? rgba.subarray(0, 4 * n) : rgba.slice(0, 4 * n));
      layers.set(id, { order: Number.isFinite(order) ? order : layers.get(id)?.order ?? 0, data, alphaOnly: !!alphaOnly });
    } else {
      layers.delete(id);
    }
    const { rgba: ov, alpha } = compositeColorLayers([...layers.values()], n);
    this._colorOverride = ov;
    this._alphaOverride = alpha;
    this._computeColors();
    this._uploadColors();
    this._uploadFlags();
    this.requestRender();
  }

  setAtomRadii(radii) {
    this._radiusOverride = radii && radii.length >= this._n ? Float32Array.from(radii) : null;
    this._computeRadii();
    if (this.gl) this._uploadPositions();
    this._boundsDirty = true;
    this.requestRender();
  }

  setVdwSpheres(opts) {
    if (!opts || opts.show === false) this._vdw = null;
    else {
      const op = Number.isFinite(+opts.opacity) ? +opts.opacity : 0.25;
      this._vdw = {
        scale: Number.isFinite(+opts.scale) && +opts.scale > 0 ? +opts.scale : 1,
        opacity: Math.min(1, Math.max(0, op)),
        color: opts.color ? parseColor(opts.color) : null,
        table: VDW_TABLES.includes(opts.table) ? opts.table : "elements",
        look: opts.look === "bubbles" ? "bubbles" : "flat",   // missing: the former look (scenes, sessions before it)
      };
      if (this.gl) this._uploadVdwRadii();
    }
    this.requestRender();
  }

  setClipPlanes(list) {
    const out = [];
    for (const q of Array.isArray(list) ? list : []) {
      if (out.length >= MAX_CLIP) break;
      const n = Array.isArray(q?.normal) || ArrayBuffer.isView(q?.normal) ? [+q.normal[0], +q.normal[1], +q.normal[2]] : null;
      const L = n ? Math.hypot(n[0], n[1], n[2]) : 0;
      const d = Number(q?.offset ?? 0);
      if (!(L > 1e-12) || !Number.isFinite(L) || !Number.isFinite(d)) continue;
      out.push({ id: q.id ?? out.length + 1, normal: [n[0] / L, n[1] / L, n[2] / L], offset: d / L, enabled: q.enabled !== false,
        targets: typeof q.targets === "function" ? q.targets : null });
    }
    this._clip = out;
    this._emit("clip-changed", { count: out.length });
    this.requestRender();
  }

  get clipPlanes() { return this._clip.map((q) => ({ ...q, normal: q.normal.slice() })); }

  get vdwShown() { return !!this._vdw; }

  vdwRadii() {
    const w = this._vdw;
    if (!w || !this._n) return null;
    const Z = this.structure?.Z, out = new Float32Array(this._n);
    for (let i = 0; i < this._n; i++) out[i] = tableRadius(w.table, Z ? Z[i] : 6) * w.scale;
    return out;
  }

  clipPlanesFor(id) {
    if (!this._clip?.length) return NO_PLANES;
    const out = [];
    for (const q of this._clip) {
      if (!q.enabled) continue;
      let on = true;
      if (q.targets) { try { on = !!q.targets(id); } catch (_) { on = false; } }
      if (on) out.push(q);
    }
    return out;
  }

  isClipped(id) { return this.clipPlanesFor(id).length > 0; }

  static clipViewPlane(normal, offset, view, out = new Float32Array(4), o = 0) {
    const M = view, n = normal;
    const a = M[0] * n[0] + M[4] * n[1] + M[8] * n[2];
    const b = M[1] * n[0] + M[5] * n[1] + M[9] * n[2];
    const c = M[2] * n[0] + M[6] * n[1] + M[10] * n[2];
    out[o] = a; out[o + 1] = b; out[o + 2] = c;
    out[o + 3] = -(a * M[12] + b * M[13] + c * M[14]) - offset;
    return out;
  }

  static clipSegments(seg, cols, scal, planes, count = seg.length / 6) {
    const S = new Float32Array(6 * Math.max(1, count)), C = cols ? new Float32Array(8 * Math.max(1, count)) : null;
    const V = scal ? new Float32Array(2 * Math.max(1, count)) : null;
    let k = 0;
    const a = new Float64Array(3), b = new Float64Array(3), ca = new Float64Array(4), cb = new Float64Array(4);
    edges: for (let q = 0; q < count; q++) {
      for (let i = 0; i < 3; i++) { a[i] = seg[6 * q + i]; b[i] = seg[6 * q + 3 + i]; }
      if (C) for (let i = 0; i < 4; i++) { ca[i] = cols[8 * q + i]; cb[i] = cols[8 * q + 4 + i]; }
      let va = V ? scal[2 * q] : 0, vb = V ? scal[2 * q + 1] : 0;
      for (const pl of planes) {
        const n = pl.normal;
        const da = n[0] * a[0] + n[1] * a[1] + n[2] * a[2] - pl.offset;
        const db = n[0] * b[0] + n[1] * b[1] + n[2] * b[2] - pl.offset;
        if (da < 0 && db < 0) continue edges;
        if (da >= 0 && db >= 0) continue;
        const t = da / (da - db);              // the crossing, from a toward b
        if (da < 0) {                          // a is cut: move it to the plane
          for (let i = 0; i < 3; i++) a[i] += t * (b[i] - a[i]);
          if (C) for (let i = 0; i < 4; i++) ca[i] += t * (cb[i] - ca[i]);
          va += t * (vb - va);
        } else {                               // b is cut
          for (let i = 0; i < 3; i++) b[i] = a[i] + t * (b[i] - a[i]);
          if (C) for (let i = 0; i < 4; i++) cb[i] = ca[i] + t * (cb[i] - ca[i]);
          vb = va + t * (vb - va);
        }
      }
      for (let i = 0; i < 3; i++) { S[6 * k + i] = a[i]; S[6 * k + 3 + i] = b[i]; }
      if (C) for (let i = 0; i < 4; i++) { C[8 * k + i] = ca[i]; C[8 * k + 4 + i] = cb[i]; }
      if (V) { V[2 * k] = va; V[2 * k + 1] = vb; }
      k++;
    }
    return { seg: S, cols: C, scal: V, count: k };
  }

  _clipUniforms(p, id, fp) {
    const gl = this.gl, u = p.uniforms;
    if (u.uClipN == null) return;
    const list = this._clip?.length ? this.clipPlanesFor(id) : NO_PLANES;
    gl.uniform1i(u.uClipN, list.length);
    if (!list.length) return;
    const a = (this._clipBuf ||= new Float32Array(4 * MAX_CLIP));
    a.fill(0);
    list.forEach((q, i) => Viewer.clipViewPlane(q.normal, q.offset, fp.view, a, 4 * i));
    gl.uniform4fv(u.uClip, a);
  }

  setVibration(v) {
    const src = flat(v?.mode);
    if (!v || !src || src.length < 3 * this._n || !this._n) {
      this._vib = null;
      this._vibNow = 0;   // no stale displacement in frames drawn before the loop runs again (exports, fused joints)
    } else {
      const mode = src instanceof Float32Array ? src.slice(0, 3 * this._n) : Float32Array.from(head(src, 3 * this._n));
      const keep = this._vib && this._vib.mode.length === mode.length;
      const period = Math.max(50, Number.isFinite(v.period_ms) ? v.period_ms : 1000);
      const frozen = keep ? this._vib._frozenPhase : undefined;
      let t0 = keep ? this._vib.t0 : performance.now();
      if (keep && this._vib.paused && !v.paused && Number.isFinite(frozen)) t0 = performance.now() - (frozen * period) / (2 * Math.PI);
      this._vib = {
        mode,
        amplitude: Number.isFinite(v.amplitude) ? v.amplitude : 1,
        period,
        t0,
        paused: !!v.paused,
        phase: Number.isFinite(v.phase) ? v.phase : null,
        _frozenPhase: frozen,
      };
      if (this.gl) this._uploadMode();
    }
    this._boundsDirty = true;
    this.requestRender();
  }

  vibrationOffset(time = performance.now()) {
    const v = this._vib;
    if (!v) return 0;
    if (v.phase != null && v.paused) return v.amplitude * Math.sin(v.phase);
    if (v.paused) return v.amplitude * Math.sin(v._frozenPhase ?? 0);
    const ph = (2 * Math.PI * (time - v.t0)) / v.period;
    v._frozenPhase = ph;
    return v.amplitude * Math.sin(ph);
  }

  atomColors() { return this._baseColors ? this._baseColors.slice() : new Uint8Array(0); }
  atomRadii() { return this._radii ? this._radii.slice() : new Float32Array(0); }

  displayState() {
    const n = this._n, m = this._bonds.length >> 1;
    const copy = (a) => (a ? a.slice() : null);
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const mixed = this._mixedStyles && this._atomStyle
      ? { styles: this._mixedStyles.slice(1).map(clone), assign: this._atomStyle.slice() } : null;
    const w = this._vdw;
    return {
      style: clone(this.style),
      pos: this._pos.slice(0, 3 * n),
      bonds: this._bonds.slice(),
      orders: this._orders.slice(0, m),
      ghost: copy(this._ghost),
      hidden: copy(this._hidden),
      colors: copy(this._colorOverride),
      alpha: copy(this._alphaOverride),
      radii: copy(this._radiusOverride),
      mixed,
      bondColors: copy(this._bondColorOverride),
      bondRadii: copy(this._bondRadiusOverride),
      vdw: w ? { scale: w.scale, opacity: w.opacity, color: w.color ? toHex(w.color) : null, table: w.table, look: w.look } : null,
      periodicBonds: this.periodicBonds === "show" ? "show" : "hide",
    };
  }

  get pixelScale() { return this._pixelScale; }

  setPixelScale(k) {
    const v = Number.isFinite(+k) && +k > 0 ? Math.min(8, Math.max(0.1, +k)) : 1;
    if (v === this._pixelScale) return;
    this._pixelScale = v;
    this.overlay?.requestDraw?.();
    this.requestRender();
  }

  getDisplayedPositions() {
    const k = this._vib ? this._vibNow ?? this.vibrationOffset() : 0;
    if (!k) return this._pos;
    const out = new Float32Array(this._pos.length), m = this._vib.mode;
    for (let i = 0; i < out.length; i++) out[i] = this._pos[i] + k * m[i];
    return out;
  }

  _computeAtomAttributes() {
    this._computeLooks();
    this._computeColors();
    this._computeRadii();
  }

  _styleIndex(i) {
    const a = this._atomStyle;
    if (!a || !this._mixedStyles) return 0;
    const k = a[i];
    return k < this._mixedStyles.length ? k : 0;
  }

  _styleAt(k) { return k ? this._mixedStyles[k] : this.style; }

  _computeLooks() {
    const styles = this._mixedStyles && this._atomStyle ? this._mixedStyles : null;
    const main = partLook(this.style);
    const looks = [main], sigs = [JSON.stringify(main)];
    const of = new Uint8Array(styles ? styles.length : 1);
    for (let k = 1; styles && k < styles.length; k++) {
      const L = partLook(styles[k]), sig = JSON.stringify(L);
      let slot = sigs.indexOf(sig);
      if (slot < 0 && looks.length < 4) { slot = looks.length; looks.push(L); sigs.push(sig); }
      of[k] = slot < 0 ? 0 : slot;
    }
    this._lookOf = of;
    this._looks = looks.length > 1 ? looks : null;
  }

  _lookUniforms(p) {
    const gl = this.gl, u = p.uniforms, looks = this._looks;
    gl.uniform1i(u.uLooks, looks ? 1 : 0);
    if (!looks) return;
    const low = this._lowTier();
    const f = (n) => new Float32Array(4 * n);
    const light = f(4), dir = f(4), line = f(4), lineCol = f(4), grid = f(4), gridCol = f(4), tilt = f(4);
    const bond = f(8), dash = f(16);
    looks.forEach((L, k) => {
      light.set(L.light, 4 * k);
      dir.set([...L.dir, Math.max(0, L.shading)], 4 * k);
      line.set([low ? 0 : L.outline.px, low ? 0 : L.outline.A, L.bond.shade, L.bond.gloss], 4 * k);
      lineCol.set(parseColor(L.outline.color || "#000000").slice(0, 3), 4 * k);
      if (L.grid) {
        grid.set([L.grid.n, L.grid.px, L.grid.frame, 0], 4 * k);
        gridCol.set(parseColor(L.grid.color).slice(0, 3), 4 * k);
        tilt.set(L.grid.tilt, 4 * k);
      }
      bond.set([...L.bond.sel, L.bond.gap, 0], 8 * k);
      dash.set(dashUniforms(L.bond), 16 * k);
    });
    gl.uniform4fv(u.uLookLight, light);
    gl.uniform4fv(u.uLookDir, dir);
    gl.uniform4fv(u.uLookLine, line);
    gl.uniform4fv(u.uLookLineColor, lineCol);
    gl.uniform4fv(u.uLookGrid, grid);
    gl.uniform4fv(u.uLookGridColor, gridCol);
    gl.uniform4fv(u.uLookGridTilt, tilt);
    if (u.uLookBond) gl.uniform4fv(u.uLookBond, bond);
    if (u.uLookDash) gl.uniform4fv(u.uLookDash, dash);
  }

  _computeColors() {
    const n = this._n, s = this.style;
    const Z = this.structure?.Z;
    const c = new Uint8Array(4 * n);
    const cache = new Map();
    const ghostA = Math.round(255 * Math.min(1, Math.max(0, s.ghostOpacity)));
    let nT = 0;
    for (let i = 0; i < n; i++) {
      const z = Z ? Z[i] : 6;
      const k = this._styleIndex(i);
      const key = k * 1024 + z;
      let rgb = cache.get(key);
      if (!rgb) { rgb = elementColor(z, this._styleAt(k)).map((v) => Math.round(v * 255)); cache.set(key, rgb); }
      let a = 255;
      const o = this._colorOverride;
      if (o && o[4 * i + 3] > 0) {
        c[4 * i] = o[4 * i]; c[4 * i + 1] = o[4 * i + 1]; c[4 * i + 2] = o[4 * i + 2]; a = o[4 * i + 3];
      } else {
        c[4 * i] = rgb[0]; c[4 * i + 1] = rgb[1]; c[4 * i + 2] = rgb[2];
      }
      const ao = this._alphaOverride;
      if (ao && ao[4 * i + 3] > 0) a = ao[4 * i + 3];
      if (this._ghost && this._ghost[i]) a = Math.min(a, ghostA);
      c[4 * i + 3] = a;
      if (a < 255) nT++;
    }
    this._baseColors = c;
    this._nTransparent = nT;
  }

  _computeRadii() {
    const n = this._n;
    const Z = this.structure?.Z;
    const r = new Float32Array(n);
    const joint = new Uint8Array(n); // tube joints: no disc of their own in the xyzrender look (round bond caps join)
    const cache = new Map();
    for (let i = 0; i < n; i++) {
      const z = Z ? Z[i] : 6;
      const k = this._styleIndex(i);
      const st = this._styleAt(k);
      const rep = st.representation;
      let v;
      if (rep === "tube") {
        v = this._degrees[i] ? st.bond.radius : Math.max(0.25, 2 * st.bond.radius);
        joint[i] = this._degrees[i] ? 1 : 0;
      }
      else if (rep === "wireframe") v = this._degrees[i] ? 0 : 0.18;
      else {
        const key = k * 1024 + z;
        v = cache.get(key);
        if (v === undefined) { v = atomRadius(z, st); cache.set(key, v); }
      }
      const o = this._radiusOverride;
      if (o && o[i] > 0) v = o[i];
      const sc = this._placement?.radiusScale;       // gallery "Fill each": the copy's factor
      if (sc && sc[i] > 0) v *= sc[i];
      r[i] = v;
    }
    this._radii = r;
    this._joint = joint;
    this._computeEllipsoids();
  }

  _computeEllipsoids() {
    const n = this._n, s = this.structure;
    const styles = [this.style, ...(this._mixedStyles ? this._mixedStyles.slice(1) : [])];
    const lead = styles.find((st) => st?.ellipsoids?.enabled);
    this._ellDirty = true;
    let adp = null, uiso = null, npd = null;
    if (lead && s && n) {
      try { adp = s.adp ?? adpOf(s); uiso = s.uiso ?? uisoOf(s); npd = s.adpNPD ?? npdOf(s); } catch (_) { adp = uiso = npd = null; }
    }
    this._ellWanted = !!(lead && (adp || uiso));
    if (!this._ellWanted || this._placement) {
      this._ell = null;
      this._ellOpts = null;
      this._ellSized = false;
      this.ellipsoidInfo = { count: 0, npd: [], hasData: !!(adp || uiso) };
      return;
    }
    const Z = s.Z, o = this._radiusOverride;
    const shapes = new Set(["ballstick", "spacefill"]);
    const res = buildEllipsoids({
      n, Z, adp, uiso, npd, opts: lead.ellipsoids,
      enabled: (i) => {
        const st = this._styleAt(this._styleIndex(i));
        return !!st?.ellipsoids?.enabled && shapes.has(st.representation) && !(o && o[i] > 0);
      },
    });
    const r = this._radii;
    let sized = false;
    for (let i = 0; i < n; i++) if (Number.isFinite(res.radius[i]) && res.radius[i] > 0) { r[i] = res.radius[i]; sized = true; }
    this._ellSized = sized;
    this._ell = res.count ? res : null;
    this._ellOpts = lead.ellipsoids;
    this.ellipsoidInfo = { count: res.count, npd: res.npd, hasData: res.hasData };
  }

  _uploadEllipsoids() {
    const gl = this.gl;
    this._ellDirty = false;
    if (!gl || !this._ell) return;
    const W = TEX_WIDTH, rows = Math.max(1, this._texRows);
    if (!this._tex.ell || this._ellRows !== rows) {
      if (this._tex.ell) gl.deleteTexture(this._tex.ell);
      this._tex.ell = createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: W, height: 3 * rows });
      this._ellRows = rows;
    }
    const d = new Float32Array(4 * W * 3 * rows), src = this._ell.data;
    for (let i = 0; i < this._n; i++) {
      const x = i & (W - 1), row = Math.floor(i / W);
      for (let k = 0; k < 3; k++) {
        const o = 4 * ((3 * row + k) * W + x), q = 12 * i + 4 * k;
        d[o] = src[q]; d[o + 1] = src[q + 1]; d[o + 2] = src[q + 2]; d[o + 3] = src[q + 3];
      }
    }
    updateTexture(gl, this._tex.ell, { format: gl.RGBA, type: gl.FLOAT, width: W, height: 3 * rows, data: d });
  }

  _ellipsoidUniforms(p, fp) {
    const gl = this.gl, u = p.uniforms;
    const on = !!(this._ell && this._tex.ell && !fp?.points);
    gl.uniform1i(u.uEllip, on ? 1 : 0);
    gl.uniform1i(u.uEll, 8);
    const e = this._ellOpts || DEFAULT_STYLE.ellipsoids;
    gl.uniform1i(u.uMark, !on || e.markings === "none" ? 0 : e.markings === "raised" ? 2 : 1);
    gl.uniform1i(u.uMarkProfile, e.profile === "square" ? 1 : 0);
    gl.uniform1i(u.uMarkColor, e.markColor === "element" ? 1 : 0);
    const raised = e.markings === "raised";
    const mw = raised ? Math.max(0.001, +e.raisedWidth || 0.06) : Math.max(0.001, +e.markWidth || 0.025);
    gl.uniform1f(u.uMarkWidth, mw);
    gl.uniform1f(u.uMarkHeight, this._ellMarkHeight());
    gl.uniform1f(u.uMarkMinPx, fp ? this._minLinePx(fp) : 1);   // R37: thinner markings fade instead of widening
  }

  _ellMarkHeight() {
    const e = this._ellOpts || DEFAULT_STYLE.ellipsoids;
    if (e.markings !== "raised") return 0;
    return Math.max(0.001, +e.raisedWidth || 0.06) * Math.max(0.01, +e.relief || 0.5);
  }

  _buildBondInstances() {
    const s = this.style;
    const mixed = !!(this._atomStyle && this._mixedStyles);
    if ((s.representation === "spacefill" && !mixed) || !this._bonds.length) {
      this._inst = { ends: new Uint32Array(0), params: new Float32Array(0), count: 0 };
    } else {
      this._inst = buildBondInstances({
        n: this._n, bonds: this._bonds, orders: this._orders, Z: this.structure?.Z,
        showOrders: s.bond.showOrders, aromatic: s.bond.aromatic,
      });
    }
    this._computeBondStyles();
  }

  _computeBondStyles() {
    const mixed = !!(this._atomStyle && this._mixedStyles);
    const to255 = (c) => parseColor(c).slice(0, 3).map((v) => Math.round(v * 255));
    const styles = (mixed ? this._mixedStyles : [this.style]).map((st, k) => {
      const b = bondStyleOf(k ? st : this.style, k === 0);
      return { ...b, color: b.color ? to255(b.color) : null };
    });
    const res = bondInstanceStyles({
      inst: this._inst, atomStyle: mixed ? this._atomStyle : null, styles,
      radiusOverride: this._scaledBondRadii(), colorOverride: this._bondColorOverride,
      orderColor: (code) => to255(bondColorForOrder(code || 1, this.style)),
      looks: mixed && this._looks ? this._lookOf : null,
    });
    this._instStyle = res;
    const globalWire = this.style.representation === "wireframe";
    this._bondPasses = res
      ? { cyl: this._hasCode(res, (c) => c > 0 || (c === 0 && !globalWire)), wire: this._hasCode(res, (c) => c === -1 || (c === 0 && globalWire)) }
      : { cyl: !globalWire, wire: globalWire };
  }

  _scaledBondRadii() {
    const ov = this._bondRadiusOverride;
    const sc = this._placement?.radiusScale;
    if (!sc) return ov;
    const m = this._bonds.length >> 1;
    const base = Math.max(1e-3, +this.style?.bond?.radius || 0.1);
    const out = new Float32Array(m);
    for (let b = 0; b < m; b++) {
      const o = ov && b < ov.length ? ov[b] : 0;
      const f = sc[this._bonds[2 * b]] > 0 ? sc[this._bonds[2 * b]] : 1;
      out[b] = o < 0 ? o : (o > 0 ? o : base) * f;
    }
    return out;
  }

  _hasCode(res, pred) {
    for (let w = 0; w < this._inst.count; w++) if (pred(res.style[4 * w])) return true;
    return false;
  }

  setMixedStyles(styles, assign) {
    if (!styles || !styles.length || !assign || assign.length < this._n) {
      this._mixedStyles = null;
      this._atomStyle = null;
    } else {
      this._mixedStyles = [null, ...styles.map((st) => normalizeStyle(st))];
      this._atomStyle = Uint8Array.from(assign.subarray ? assign.subarray(0, this._n) : assign.slice(0, this._n));
    }
    this._restyle();
  }

  setBondColors(rgba) {
    const m = this._bonds.length >> 1;
    this._bondColorOverride = rgba && rgba.length >= 4 * m ? Uint8Array.from(rgba.subarray ? rgba.subarray(0, 4 * m) : rgba.slice(0, 4 * m)) : null;
    this._computeBondStyles();
    if (this.gl) this._uploadBondStyles();
    this.requestRender();
  }

  setBondRadii(radii) {
    const m = this._bonds.length >> 1;
    this._bondRadiusOverride = radii && radii.length >= m ? Float32Array.from(radii.subarray ? radii.subarray(0, m) : radii.slice(0, m)) : null;
    this._computeBondStyles();
    if (this.gl) this._uploadBondStyles();
    this._degreesChanged(); // hidden bonds (−2) no longer make their atoms tube joints
    this._boundsDirty = true;
    this.requestRender();
  }

  _restyle() {
    this._computeAtomAttributes();
    this._buildBondInstances();
    if (this.gl) {
      this._uploadAtoms(false);
      this._uploadBonds();
    }
    this._boundsDirty = true;
    this.requestRender();
  }

  _ensureTextures() {
    const gl = this.gl;
    const rows = Math.max(1, Math.ceil(this._n / TEX_WIDTH));
    if (rows === this._texRows && this._tex.pos) return false;
    for (const t of Object.values(this._tex)) if (t) gl.deleteTexture(t);
    const W = TEX_WIDTH;
    this._tex = {
      pos: createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: W, height: rows }),
      col: createTexture(gl, { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, width: W, height: rows }),
      flags: createTexture(gl, { internalFormat: gl.R8UI, format: gl.RED_INTEGER, type: gl.UNSIGNED_BYTE, width: W, height: rows }),
      mode: null,
    };
    this._texRows = rows;
    this._posBuf = new Float32Array(4 * W * rows);
    return true;
  }

  _uploadAtoms(all) {
    if (!this.gl) return;
    this._ensureTextures();
    this._uploadPositions();
    this._uploadColors();
    this._uploadFlags();
    if (all && this._vib) this._uploadMode();
    if (this._vdw) this._uploadVdwRadii();
  }

  _uploadPositions() {
    const gl = this.gl;
    if (!gl || !this._tex.pos) return;
    const n = this._n, b = this._posBuf, p = this._pos, r = this._radii;
    for (let i = 0; i < n; i++) {
      b[4 * i] = p[3 * i]; b[4 * i + 1] = p[3 * i + 1]; b[4 * i + 2] = p[3 * i + 2]; b[4 * i + 3] = r[i];
    }
    const rows = Math.max(1, Math.ceil(n / TEX_WIDTH));
    updateTexture(gl, this._tex.pos, { format: gl.RGBA, type: gl.FLOAT, width: TEX_WIDTH, height: rows, data: b.subarray(0, 4 * TEX_WIDTH * rows) });
    if (this._ellDirty || (this._ell && !this._tex.ell)) this._uploadEllipsoids();
    this._pickDirty = true;
  }

  _uploadColors() {
    const gl = this.gl;
    if (!gl || !this._tex.col) return;
    const rows = this._texRows;
    const data = new Uint8Array(4 * TEX_WIDTH * rows);
    data.set(this._baseColors);
    updateTexture(gl, this._tex.col, { format: gl.RGBA, type: gl.UNSIGNED_BYTE, width: TEX_WIDTH, height: rows, data });
  }

  _uploadFlags() {
    const n = this._n;
    const f = new Uint8Array(Math.max(1, this._texRows) * TEX_WIDTH);
    const sel = this._sel, hid = this._hidden, col = this._baseColors;
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (hid && hid[i]) v |= 1;
      if (sel && sel[i]) v |= 2;
      if (col[4 * i + 3] < 255) v |= 4;
      if (this._joint && this._joint[i]) v |= 8;
      if (this._noPick && this._noPick[i]) v |= 16;
      if (this._looks) v |= (this._lookOf[this._styleIndex(i)] & 3) << 5;   // look slot (part looks)
      f[i] = v;
    }
    this._flags = f;
    const gl = this.gl;
    if (!gl || !this._tex.flags) return;
    updateTexture(gl, this._tex.flags, { format: gl.RED_INTEGER, type: gl.UNSIGNED_BYTE, width: TEX_WIDTH, height: this._texRows, data: f });
    this._pickDirty = true;
  }

  _uploadMode() {
    const gl = this.gl;
    if (!gl || !this._vib) return;
    const rows = this._texRows;
    if (!this._tex.mode) {
      this._tex.mode = createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: TEX_WIDTH, height: rows });
    }
    const d = new Float32Array(4 * TEX_WIDTH * rows), m = this._vib.mode;
    for (let i = 0; i < this._n; i++) { d[4 * i] = m[3 * i]; d[4 * i + 1] = m[3 * i + 1]; d[4 * i + 2] = m[3 * i + 2]; }
    updateTexture(gl, this._tex.mode, { format: gl.RGBA, type: gl.FLOAT, width: TEX_WIDTH, height: rows, data: d });
  }

  _uploadVdwRadii() {
    const gl = this.gl;
    if (!gl || !this._tex.pos) return;
    const rows = this._texRows;
    if (!this._tex.rad) {
      this._tex.rad = createTexture(gl, { internalFormat: gl.R32F, format: gl.RED, type: gl.FLOAT, width: TEX_WIDTH, height: rows });
    }
    const d = new Float32Array(TEX_WIDTH * rows), Z = this.structure?.Z, table = this._vdw?.table;
    for (let i = 0; i < this._n; i++) d[i] = tableRadius(table, Z ? Z[i] : 6);
    updateTexture(gl, this._tex.rad, { format: gl.RED, type: gl.FLOAT, width: TEX_WIDTH, height: rows, data: d });
  }

  _uploadBonds() {
    const gl = this.gl;
    if (!gl) return;
    if (!this._bondVao) {
      this._bondVao = gl.createVertexArray();
      this._bondEndsBuf = gl.createBuffer();
      this._bondParamsBuf = gl.createBuffer();
      gl.bindVertexArray(this._bondVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bquadBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bondEndsBuf);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_INT, 0, 0);
      gl.vertexAttribDivisor(1, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bondParamsBuf);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this._bondEndsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this._inst.count ? this._inst.ends : new Uint32Array(4), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._bondParamsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this._inst.count ? this._inst.params : new Float32Array(4), gl.STATIC_DRAW);
    this._glassFlagsUpload(false);   // the glass stick flags of the old bond lines: off until the next frame lists them
    this._uploadBondStyles();
    this._pickDirty = true;
  }

  _uploadBondStyles() {
    const gl = this.gl;
    if (!gl || !this._bondVao) return;
    const st = this._instStyle;
    gl.bindVertexArray(this._bondVao);
    if (st) {
      this._bondStyleBuf ??= gl.createBuffer();
      this._bondColorBuf ??= gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bondStyleBuf);
      gl.bufferData(gl.ARRAY_BUFFER, st.style, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(3, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bondColorBuf);
      gl.bufferData(gl.ARRAY_BUFFER, st.color, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.vertexAttribDivisor(4, 1);
    } else {
      gl.disableVertexAttribArray(3);
      gl.disableVertexAttribArray(4);
    }
    gl.bindVertexArray(null);
    this._pickDirty = true;
  }

  _slot(kind, id) {
    const m = this._slots[kind];
    if (m.has(id)) return m.get(id);
    const used = new Set(m.values());
    const max = kind === "vector" ? VECTOR_SLOTS : 0x1ffffffe;
    let s = 1;
    while (s <= max && used.has(s)) s++;
    if (s > max) s = 0;
    m.set(id, s);
    return s;
  }

  _freeSlot(kind, id) {
    this._slots[kind].delete(id);
    this._pickDirty = true; // the cached id pass may still show the freed slot
  }

  addMesh(id, spec) {
    if (spec?.spheres) return this._addSphereMesh(id, spec);
    if (!spec || !spec.positions) throw new Error("addMesh: positions required");
    const pos = flat(spec.positions), nrm = flat(spec.normals), idx = flat(spec.indices);
    const m = {
      id,
      positions: pos instanceof Float32Array ? pos : Float32Array.from(pos),
      normals: nrm ? (nrm instanceof Float32Array ? nrm : Float32Array.from(nrm)) : null,
      indices: idx ? (idx instanceof Uint32Array ? idx : Uint32Array.from(idx)) : null,
      colors: flat(spec.colors) ?? null,
      scalars: spec.scalars ? Float32Array.from(flat(spec.scalars)) : null,
      volume: spec.volume ? normalizeVolume(spec.volume) : null, // validated before the old mesh is released
      slot: 0,
      gpu: null,
    };
    const old = this.meshes.get(id);
    if (old) this._freeMesh(old);
    m.slot = this._slot("mesh", id);
    this._setMeshStyle(m, spec);
    m.vertexAlpha = Viewer._hasVertexAlpha(m.colors, m.positions.length / 3);
    m.bounds = boundsOf(m.positions);
    this.meshes.set(id, m);
    if (this.gl) this._uploadMesh(id, m);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "mesh", id });
    return id;
  }

  _addSphereMesh(id, spec) {
    const sph = normalizeSpheres(spec.spheres, spec.colors, spec.scalars);
    const m = { id, spheres: sph, _fallback: null, volume: spec.volume ? normalizeVolume(spec.volume) : null, slot: 0, gpu: null };
    attachFallback(m);
    const old = this.meshes.get(id);
    if (old) this._freeMesh(old);
    m.slot = this._slot("mesh", id);
    this._setMeshStyle(m, spec);
    m.vertexAlpha = Viewer._hasVertexAlpha(sph.colors, sph.n);
    m.bounds = sphereBounds(sph);
    this.meshes.set(id, m);
    if (this.gl) this._uploadMesh(id, m);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "mesh", id });
    return id;
  }

  get dotShine() {
    const v = Number(this.style?.dots?.shine);
    return Number.isFinite(v) ? Math.max(0, v) : DOT_SHINE_DEFAULT;
  }

  _setMeshStyle(m, spec) {
    const has = (k) => spec[k] !== undefined;
    if (has("color") || !m.color) m.color = parseColor(spec.color ?? "#e08060");
    if (has("opacity") || m.opacity == null) m.opacity = Math.min(1, Math.max(0, spec.opacity ?? 1));
    if (has("wireframe") || m.wireframe == null) m.wireframe = !!spec.wireframe && !m.spheres;
    if (has("doubleSided") || m.doubleSided == null) m.doubleSided = spec.doubleSided !== false;
    if (has("visible") || m.visible == null) m.visible = spec.visible !== false;
    if (has("flipNormals") || m.flip == null) m.flip = spec.flipNormals ? -1 : 1;
    if (has("lit") || m.lit == null) m.lit = spec.lit !== false;
    if (has("specular") || m.specular == null) m.specular = spec.specular ?? 0.35;
    if (has("shininess") || m.shininess == null) m.shininess = spec.shininess ?? 40;
    if (has("pickable") || m.pickable == null) m.pickable = spec.pickable !== false;
    if (has("material") || m.material === undefined) m.material = material(spec.material);
    if (has("scalarRange") || !m.scalarRange) m.scalarRange = spec.scalarRange ?? null;
    if (has("volumeClip") || m.volumeClip == null) m.volumeClip = spec.volumeClip !== false;
    if (has("volumeSmooth") || m.volumeSmooth == null) m.volumeSmooth = !!spec.volumeSmooth;
    if (has("contours") || m.contours === undefined) {
      const c = spec.contours;
      m.contours = c && +c.step > 0 ? { step: +c.step, color: parseColor(c.color ?? "#000000"), opacity: c.opacity ?? 0.6 } : null;
    }
    if (has("ramp") || !m.ramp) m.ramp = (spec.ramp ?? DEFAULT_RAMP).slice(0, 5).map((c) => parseColor(c).slice(0, 3));
    while (m.ramp.length < 5) m.ramp.push(m.ramp[m.ramp.length - 1]);
    if (has("rampPos") || has("ramp") || !m.rampPos) m.rampPos = Viewer._rampPos(spec.rampPos);
    const values = m.spheres ? m.spheres.scalars : m.scalars;   // (not the fallback mesh of a dot cloud)
    if (values && !m.scalarRange) {
      let lo = Infinity, hi = -Infinity;
      for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
      m.scalarRange = [lo, hi];
    }
  }

  static _rampPos(p) {
    const even = [0, 0.25, 0.5, 0.75, 1];
    if (!p || p.length !== 5) return even;
    const a = Array.from(p, Number);
    if (!a.every(Number.isFinite) || a[0] !== 0 || a[4] !== 1 || a.some((x, i) => i && x < a[i - 1])) return even;
    return a;
  }

  static _hasVertexAlpha(c, nv) {
    if (!c || c.length < 4 * nv) return false;
    const lim = c instanceof Uint8Array || c instanceof Uint8ClampedArray ? 255 : 0.999;
    for (let i = 3; i < 4 * nv; i += 4) if (c[i] < lim) return true;
    return false;
  }

  _meshOpaque(m) { return m.opacity >= 0.999 && !m.vertexAlpha && materialOpaque(m.material); }

  updateMesh(id, style) {
    const m = this.meshes.get(id);
    if (!m) return false;
    m.rev = (m.rev || 0) + 1;
    const wasVisible = m.visible;
    this._setMeshStyle(m, style || {});
    if (m.visible !== wasVisible) this._boundsDirty = true;
    if (style?.colors !== undefined || style?.scalars !== undefined || style?.volume !== undefined) {
      if (m.spheres) {
        const sph = m.spheres;
        if (style.colors !== undefined) { const c = flat(style.colors); sph.colors = c && c.length >= 3 * sph.n ? c : null; m.vertexAlpha = Viewer._hasVertexAlpha(sph.colors, sph.n); }
        if (style.scalars !== undefined) { const v = flat(style.scalars); sph.scalars = v && v.length >= sph.n ? Float32Array.from(v) : null; }
        dropFallback(m);
      } else if (style.colors !== undefined) { m.colors = flat(style.colors) ?? null; m.vertexAlpha = Viewer._hasVertexAlpha(m.colors, m.positions.length / 3); }
      if (style.scalars !== undefined) m.scalars = style.scalars ? Float32Array.from(flat(style.scalars)) : null;
      if (style.volume !== undefined) {
        m.volume = style.volume ? normalizeVolume(style.volume) : null;
        if (style.scalarRange === undefined) m.scalarRange = null; // re-derived from the new data
      }
      if (this.gl) { this._freeMesh(m); this._uploadMesh(id, m); }
    }
    this.requestRender();
    this._emit("objects-changed", { kind: "mesh", id });
    return true;
  }

  hasMesh(id) { return this.meshes.has(id); }

  setMeshVisible(id, on) { return this.updateMesh(id, { visible: !!on }); }

  removeMesh(id) {
    const m = this.meshes.get(id);
    if (!m) return false;
    this._freeMesh(m);
    this.meshes.delete(id);
    this._freeSlot("mesh", id);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "mesh", id });
    return true;
  }

  _freeMesh(m) {
    const gl = this.gl;
    if (gl && m.gpu) {
      for (const b of m.gpu.buffers) gl.deleteBuffer(b);
      gl.deleteVertexArray(m.gpu.vao);
      if (m.gpu.wireVao) gl.deleteVertexArray(m.gpu.wireVao);
      if (m.gpu.wireLineVao) gl.deleteVertexArray(m.gpu.wireLineVao);
      this._freeWireClip(m);
      if (m.gpu.vol) gl.deleteTexture(m.gpu.vol);
    }
    m.gpu = null;
  }

  _uploadMesh(id, m) {
    if (m.spheres) { this._uploadSpheres(m); return; }
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [];
    const pb = createBuffer(gl, m.positions);
    buffers.push(pb);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (m.normals && m.normals.length === m.positions.length) {
      const nb = createBuffer(gl, m.normals);
      buffers.push(nb);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    }
    const nv = m.positions.length / 3;
    let vertexColor = false;
    if (m.colors && m.colors.length >= 3 * nv) {
      const c = m.colors;
      let buf;
      if (c instanceof Uint8Array || c instanceof Uint8ClampedArray) {
        const comps = c.length >= 4 * nv ? 4 : 3;
        buf = createBuffer(gl, c);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, comps, gl.UNSIGNED_BYTE, true, 0, 0);
      } else {
        const comps = c.length >= 4 * nv ? 4 : 3;
        buf = createBuffer(gl, c instanceof Float32Array ? c : Float32Array.from(c));
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, comps, gl.FLOAT, false, 0, 0);
      }
      buffers.push(buf);
      vertexColor = true;
    }
    if (m.scalars && m.scalars.length >= nv) {
      const sb = createBuffer(gl, m.scalars);
      buffers.push(sb);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    }
    let count = nv, indexed = false;
    if (m.indices) {
      const ib = createBuffer(gl, m.indices, gl.STATIC_DRAW, gl.ELEMENT_ARRAY_BUFFER);
      buffers.push(ib);
      count = m.indices.length;
      indexed = true;
    }
    gl.bindVertexArray(null);
    m.gpu = { vao, buffers, count, indexed, vertexColor, hasNormals: !!(m.normals && m.normals.length === m.positions.length), hasScalars: !!(m.scalars && m.scalars.length >= nv), wireVao: null, wireCount: 0, pb, vol: null, worldToTex: null };
    if (m.volume) this._uploadVolume(m);
  }

  _uploadSpheres(m) {
    const gl = this.gl, sph = m.spheres;
    const q = quadBuffers(sph);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [];
    buffers.push(createBuffer(gl, q.corners));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.BYTE, false, 0, 0);
    const cb = createBuffer(gl, q.centers);
    buffers.push(cb);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);
    let vertexColor = false;
    if (q.colors) {
      const u8 = q.colors instanceof Uint8Array;
      buffers.push(createBuffer(gl, q.colors));
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, q.colorComps, u8 ? gl.UNSIGNED_BYTE : gl.FLOAT, u8, 0, 0);
      vertexColor = true;
    }
    const hasScalars = !!q.scalars;
    if (hasScalars) {
      buffers.push(createBuffer(gl, q.scalars));
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    }
    buffers.push(createBuffer(gl, q.indices, gl.STATIC_DRAW, gl.ELEMENT_ARRAY_BUFFER));
    gl.bindVertexArray(null);
    m.gpu = { vao, buffers, count: q.indices.length, spheres: true, indexed: true, vertexColor, hasNormals: false, hasScalars,
      wireVao: null, wireCount: 0, pb: cb, vol: null, worldToTex: null };
    if (m.volume) this._uploadVolume(m);
  }

  _uploadVolume(m) {
    const gl = this.gl, v = m.volume;
    const [ni, nj, nk] = v.shape;
    const lim = this.caps.max3DTexture || 2048;
    if (ni > lim || nj > lim || nk > lim) { console.warn(`volume ${v.shape} exceeds the 3-D texture limit ${lim}`); return; }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (this.caps.floatLinear) {
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R32F, nk, nj, ni, 0, gl.RED, gl.FLOAT, v.data);
    } else {
      const h = new Uint16Array(v.data.length);
      for (let q = 0; q < h.length; q++) h[q] = toHalf(v.data[q]);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R16F, nk, nj, ni, 0, gl.RED, gl.HALF_FLOAT, h);
    }
    for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_3D, k, val);
    }
    gl.bindTexture(gl.TEXTURE_3D, null);
    m.gpu.vol = tex;
    m.gpu.worldToTex = volumeTexTransform(v);
    if (!m.scalarRange) {
      let lo = Infinity, hi = -Infinity;
      for (const x of v.data) { if (x < lo) lo = x; if (x > hi) hi = x; }
      m.scalarRange = lo <= hi ? [lo, hi] : [0, 1];
    }
  }

  _meshWire(m) {
    const gl = this.gl;
    if (m.gpu.wireVao) return;
    const e = meshEdges(m.indices, m.positions.length / 3);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.gpu.pb);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const ib = createBuffer(gl, e, gl.STATIC_DRAW, gl.ELEMENT_ARRAY_BUFFER);
    gl.bindVertexArray(null);
    m.gpu.buffers.push(ib);
    m.gpu.wireVao = vao;
    m.gpu.wireCount = e.length;
    const { seg, cols, scal, count: k } = Viewer.meshWireAttributes(e, m.positions, m.gpu.vertexColor ? m.colors : null, m.gpu.hasScalars ? m.scalars : null);
    const L = this._wireLineVao(seg, cols, scal);
    m.gpu.buffers.push(...L.buffers);
    m.gpu.wireLineVao = L.vao;
    m.gpu.wireLineCount = k;
  }

  _wireLineVao(seg, cols, scal) {
    const gl = this.gl, buffers = [];
    const lvao = gl.createVertexArray();
    gl.bindVertexArray(lvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._bquadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const sb = createBuffer(gl, seg);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 24, 12);
    gl.vertexAttribDivisor(2, 1);
    buffers.push(sb);
    if (cols) {                         // MESHWIRE + VCOLOR: aCol (location 3) at A, aColB (5) at B
      const cb = createBuffer(gl, cols);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(3, 1);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(5, 1);
      buffers.push(cb);
    }
    if (scal) {                         // MESHWIRE + SCALAR: aScal (location 6) = values at A, B
      const vb = createBuffer(gl, scal);
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 8, 0);
      gl.vertexAttribDivisor(6, 1);
      buffers.push(vb);
    }
    gl.bindVertexArray(null);
    return { vao: lvao, buffers };
  }

  _wireClipped(m, planes) {
    const sig = planes.map((q) => `${q.normal[0]},${q.normal[1]},${q.normal[2]},${q.offset}`).join(";");
    const g = m.gpu;
    if (g.wireClip?.sig === sig) return g.wireClip;
    this._freeWireClip(m);
    g.wireAttrs ||= Viewer.meshWireAttributes(meshEdges(m.indices, m.positions.length / 3), m.positions, g.vertexColor ? m.colors : null, g.hasScalars ? m.scalars : null);
    const A = g.wireAttrs;
    const c = Viewer.clipSegments(A.seg, A.cols, A.scal, planes, A.count);
    const L = this._wireLineVao(c.seg, c.cols, c.scal);
    g.wireClip = { sig, vao: L.vao, buffers: L.buffers, count: c.count };
    return g.wireClip;
  }

  _freeWireClip(m) {
    const gl = this.gl, w = m.gpu?.wireClip;
    if (!gl || !w) return;
    for (const b of w.buffers) gl.deleteBuffer(b);
    gl.deleteVertexArray(w.vao);
    m.gpu.wireClip = null;
  }

  static meshWireAttributes(edges, positions, colors = null, scalars = null) {
    const k = edges.length >> 1, P = positions, nv = positions.length / 3;
    const seg = new Float32Array(6 * Math.max(1, k));
    for (let q = 0; q < k; q++) {
      const a = 3 * edges[2 * q], b = 3 * edges[2 * q + 1];
      seg[6 * q] = P[a]; seg[6 * q + 1] = P[a + 1]; seg[6 * q + 2] = P[a + 2];
      seg[6 * q + 3] = P[b]; seg[6 * q + 4] = P[b + 1]; seg[6 * q + 5] = P[b + 2];
    }
    let cols = null, scal = null;
    if (colors && colors.length >= 3 * nv) {
      const comps = colors.length >= 4 * nv ? 4 : 3;
      const sc = colors instanceof Uint8Array || colors instanceof Uint8ClampedArray ? 1 / 255 : 1;
      cols = new Float32Array(8 * Math.max(1, k));
      for (let q = 0; q < k; q++) {
        for (let end = 0; end < 2; end++) {
          const v = comps * edges[2 * q + end], o = 8 * q + 4 * end;
          cols[o] = colors[v] * sc; cols[o + 1] = colors[v + 1] * sc; cols[o + 2] = colors[v + 2] * sc;
          cols[o + 3] = comps === 4 ? colors[v + 3] * sc : 1;
        }
      }
    }
    if (scalars && scalars.length >= nv) {
      scal = new Float32Array(2 * Math.max(1, k));
      for (let q = 0; q < k; q++) { scal[2 * q] = scalars[edges[2 * q]]; scal[2 * q + 1] = scalars[edges[2 * q + 1]]; }
    }
    return { seg, cols, scal, count: k };
  }

  static meshWireDefines(g) {
    const d = {};
    if (g?.vertexColor) d.VCOLOR = 1;
    if (g?.vol) d.VOLUME = 1;
    else if (g?.hasScalars) d.SCALAR = 1;
    return Object.keys(d).length ? { MESHWIRE: 1, ...d } : {};
  }

  addVectors(id, spec) {
    const old = this.vectors.get(id);
    if (old) this._freeSimple(old);
    const vecs = Float32Array.from(flat(spec.vectors) ?? []);
    const k = Math.floor(vecs.length / 3);
    const v = {
      id, k, vectors: vecs,
      origins: spec.origins ? Float32Array.from(flat(spec.origins)) : null,
      atoms: spec.atoms ? Float32Array.from(spec.atoms) : null,
      colors: spec.colors ? Uint8Array.from(flat(spec.colors)) : null,
      color: parseColor(spec.color ?? "#1f5fd6"),
      radius: spec.radius ?? 0.06,
      headScale: spec.headScale ?? 1,
      scale: spec.scale ?? 1,
      minLength: spec.minLength ?? 0,
      anchor: spec.anchor === "center" ? 1 : 0,
      visible: spec.visible !== false,
      slot: this._slot("vector", id),
      gpu: null,
    };
    this.vectors.set(id, v);
    if (this.gl) this._uploadVectors(id, v);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "vectors", id });
    return id;
  }

  removeVectors(id) {
    const v = this.vectors.get(id);
    if (!v) return false;
    this._freeSimple(v);
    this.vectors.delete(id);
    this._freeSlot("vector", id);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "vectors", id });
    return true;
  }

  _freeSimple(o) {
    const gl = this.gl;
    if (gl && o.gpu) {
      for (const b of o.gpu.buffers) gl.deleteBuffer(b);
      gl.deleteVertexArray(o.gpu.vao);
    }
    o.gpu = null;
  }

  _uploadVectors(id, v) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const buffers = [];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._arrowBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    const inst = (loc, data, size, type = gl.FLOAT, norm = false) => {
      const b = createBuffer(gl, data);
      buffers.push(b);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
      gl.vertexAttribDivisor(loc, 1);
    };
    inst(1, v.origins && v.origins.length >= 3 * v.k ? v.origins : new Float32Array(3 * Math.max(1, v.k)), 3);
    inst(2, v.k ? v.vectors : new Float32Array(3), 3);
    if (v.colors && v.colors.length >= 4 * v.k) inst(3, v.colors, 4, gl.UNSIGNED_BYTE, true);
    if (v.atoms && v.atoms.length >= v.k) inst(4, v.atoms, 1);
    gl.bindVertexArray(null);
    v.gpu = { vao, buffers, hasColors: !!(v.colors && v.colors.length >= 4 * v.k), hasAtoms: !!(v.atoms && v.atoms.length >= v.k) };
  }

  addLines(id, spec) {
    const old = this.lines.get(id);
    if (old) this._freeSimple(old);
    const pos = spec.positions ? Float32Array.from(flat(spec.positions)) : null;
    const atoms = spec.atoms ? Float32Array.from(flat(spec.atoms)) : null;
    const k = atoms ? Math.floor(atoms.length / 2) : pos ? Math.floor(pos.length / 6) : 0;
    const dash = spec.dash ?? (spec.dashed ? [6, 4] : null);
    const l = {
      id, k, positions: pos, atoms,
      colors: spec.colors ? Uint8Array.from(flat(spec.colors)) : null,
      color: parseColor(spec.color ?? "#202020"),
      width: spec.width ?? 1.5,
      dash: dash ? [Math.max(0.5, dash[0]), Math.max(0, dash[1])] : [0, 0],
      onTop: !!spec.onTop,
      fog: !!spec.fog,
      visible: spec.visible !== false,
      gpu: null,
    };
    this.lines.set(id, l);
    if (this.gl) this._uploadLines(id, l);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "lines", id });
    return id;
  }

  removeLines(id) {
    const l = this.lines.get(id);
    if (!l) return false;
    this._freeSimple(l);
    this.lines.delete(id);
    this._boundsDirty = true;
    this.requestRender();
    this._emit("objects-changed", { kind: "lines", id });
    return true;
  }

  addTexts(id, spec = {}) {
    const raw = Array.isArray(spec.texts) ? spec.texts : [];
    const texts = raw.map((t) => String(t ?? ""));
    const atoms = spec.atoms ? Int32Array.from(flat(spec.atoms) ?? []) : null;
    const pos = !atoms && spec.positions ? Float32Array.from(flat(spec.positions) ?? []) : null;
    const k = Math.min(texts.length, atoms ? atoms.length : pos ? Math.floor(pos.length / 3) : 0);
    const num = (v, d) => (Number.isFinite(+v) ? +v : d);
    const colors = Array.isArray(spec.colors) && spec.colors.length >= k ? spec.colors.slice(0, k).map((c) => parseColor(c, [0.13, 0.13, 0.13, 1])) : null;
    const t = {
      id, k, texts: texts.slice(0, k), positions: pos, atoms,
      color: parseColor(spec.color ?? "#202020", [0.13, 0.13, 0.13, 1]), colors,
      size: Math.max(4, Math.min(96, num(spec.size, 12))), bold: spec.bold !== false,
      dx: num(spec.dx, 6), dy: num(spec.dy, -6),
      halo: spec.halo === null || spec.halo === false ? null : parseColor(spec.halo ?? "#ffffff", [1, 1, 1, 1]),
      stack: spec.stack !== false, visible: spec.visible !== false, align: spec.align === "center" ? "center" : "left",
    };
    this.texts.set(id, t);
    this.overlay?.requestDraw?.();
    this.requestRender();
    this._emit("objects-changed", { kind: "texts", id });
    return id;
  }

  removeTexts(id) {
    if (!this.texts.delete(id)) return false;
    this.overlay?.requestDraw?.();
    this.requestRender();
    this._emit("objects-changed", { kind: "texts", id });
    return true;
  }

  _drawTexts(ctx, frame) {
    if (!this.texts.size) return;
    const k = frame.pixelScale || 1;
    const css = (c) => `rgba(${Math.round(255 * c[0])}, ${Math.round(255 * c[1])}, ${Math.round(255 * c[2])}, ${c[3] ?? 1})`;
    for (const t of this.texts.values()) {
      if (!t.visible || !t.k) continue;
      let scr = null;
      if (t.positions) scr = frame.project(t.positions);
      const size = t.size * k;
      ctx.save();
      ctx.font = `${t.bold ? "bold " : ""}${+size.toFixed(2)}px Segoe UI, Arial, sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 3 * k;
      const used = [];
      for (let i = 0; i < t.k; i++) {
        const text = t.texts[i];
        if (!text) continue;
        let p;
        if (t.atoms) {
          const a = t.atoms[i];
          if (!(a >= 0) || (this._hidden && this._hidden[a])) continue;
          p = frame.atomScreen(a);
        } else p = [scr[3 * i], scr[3 * i + 1], scr[3 * i + 2]];
        if (!p || !(p[2] >= 0) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        const w = ctx.measureText(text).width, x = p[0] + t.dx * k - (t.align === "center" ? w / 2 : 0);
        let y = p[1] + t.dy * k;
        if (t.stack) for (let s = 0; s < 4 && used.some((u) => x < u.x + u.w && x + w > u.x && Math.abs(y - u.y) < size + 2 * k); s++) y += size + 3 * k;
        used.push({ x, y, w });
        if (t.halo) { ctx.strokeStyle = css(t.halo); ctx.strokeText(text, x, y); }
        ctx.fillStyle = css(t.colors ? t.colors[i] : t.color);
        ctx.fillText(text, x, y);
        if (!frame.export) frame.report?.({ x0: x - 2 * k, y0: y - size * 0.6 - 2 * k, x1: x + w + 2 * k, y1: y + size * 0.6 + 2 * k });
      }
      ctx.restore();
    }
  }

  _uploadLines(id, l) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const buffers = [];
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._bquadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const k = Math.max(1, l.k);
    const pos = l.positions && l.positions.length >= 6 * l.k ? l.positions : new Float32Array(6 * k);
    const pb = createBuffer(gl, pos);
    buffers.push(pb);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 24, 12);
    gl.vertexAttribDivisor(2, 1);
    if (l.colors && l.colors.length >= 4 * l.k) {
      const cb = createBuffer(gl, l.colors);
      buffers.push(cb);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.vertexAttribDivisor(3, 1);
    }
    if (l.atoms) {
      const ab = createBuffer(gl, l.atoms);
      buffers.push(ab);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(4, 1);
    }
    gl.bindVertexArray(null);
    l.gpu = { vao, buffers, hasColors: !!(l.colors && l.colors.length >= 4 * l.k), hasAtoms: !!l.atoms };
  }

  _cameraChanged() {
    if (this._placement) this._place(false);
    this._viewVersion++;
    this._pickDirty = true;
    this.requestRender();
  }

  markMoving() { this._markMoving(); }

  _markMoving() {
    this._movingUntil = performance.now() + IDLE_MS;
    clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => this.requestRender(), IDLE_MS + 20);
  }

  _startInertia(dx, dy, speed) {
    this._inertia = { dx, dy, speed, last: performance.now() };
    this.requestRender();
  }

  _stopInertia() { this._inertia = null; }

  _visibleRadii() {
    return this._radii;
  }

  setPlacement(spec) {
    const was = !!this._placement;
    const scaleBefore = this._placement?.radiusScale || null;
    this._placement = spec && typeof spec.place === "function" && spec.structure && spec.structure === this.structure ? { ...spec, key: "" } : null;
    if ((this._placement?.radiusScale || null) !== scaleBefore || (this._ellWanted && was !== !!this._placement)) this._rescaleRadii();
    if (this._placement) this._place(true);
    if (was || this._placement) this._emit("placement", { active: !!this._placement });
    this._pickDirty = true;
    this.requestRender();
    return !!this._placement;
  }

  get placement() { return this._placement; }

  refreshPlacement() {
    if (!this._placement) return;
    this._place(true);
    this._pickDirty = true;
    this.requestRender();
  }

  _rescaleRadii() {
    this._computeRadii();
    this._computeBondStyles();
    if (this.gl) { this._uploadPositions(); this._uploadBondStyles?.(); }
    this._boundsDirty = true;
  }

  _endPlacement() {
    if (!this._placement) return;
    const scaled = !!this._placement.radiusScale;
    this._placement = null;
    if (scaled || this._ellWanted) this._rescaleRadii();
    this._emit("placement", { active: false });
  }

  _place(force) {
    const p = this._placement;
    if (!p) return;
    const c = this.camera;
    const r = c.rotation, o = c.center;
    const key = `${r[0]},${r[1]},${r[2]},${r[3]}|${o[0]},${o[1]},${o[2]}`;
    if (!force && key === p.key) return;
    p.key = key;
    try { p.place(c, this._pos); } catch (e) { console.error("placement failed", e); }
    if (this.gl) this._uploadPositions();
    this._boundsDirty = true;
  }

  fit(opts = {}) {
    if (this._placement?.fit) { this._syncSize(); return this._placement.fit(opts); }
    const margin = opts.margin ?? 0.8;
    this._syncSize();
    if (this._n) {
      let any = false;
      if (this._hidden) { for (let i = 0; i < this._n; i++) if (!this._hidden[i]) { any = true; break; } } else any = true;
      if (any) {
        let radii = this.style.representation === "wireframe" ? null : this._radii;
        let pts = this.getDisplayedPositions(), mask = this._hidden;
        let fitCell = this.fitCell;
        if (typeof fitCell === "function") { try { fitCell = fitCell(this.structure); } catch (_) { fitCell = true; } }
        const corners = fitCell === false ? null : this._cellCorners();
        if (corners) {
          const n3 = 3 * this._n;
          const all = new Float32Array(n3 + corners.length);
          all.set(pts.subarray(0, n3));
          all.set(corners, n3);
          pts = all;
          if (radii) { const r = new Float32Array(this._n + 8); r.set(radii.subarray(0, this._n)); radii = r; }
          if (mask) { const m = new Uint8Array(this._n + 8); m.set(mask.subarray(0, this._n)); mask = m; }
        }
        this.camera.fitPoints(pts, { radii, mask, margin });
        return;
      }
    }
    const b = this._contentBounds(false);
    if (b.count) this.camera.fitBounds(b, { margin });
  }

  _cellCorners() {
    const st = this.structure;
    const c = st?.cell;
    if (!c || c.length < 9) return null;
    const cell = usableCell(c, st.n);
    if (!cell) return null;
    const cnt = Array.isArray(st.extra?.cell_counts) ? st.extra.cell_counts : [1, 1, 1];
    const v = [0, 1, 2].map((k) => [cell[3 * k], cell[3 * k + 1], cell[3 * k + 2]].map((x) => x * (Number(cnt[k]) || 1)));
    if (v.some((r) => !r.every(Number.isFinite) || !(Math.hypot(...r) > 1e-6))) return null;
    const out = new Float32Array(24);
    for (let m = 0; m < 8; m++) for (let d = 0; d < 3; d++) out[3 * m + d] = ((m & 1) ? v[0][d] : 0) + ((m & 2) ? v[1][d] : 0) + ((m & 4) ? v[2][d] : 0);
    return out;
  }

  _contentBounds(includeAtoms = true) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    const merge = (b) => {
      if (!b || !b.count) return;
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.min[k]); hi[k] = Math.max(hi[k], b.max[k]); }
      count += b.count;
    };
    if (includeAtoms && this._n) {
      const n = this._n;
      if (n > 200000) {
        const stride = Math.ceil(n / 50000);
        const sub = new Float32Array(3 * Math.ceil(n / stride));
        let w = 0;
        for (let i = 0; i < n; i += stride) { sub[3 * w] = this._pos[3 * i]; sub[3 * w + 1] = this._pos[3 * i + 1]; sub[3 * w + 2] = this._pos[3 * i + 2]; w++; }
        const b = boundsOf(sub.subarray(0, 3 * w));
        const pad = 0.05 * b.radius + 3;
        merge({ min: b.min.map((v) => v - pad), max: b.max.map((v) => v + pad), count: b.count });
      } else {
        merge(boundsOf(this._pos, { mask: this._hidden, radii: this._radii }));
      }
      if (this._vib) {
        let mx = 0;
        const m = this._vib.mode;
        for (let i = 0; i < m.length; i++) mx = Math.max(mx, Math.abs(m[i]));
        const a = mx * Math.abs(this._vib.amplitude);
        for (let k = 0; k < 3; k++) { lo[k] -= a; hi[k] += a; }
      }
    }
    for (const m of this.meshes.values()) if (m.visible) merge(m.bounds);
    for (const v of this.vectors.values()) {
      if (!v.visible || !v.origins) continue;
      const tips = new Float32Array(v.origins.length);
      for (let i = 0; i < tips.length; i++) tips[i] = v.origins[i] + v.vectors[i] * v.scale;
      merge(boundsOf(v.origins));
      merge(boundsOf(tips));
    }
    for (const l of this.lines.values()) if (l.visible && l.positions) merge(boundsOf(l.positions));
    if (!count) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 5, count: 0 };
    const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = 0.5 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    return { min: lo, max: hi, center, radius, count };
  }

  _updateSceneBounds() {
    if (!this._boundsDirty) return;
    const b = this._contentBounds(true);
    this._bounds = b;
    this.camera.setScene(b.center, Math.max(b.radius, 1));
    this._boundsDirty = false;
  }

  project(points) { return this.camera.project(points); }

  projectAtoms(indices = null) {
    const pos = this.getDisplayedPositions();
    if (!indices) return this.camera.project(pos);
    const sub = new Float32Array(3 * indices.length);
    indices.forEach((i, k) => { sub[3 * k] = pos[3 * i]; sub[3 * k + 1] = pos[3 * i + 1]; sub[3 * k + 2] = pos[3 * i + 2]; });
    return this.camera.project(sub);
  }

  atomsInRect(rect) { return atomsInRect(this.projectAtoms(), rect, { hidden: this._pickMask() }); }

  atomOutline(i, cam = this.camera) {
    const n = this._n;
    if (!(i >= 0 && i < n) || (this._hidden && this._hidden[i])) return null;
    const k = this._vib ? this._vibNow ?? this.vibrationOffset() : 0, md = k ? this._vib.mode : null;
    const x = +this._pos[3 * i] + (md ? k * md[3 * i] : 0), y = +this._pos[3 * i + 1] + (md ? k * md[3 * i + 1] : 0),
      z = +this._pos[3 * i + 2] + (md ? k * md[3 * i + 2] : 0);
    const c = cam.projectPoint([x, y, z]);
    if (!c || !(c[2] >= 0)) return null;
    const E = this._ell;
    const d = E && E.kind && E.kind[i] === 1 ? E.data : null;
    const r = this._radii && this._radii.length === n ? +this._radii[i] || 0 : 0;
    const m = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      let ax = 0, ay = 0, az = 0;
      if (d) { const o = 12 * i + 4 * k, s = d[o + 3]; ax = d[o] * s; ay = d[o + 1] * s; az = d[o + 2] * s; } else if (k === 0) ax = r; else if (k === 1) ay = r; else az = r;
      const p = cam.projectPoint([x + ax, y + ay, z + az]);
      if (!p) continue;
      const ux = p[0] - c[0], uy = p[1] - c[1];
      m[0] += ux * ux; m[1] += ux * uy; m[2] += uy * uy;
    }
    const h = 0.5 * (m[0] + m[2]);
    const q = Math.sqrt(Math.max(0.25 * (m[0] - m[2]) ** 2 + m[1] * m[1], 0));
    return { cx: c[0], cy: c[1], a: Math.sqrt(Math.max(h + q, 0)), b: Math.sqrt(Math.max(h - q, 0)), angle: 0.5 * Math.atan2(2 * m[1], m[0] - m[2]), m, depth: c[2] };
  }

  atomsInPolygon(poly) { return atomsInPolygon(this.projectAtoms(), poly, { hidden: this._pickMask() }); }

  _overlayFrame(isExport, cam = this.camera, scale = 1, width = null, height = null) {
    let cachedPos = null;
    const pos = () => (cachedPos ??= this.getDisplayedPositions());
    return {
      width: width ?? cam.width,
      height: height ?? cam.height,
      scale,
      pixelScale: this._pixelScale ?? 1,   // setPixelScale: drawers that size text or lines in px multiply by it
      export: isExport,
      viewer: this,
      camera: cam,
      style: isExport ? this.style : this._screenStyle || this.style,
      project: (pts) => cam.project(pts),
      atomScreen: (i) => {
        const p = pos();
        return cam.projectPoint([p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
      },
    };
  }

  requestRender() {
    this._pickDirty = true;
    if (this._raf || this._destroyed) return;
    this._raf = requestAnimationFrame((t) => this._frame(t));
  }

  setQuality({ tier = "auto" } = {}) {
    this._qualityTier = tier;
    this.requestRender();
  }

  _hasLayoutBox() { return !!(this.canvas.clientWidth && this.canvas.clientHeight); }

  _syncSize() {
    const c = this.canvas;
    let dpr = (c.ownerDocument?.defaultView || window).devicePixelRatio || 1;
    let cssW = c.clientWidth, cssH = c.clientHeight;
    if (!cssW || !cssH) {
      if (this._hadLayout) { cssW = this._cssW; cssH = this._cssH; dpr = this._dpr; }
      else { cssW = c.width || 300; cssH = c.height || 150; dpr = 1; }
    } else {
      this._hadLayout = true;
    }
    cssW = Math.max(1, cssW); cssH = Math.max(1, cssH);
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this._dpr = dpr;
    this._cssW = cssW;
    this._cssH = cssH;
    if (this.camera.width !== cssW || this.camera.height !== cssH) {
      this.camera.setViewport(cssW, cssH);
      this._pickDirty = true;
    }
    this.overlay.syncSize(cssW, cssH, dpr);
  }

  _lowTier() {
    return this._qualityTier === "low" || (this._qualityTier === "auto" && this.info.software);
  }

  _chooseSS(moving) {
    const q = this.style.quality.supersample;
    const W = this.canvas.width, H = this.canvas.height, px = W * H;
    const maxT = Math.min(this.caps.maxTexture, this.caps.maxRenderbuffer, 8192);
    let ss;
    if (this._lowTier()) ss = moving && px > 1.2e6 ? 0.5 : 1; // software rendering: half resolution while moving (PERF-011)
    else if (moving && this._fastMotion()) ss = 0.5;
    else if (q !== "auto" && Number.isFinite(+q)) ss = Math.max(1, Math.min(4, Math.round(+q)));
    else if (this._qualityTier === "high") ss = px * 4 <= 24e6 ? 2 : 1;
    else if (moving) ss = this._n < 20000 && px * 4 <= 8e6 ? 2 : 1;
    else ss = px * 4 <= 18e6 && this._n < 400000 ? 2 : 1;
    while (ss > 1 && (W * ss > maxT || H * ss > maxT)) ss--;
    return ss;
  }

  _fastMotion() {
    return this._halfResMotion !== false && this.style.quality.fastMotion !== false && this._motion.fast;
  }

  _paceMotion(now, moving) {
    const m = this._motion;
    if (!moving) { m.last = 0; m.slow = 0; m.fast = false; return; }
    if (m.last && now - m.last < IDLE_MS) m.slow = now - m.last > SLOW_FRAME_MS ? m.slow + 1 : Math.max(0, m.slow - 1);
    if (m.slow >= 3) m.fast = true;
    m.last = now;
  }

  _lod(cam, moving) {
    const rep = this.style.representation;
    if (rep === "points") return { points: true, lines: false };
    if (rep === "wireframe") return { points: false, lines: false };
    const n = this._n;
    if (n < 20000) return { points: false, lines: false };
    const px = medianOf(this._radii) / cam.pixelSize(null);
    const points = (moving && n > 600000) || px < this.style.quality.lodPointsBelowPx;
    const lines = points && rep === "tube";
    return { points, lines, bondPx: (this.style.bond.radius * 2) / cam.pixelSize(null) };
  }

  _frameParams(cam, targetW, targetH, pxRatio, tile, moving, ss = 1, k = 1) {
    this._updateSceneBounds();
    const view = cam.viewMatrix();
    const proj = cam.projMatrix(tile);
    const [near, far] = cam.nearFar();
    const ortho = !cam.isPerspective;
    const pixelScale = (ortho ? (2 * cam.halfHeight) / cam.height : (2 * cam.halfHeight) / cam.height / cam.distance) * k;
    const sc = cam.sceneCenter, R = cam.sceneRadius;
    const zc = view[2] * sc[0] + view[6] * sc[1] + view[10] * sc[2] + view[14];
    let zFront = zc + R, zBack = zc - R;
    let dofFront = zFront, dofBack = zBack;
    const tr = this._placement?.fogRange?.({ view, mode: "linear", camera: cam });
    if (tr && Number.isFinite(tr.zFront) && Number.isFinite(tr.zBack) && tr.zFront > tr.zBack) {
      dofFront = tr.zFront;
      dofBack = tr.zBack;
    }
    if (this.style.fog.mode === "xyzrender" && this._n && this._n <= 50000) {
      const p = this.getDisplayedPositions();
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < this._n; i++) {
        const z = view[2] * p[3 * i] + view[6] * p[3 * i + 1] + view[10] * p[3 * i + 2] + view[14];
        if (z < lo) lo = z;
        if (z > hi) hi = z;
      }
      if (hi >= lo) { zFront = hi; zBack = lo; }
    }
    const fr = this._placement?.fogRange?.({ view, mode: this.style.fog.mode, camera: cam });
    if (fr && Number.isFinite(fr.zFront) && Number.isFinite(fr.zBack) && fr.zFront > fr.zBack) { zFront = fr.zFront; zBack = fr.zBack; }
    const lod = this._lod(cam, moving);
    return {
      cam, view, proj, near, far, ortho, pixelScale, pxRatio, tile, ss,
      targetW, targetH, logicalW: targetW / pxRatio, logicalH: targetH / pxRatio,
      zFront, zBack, dofFront, dofBack, moving,
      bg: this._bg, fogColor: this._fogColor, fogLab: this._fogLab, // exports with another background override these
      look: this._look ?? null,                                       // on-screen look (exports set null)
      vib: this._vibNow ?? 0,
      points: lod.points, lodLines: lod.lines, lodBondPx: lod.bondPx,
    };
  }

  _minLinePx(fp) { return (fp.ss || 1) / (fp.pxRatio || 1); }

  _common(p, fp) {
    const gl = this.gl, u = p.uniforms, s = this.style;
    gl.useProgram(p.program);
    gl.uniformMatrix4fv(u.uView, false, fp.view);
    gl.uniformMatrix4fv(u.uProj, false, fp.proj);
    gl.uniform1i(u.uOrtho, fp.ortho ? 1 : 0);
    gl.uniform1f(u.uPixelScale, fp.pixelScale);
    gl.uniform1f(u.uPxRatio, fp.pxRatio);
    gl.uniform1f(u.uNear, fp.near);
    gl.uniform1f(u.uVib, fp.vib);
    gl.uniform1i(u.uPos, 0);
    gl.uniform1i(u.uMode, 1);
    gl.uniform1i(u.uCol, 2);
    gl.uniform1i(u.uFlags, 3);
    gl.uniform1i(u.uShading, SHADING_CODE[s.shading] ?? 0);
    const L = s.lightDirection, ll = Math.hypot(L[0], L[1], L[2]) || 1;
    gl.uniform3f(u.uLightDir, L[0] / ll, L[1] / ll, L[2] / ll);
    if (u.uAtomMat || u.uBondMat) {
      const m = this._materials(), ca = MATERIAL_CODE[m.atom] ?? 0, cb = MATERIAL_CODE[m.bond] ?? 0;
      if (u.uAtomMat) { gl.uniform1i(u.uAtomMat, ca); gl.uniform1i(u.uJointMat, cb); }
      if (u.uBondMat) gl.uniform1i(u.uBondMat, cb);
    }
    gl.uniform1f(u.uAmbient, s.ambient);
    gl.uniform1f(u.uDiffuse, s.diffuse);
    gl.uniform1f(u.uSpecular, s.specular);
    gl.uniform1f(u.uShininess, s.shininess);
    gl.uniform1i(u.uFogMode, s.fog.enabled ? (s.fog.mode === "xyzrender" ? 2 : 1) : 0);
    gl.uniform3fv(u.uFogColor, fp.fogColor ?? this._fogColor);
    gl.uniform3fv(u.uFogLab, fp.fogLab ?? this._fogLab);
    gl.uniform1f(u.uFogStart, s.fog.start);
    gl.uniform1f(u.uFogStrength, s.fog.strength);
    gl.uniform1f(u.uZFront, fp.zFront);
    gl.uniform1f(u.uZBack, fp.zBack);
    const fo = fp.fogOverride;        // surface layer (renderLayer): the depth cue of the vector picture (fogUniforms)
    if (fo) {
      gl.uniform1i(u.uFogMode, fo.mode);
      gl.uniform3fv(u.uFogColor, fo.color);
      gl.uniform3fv(u.uFogLab, fo.lab);
      gl.uniform1f(u.uFogStart, fo.start);
      gl.uniform1f(u.uFogStrength, fo.strength);
      gl.uniform1f(u.uZFront, fo.zFront);
      gl.uniform1f(u.uZBack, fo.zBack);
    }
    gl.uniform1i(u.uFogToAlpha, fp.fogToAlpha ? 1 : 0);
    gl.uniform3fv(u.uSelColor, parseColor(fp.look?.selection?.color ?? s.selectionColor).slice(0, 3));
    gl.uniform1f(u.uSelTint, s.selection.mode === "halo" ? 0 : s.selection.tint);
  }

  _bindAtomTextures() {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this._tex.ell || this._dummyMode);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this._tex.pos);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this._tex.mode || this._dummyMode);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this._tex.col);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this._tex.flags);
    gl.activeTexture(gl.TEXTURE0 + FUSED_UNIT); gl.bindTexture(gl.TEXTURE_2D, this._fusedTex || this._dummyMode);
    gl.activeTexture(gl.TEXTURE0);
  }

  _outlineUniforms(p) {
    const gl = this.gl, u = p.uniforms, o = this.style.outline;
    const on = o.enabled && !this._lowTier();
    gl.uniform1f(u.uOutlinePx, on && o.units === "px" ? o.width : 0);
    gl.uniform1f(u.uOutlineWorld, on && o.units === "A" ? o.width : 0);
    gl.uniform3fv(u.uOutlineColor, parseColor(o.color).slice(0, 3));
  }

  _drawAtoms(fp, pass, pick, haloOnly = false, glass = 0, fused = false, bubble = false) {
    const gl = this.gl, s = this.style;
    if (!this._n) return;
    if (haloOnly && fp.points) return;
    if (fp.points && !pick) {
      const p = this._prog("points");
      this._common(p, fp);
      gl.uniform1i(p.uniforms.uPass, pass);
      gl.uniform1f(p.uniforms.uMaxPoint, this.caps.pointSizeRange[1] || 64);
      gl.bindVertexArray(this._emptyVao);
      gl.drawArrays(gl.POINTS, 0, this._n);
      return;
    }
    const p = this._prog("atom", pick ? { PICK: 1 } : haloOnly ? { HALO_ONLY: 1 }
      : fused ? (glass ? { GLASS: 1, FUSED: 1, NO_DERIV: 1 } : { FUSED: 1, NO_DERIV: 1 }) : glass ? (bubble ? { GLASS: 1, BUBBLE: 1 } : { GLASS: 1 }) : {});
    this._common(p, fp);
    const u = p.uniforms;
    const disc = s.shading === "xyzrender" ? 1 : 0;
    if (u.uFusedNb) gl.uniform1i(u.uFusedNb, FUSED_UNIT);
    if (u.uFused) gl.uniform1i(u.uFused, fp.fused && pass === 0 && !pick && !haloOnly && !glass && !fused ? 1 : 0);
    if (fused) this._fusedUniforms(p, fp);
    gl.uniform1i(u.uPass, pass);
    const gb = fp.glass ? (fp.glass.balls ? 1 : 0) | (fp.glass.joints ? 4 : 0) : 0;
    if (u.uGlass) gl.uniform1i(u.uGlass, (pass === 0 && !pick && !haloOnly) || glass ? gb : 0);
    if (glass) this._glassUniforms(p, fp, "atom");
    gl.uniform1i(u.uDisc, disc);
    gl.uniform1i(u.uTrueDepth, disc && s.flatDepth !== "painter" ? 1 : 0);
    const haloOn = s.selection.mode !== "tint" && s.selection.width > 0;
    const ring = haloOn && !pick ? fp.look?.selection : null;
    const edgePx = ring ? +ring.edgePx || 0 : 0, gapPx = ring ? +ring.gapPx || 0 : 0;
    gl.uniform1f(u.uHaloPx, haloOn ? s.selection.width + (edgePx > 0 ? gapPx + 2 * edgePx : 0) : 0);
    gl.uniform1f(u.uSelEdgePx, edgePx);
    gl.uniform1f(u.uSelGapPx, edgePx > 0 ? gapPx : 0);
    gl.uniform3fv(u.uSelEdgeColor, parseColor(ring?.edge || "#000000").slice(0, 3));
    gl.uniform1f(u.uHaloLift, Math.max(0.3, 2.5 * s.bond.radius));
    gl.uniform1f(u.uSelDotPx, Math.max(4, s.bond.lineWidth + 2.5, 2 * this._minLinePx(fp)));
    const o = s.outline;
    gl.uniform1f(u.uStrokeWorld, disc && o.enabled ? (o.units === "A" ? o.width : o.width * fp.pixelScale * (fp.ortho ? 1 : fp.cam.distance)) : 0);
    gl.uniform3fv(u.uStrokeColor, parseColor(o.color).slice(0, 3));
    gl.uniform1f(u.uMinRadius, pick ? 0.3 : 0);
    gl.uniform1i(u.uGradient, s.gradient.enabled ? 1 : 0);
    gl.uniform4f(u.uGrad, s.gradient.strength, s.gradient.hueShift, s.gradient.lightShift, s.gradient.satShift);
    this._outlineUniforms(p);
    if (!pick) {
      gl.uniform1f(u.uGrid, Math.max(0, +s.atom.grid || 0));
      gl.uniform1f(u.uGridPx, +s.atom.gridWidth > 0 ? +s.atom.gridWidth : 1);
      gl.uniform3fv(u.uGridColor, parseColor(s.atom.gridColor || "#1a1a1a").slice(0, 3));
      gl.uniform1i(u.uGridFrame, s.atom.gridFrame === "view" ? 1 : 0);
      gl.uniform2fv(u.uGridTilt, gridTiltAngles(s));
    }
    this._ellipsoidUniforms(p, fp);
    this._lookUniforms(p);
    gl.bindVertexArray(this._atomVao);
    if (glass || fused) return p;
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._n);
  }

  _materials() {
    const s = this.style, a = s?.atom?.material || "standard", b = s?.bond?.material;
    return { atom: a, bond: !b || b === "atoms" ? a : b };
  }

  _glassWanted(fused = true) {
    const s = this.style, m = this._materials();
    if (!(m.atom === "glass" || m.bond === "glass") || s?.shading !== "lit" || s.representation === "wireframe" || !this._n) return null;
    const sticks = m.bond === "glass" && !!this._inst?.count && !!this._bondPasses?.cyl && !this._periodicCellMats();
    const balls = m.atom === "glass", joints = sticks && this._hasJoints();
    const plan = fused && balls && sticks && fusedJoints(s) === "glass" ? this._fusedPlan() : null;
    const count = this._glassCount(balls, sticks, joints, plan?.lines || 0);
    return { balls, sticks, joints, count, active: count > GLASS_MAX_OBJECTS, m };
  }

  _glassState(fp) {
    let fz = this._fusedFrame(fp), w = this._glassWanted(fz === 1);
    if (fz === 2 && w?.active) {
      const wf = this._glassWanted(true);
      if (wf && !wf.active) { w = wf; fz = 1; }
    }
    fp.fusedOn = fz === 1;
    if (w || this._glassFb?.active) this._noteGlassFallback(!!w?.active, w?.count || 0, w?.m || this._materials());
    if (!w || w.active || !w.count || fp.points) return null;
    return { balls: w.balls, sticks: w.sticks, joints: w.joints };
  }

  _hasJoints() {
    const f = this._flags, n = this._n;
    if (!f) return false;
    for (let i = 0; i < n; i++) if ((f[i] & 9) === 8) return true;
    return false;
  }

  _glassBallAt(i, balls, joints, E) {
    const f = this._flags[i];
    if ((f & 101) || !(this._radii[i] > 0) || (E && E[i] === 1)) return false;
    return f & 8 ? joints : balls;
  }

  _glassCount(balls, sticks, joints = false, fusedLines = 0) {
    const n = this._n, f = this._flags, inst = this._inst;
    const most = (balls || joints ? n : 0) + (sticks ? inst.count : 0) - fusedLines;
    if (most <= GLASS_MAX_OBJECTS) return most;
    const E = this._ell && this._tex.ell ? this._ell.kind : null;
    let c = 0;
    if (balls || joints) for (let i = 0; i < n; i++) if (this._glassBallAt(i, balls, joints, E)) c++;
    if (sticks) {
      const e = inst.ends;
      for (let w = 0; w < inst.count; w++) if (!((f[e[4 * w]] | f[e[4 * w + 1]]) & 5)) c++;
      c -= fusedLines;
    }
    return c;
  }

  _noteGlassFallback(active, objects, m) {
    const key = `${m.atom}|${m.bond}`, fb = (this._glassFb ??= { active: false, seen: false, key: "" });
    const again = active && (!fb.active || !fb.seen || fb.key !== key);
    if (again || (!active && fb.active)) this._emit("glass-fallback", { active, objects: active ? objects : 0, max: GLASS_MAX_OBJECTS });
    fb.active = active; fb.seen = true; fb.key = key;
  }

  get glassFallback() { return !!this._glassWanted()?.active; }

  _fusedPlan() {
    const s = this.style, n = this._n, inst = this._inst, st = this._instStyle, f = this._flags, R = this._radii;
    const mode = fusedJoints(s), pc = this._periodicCellMats();
    const E = this._ell && this._tex?.ell ? this._ell.kind : null;
    const rs = this._fusedStickR();
    const key = [mode, n, inst, st, f, R, E, rs, this._atomStyle, pc];
    const c = this._fusedCache;
    if (c && c.key.length === key.length && c.key.every((x, q) => x === key[q])) return c.plan;
    const m = inst?.count || 0, e = inst?.ends, par = inst?.params;
    const ok = new Uint8Array(n), lineFused = new Uint8Array(Math.max(m, 1)), cnt = new Uint16Array(n);
    if (mode && !pc && f && R) {
      for (let i = 0; i < n; i++) {
        if (f[i] & (1 | 4 | 8 | 96)) continue;              // hidden, transparent, tube joint, part look
        if (!(R[i] > 1.05 * rs) || (E && E[i] === 1)) continue;
        if (this._atomStyle && this._styleIndex(i) !== 0) continue;
        ok[i] = 1;
      }
      for (let w = 0; w < m; w++) {
        const i = e[4 * w], j = e[4 * w + 1];
        if (!ok[i] || !ok[j] || par[4 * w + 2] !== 0) continue;   // dashed kinds stay plain
        if (st && (st.style[4 * w] !== 0 || st.style[4 * w + 1] > 0.5 || st.style[4 * w + 2] > 0.5 || st.color[4 * w + 3] > 0)) continue;
        lineFused[w] = 1; cnt[i]++; cnt[j]++;
      }
      for (let w = 0; w < m; w++) {
        if (!lineFused[w]) continue;
        const i = e[4 * w], j = e[4 * w + 1];
        if (cnt[i] > FUSED_MAX_LINES || cnt[j] > FUSED_MAX_LINES) lineFused[w] = 0;
      }
    }
    const fallback = [];
    for (let i = 0; i < n; i++) if (cnt[i] > FUSED_MAX_LINES) fallback.push(i);
    const rows = Math.max(1, Math.ceil((8 * n) / TEX_WIDTH));
    const data = new Float32Array(4 * TEX_WIDTH * rows).fill(-1);
    const fill = new Uint8Array(n), fused = new Uint8Array(n);
    let lines = 0;
    for (let w = 0; w < m; w++) {
      if (!lineFused[w]) continue;
      lines++;
      const i = e[4 * w], j = e[4 * w + 1], K = e[4 * w + 2], off = par[4 * w], code = (par[4 * w + 1] | 0) + 8 * (par[4 * w + 3] | 0);
      for (const [a, b] of [[i, j], [j, i]]) {
        const q = 4 * (8 * a + fill[a]++);
        data[q] = b; data[q + 1] = K === 0xffffffff ? -1 : K; data[q + 2] = off; data[q + 3] = code + (a === i ? 0 : FUSED_FROM_J);
        fused[a] = 1;
      }
    }
    let count = 0;
    for (let i = 0; i < n; i++) count += fused[i];
    const plan = { mode, count, lines, lineFused, fused, fallback, data, rows, version: (this._fusedVersion = (this._fusedVersion || 0) + 1) };
    this._fusedCache = { key, plan };
    return plan;
  }

  _fusedState(fp) {
    const mode0 = fusedJoints(this.style);
    const info = this.info ?? {};
    if (!mode0 || fp.points || !this._n || !this._inst?.count || !this._bondPasses?.cyl) { info.fused = null; return null; }
    if (!(fp.fusedOn ?? this._fusedFrame(fp) === 1)) { info.fused = { mode: null, moving: !!fp.moving }; return null; }
    const mode = mode0 === "glass" && fp.glass?.balls && fp.glass?.sticks ? "glass" : "solid";
    const plan = this._fusedPlan();
    if (!plan.count) { info.fused = null; return null; }
    this._uploadFused(plan);
    info.fused = { mode, atoms: plan.count, lines: plan.lines, fallback: plan.fallback.length };
    return { mode, plan, objects: this._fusedObjects(fp, plan, mode) };
  }

  _fusedFrame(fp) {
    if (fp.points || (fp.interactive && this._lowTier())) return 0;
    return fp.moving && this._motion && this._fastMotion() ? 2 : 1;
  }

  _fusedStickR() {
    const ebr = this._ellSized ? +this._ellOpts?.bondRadius || 0 : 0;
    return Math.max(ebr > 0 ? ebr : +this.style?.bond?.radius || 0, 0);
  }

  _uploadFused(plan) {
    const gl = this.gl;
    if (!gl || this._fusedUploaded === plan.version) return;
    gl.activeTexture(gl.TEXTURE0 + FUSED_UNIT);   // (createTexture / updateTexture bind on the active unit)
    if (!this._fusedTex || this._fusedRows !== plan.rows) {
      if (this._fusedTex) gl.deleteTexture(this._fusedTex);
      this._fusedTex = createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: TEX_WIDTH, height: plan.rows });
      this._fusedRows = plan.rows;
    }
    updateTexture(gl, this._fusedTex, { format: gl.RGBA, type: gl.FLOAT, width: TEX_WIDTH, height: plan.rows, data: plan.data });
    this._fusedUploaded = plan.version;
    gl.bindTexture(gl.TEXTURE_2D, this._fusedTex);
    gl.activeTexture(gl.TEXTURE0);
  }

  _fusedFlags(plan) {
    const m = Math.max(this._inst.count, 1);
    const flags = this._glassFlags && this._glassFlags.length >= m ? this._glassFlags : (this._glassFlags = new Float32Array(m));
    flags.fill(0);
    for (let w = 0; w < this._inst.count; w++) if (plan.lineFused[w]) flags[w] = 1;
  }

  static _fusedK(k, r, rs) { return Math.max(Math.min(k, 0.5 * r, 0.8 * (r - rs)), 0.01); }

  _fusedObjects(fp, plan, mode) {
    const n = this._n, P = this._pos, R = this._radii, s = this.style, b = s.bond, v = fp.view;
    const kv = fp.vib || 0, md = kv && this._vib ? this._vib.mode : null;
    const vx = this._fusedVx && this._fusedVx.length >= 3 * n ? this._fusedVx : (this._fusedVx = new Float64Array(3 * n));
    for (let i = 0; i < n; i++) {
      let x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      if (md) { x += kv * md[3 * i]; y += kv * md[3 * i + 1]; z += kv * md[3 * i + 2]; }
      vx[3 * i] = v[0] * x + v[4] * y + v[8] * z + v[12];
      vx[3 * i + 1] = v[1] * x + v[5] * y + v[9] * z + v[13];
      vx[3 * i + 2] = v[2] * x + v[6] * y + v[10] * z + v[14];
    }
    const rs = this._fusedStickR(), k = Math.min(0.4, Math.max(0.05, +b.jointSize || 0.12)), gap = +b.gap || 0;
    const sel = [1, b.multipleScale, b.hbondScale, b.partialScale, b.aromaticScale ?? 1, b.aromaticDashScale > 0 ? b.aromaticDashScale : b.multipleScale];
    const cmode = b.color === "uniform" ? 1 : b.color === "order" ? 2 : 0;
    const uni = parseColor((b.color === "uniform" ? fp?.look?.bondColor : null) || b.uniformColor).slice(0, 3);   // as _bondUniforms
    const glass = mode === "glass", tint = glass ? this._glassParams("atom").tint : 0;
    const C = this._baseColors, col = (i) => [C[4 * i] / 255, C[4 * i + 1] / 255, C[4 * i + 2] / 255];
    const stick = (c) => {
      if (!glass) return [c[0], c[1], c[2], 1];
      const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
      if (lum >= 0.25) return [c[0], c[1], c[2], 1];
      const t = lum / 0.25, m = (x) => 0.32 + (x - 0.32) * t;
      return [m(c[0]), m(c[1]), m(c[2]), Math.min(1.4 + (1 - 1.4) * t, 1.1 / Math.max(tint, 0.05))];
    };
    const d = plan.data, out = [];
    for (let i = 0; i < n; i++) {
      if (!plan.fused[i]) continue;
      const u = new Float32Array(196);
      const r0 = R[i], ka = Viewer._fusedK(k, r0, rs);
      const xi = vx[3 * i], yi = vx[3 * i + 1], zi = vx[3 * i + 2];
      let kmax = ka, fast = 1, B = r0 + 1.25 * ka, l = 0;
      for (; l < FUSED_MAX_LINES; l++) {
        const q = 4 * (8 * i + l);
        if (d[q] < 0) break;
        const cd = d[q + 3], fromJ = cd >= FUSED_FROM_J, c0 = fromJ ? cd - FUSED_FROM_J : cd;
        const j = d[q], K = d[q + 1], offs = d[q + 2], rsel = c0 & 7, code = c0 >> 3;
        const nx = vx[3 * j] - xi, ny = vx[3 * j + 1] - yi, nz = vx[3 * j + 2] - zi, L = Math.max(Math.hypot(nx, ny, nz), 1e-5);
        const ux = nx / L, uy = ny / L, uz = nz / L, rj = R[j], kj = Viewer._fusedK(k, rj, rs), lr = rs * (sel[rsel] ?? 1);
        let ox = 0, oy = 0, oz = 0;
        if (offs !== 0) {
          let dx = 0, dy = 0, dz = 0;
          if (K >= 0) {
            const wx = vx[3 * K] - xi, wy = vx[3 * K + 1] - yi, wz = vx[3 * K + 2] - zi, wu = wx * ux + wy * uy + wz * uz;
            dx = wx - wu * ux; dy = wy - wu * uy; dz = wz - wu * uz;
          }
          if (Math.hypot(dx, dy, dz) < 1e-5) {
            const sx = fromJ ? -ux : ux, sy = fromJ ? -uy : uy;
            dx = sy; dy = -sx; dz = 0;
            if (Math.hypot(dx, dy) < 1e-5) { dx = 1; dy = 0; }
          }
          const dl = Math.hypot(dx, dy, dz), f = (offs * gap) / dl;
          ox = dx * f; oy = dy * f; oz = dz * f;
        }
        const ci = col(i), cj = col(j);
        const oc = cmode === 2 ? bondColorForOrder(code || 1, s) : null;
        const ca = stick(cmode === 1 ? uni : cmode === 2 ? oc : ci), cb = stick(cmode === 1 ? uni : cmode === 2 ? oc : cj);
        const sp = b.split === "radius" ? r0 / Math.max(r0 + rj, 1e-6) : 0.5;
        const e0 = (r0 + 0.5 * ka) / L, e1 = 1 - (rj + 0.5 * kj) / L;
        u.set([nx, ny, nz, rj], 4 * l);
        u.set([ox, oy, oz, lr], 32 + 4 * l);
        u.set(ca, 64 + 4 * l);
        u.set(cb, 96 + 4 * l);
        u.set([cj[0], cj[1], cj[2], kj], 128 + 4 * l);
        const later = !glass || (fp.ortho ? vx[3 * j + 2] <= zi : Math.hypot(vx[3 * j], vx[3 * j + 1], vx[3 * j + 2]) >= Math.hypot(xi, yi, zi));
        u.set([sp, Math.min(sp - e0, e1 - sp), later ? 1 : 0, 0], 160 + 4 * l);
        kmax = Math.max(kmax, kj);
        if (r0 + 1.25 * ka + 0.02 > 0.5 * L || rj + 1.25 * kj + 0.02 > 0.5 * L) fast = 0;   // a collar across the mid-plane
        B = Math.max(B, Math.hypot(0.5 * L, lr + Math.hypot(ox, oy, oz) + 1.25 * Math.max(ka, kj)));
        const rc = rj + 1.25 * kj;
        if (rc > 0.5 * L) B = Math.max(B, Math.hypot(0.5 * L, Math.sqrt(rc * rc - 0.25 * L * L)));
      }
      u.set([r0, ka, kmax, fast], 192);
      out.push({ i, z: zi, d: Math.hypot(xi, yi, zi), bound: B + 0.02, n: l, u });
    }
    return out;
  }

  _fusedUniforms(p, fp) {
    const gl = this.gl, u = p.uniforms, b = this.style.bond;
    gl.uniform1f(u.uBondShade, Number.isFinite(b.shade) ? b.shade : 1);
    gl.uniform1f(u.uBondGloss, Number.isFinite(b.gloss) ? b.gloss : 1);
    gl.uniform1i(u.uFusedSteps, 128);
    gl.uniform1i(u.uFusedInSteps, 64);
  }

  _fusedObject(p, o) {
    const gl = this.gl, u = p.uniforms, a = o.u;
    gl.uniform1i(u.uGlassOne, o.i);
    gl.uniform1i(u.uFN, o.n);
    gl.uniform4fv(u.uFNb, a, 0, 32);
    gl.uniform4fv(u.uFOff, a, 32, 32);
    gl.uniform4fv(u.uFCa, a, 64, 32);
    gl.uniform4fv(u.uFCb, a, 96, 32);
    gl.uniform4fv(u.uFNc, a, 128, 32);
    if (u.uFSp) gl.uniform4fv(u.uFSp, a, 160, 32);
    gl.uniform4fv(u.uFA, a, 192, 4);
    gl.uniform1f(u.uFBound, o.bound);
  }

  _drawFusedSolid(fp) {
    const gl = this.gl, objs = fp.fused.objects;
    if (!objs.length) return;
    const p = this._drawAtoms(fp, 0, false, false, 0, true);
    for (const o of objs) {
      this._fusedObject(p, o);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    }
  }

  _glassParams(kind = "atom") {
    const s = this.style, a = s?.atom?.glass || {}, b = s?.bond?.glass || {};
    const own = kind === "bond" && b.type && b.type !== "atoms";
    const g = { ...GLASS_DEFAULTS, ...(GLASS_TYPES[own ? b.type : a.type] || {}) };
    const num = (o) => { for (const k of Object.keys(GLASS_DEFAULTS)) if (o[k] !== null && o[k] !== "" && Number.isFinite(+o[k])) g[k] = +o[k]; };
    if (!own) num(a);
    if (kind === "bond") num(b);

    return {
      tint: Math.max(0, g.tint), frost: Math.max(0, Math.min(1, g.frost)), refraction: g.refraction, rim: Math.max(0, g.rim),
      exact: a.lens !== "magnify", ior: Math.max(1.01, Math.min(3, g.ior || 1.5)),
      thick: Math.max(0.05, g.thick), margin: Math.max(0, g.margin), steps: Math.max(4, Math.min(128, Math.round(g.steps) || 64)),
      body: Math.max(0, Math.min(1, g.body)), skin: Math.max(0, g.skin),
    };
  }

  _glassExact(fp) {
    if (fp.interactive && this._lowTier()) return false;   // software rendering: the march is far too slow
    return this._glassParams("atom").exact && !(fp.moving && (fp.glassItems?.length || 0) > GLASS_MOVING_EXACT);
  }

  _glassUniforms(p, fp, kind) {
    const gl = this.gl, u = p.uniforms, g = this._glassParams(kind);
    const steps = fp.fastMotion ? Math.max(4, Math.round(g.steps / 6)) : fp.moving ? Math.max(4, Math.round(g.steps / 3)) : g.steps;
    const exact = this._glassExact(fp);
    gl.uniform4f(u.uGlassP, g.tint, g.frost, g.refraction, g.rim);
    gl.uniform4f(u.uGlassL, exact ? 1 : 0, g.ior, steps, g.thick);
    gl.uniform4fv(u.uGlassBgCol, fp.glassBg ?? [1, 1, 1, 1]);
    gl.uniform4f(u.uGlassX, fp.glassBgL ?? 1, g.body, 0, g.skin);
    const zf = fp.dofFront ?? fp.zFront, zb = fp.dofBack ?? fp.zBack;
    gl.uniform1f(u.uGlassReach, Math.max(4, (zf - zb) || 0) + 2);
    gl.uniform1i(u.uGlassTaps, fp.moving || (fp.interactive && this._lowTier()) ? 6 : 12);
    gl.uniform1i(u.uGlassBg, 13);
    gl.uniform1i(u.uGlassDepth, 14);
  }

  _glassItems(fp, W, H) {
    const n = this._n, p = this._pos, R = this._radii, f = this._flags, s = this.style, gs = fp.glass;
    const mA = this._glassParams("atom").margin, mB = this._glassParams("bond").margin;
    const E = this._ell && this._tex.ell ? this._ell.kind : null;
    const k = fp.vib || 0, md = k && this._vib ? this._vib.mode : null;
    const v = fp.view, P = fp.proj;
    const vx = this._glassVx && this._glassVx.length >= 3 * n ? this._glassVx : (this._glassVx = new Float32Array(3 * n));
    const items = [];
    const pw = (z) => (fp.ortho ? fp.pixelScale : fp.pixelScale * Math.max(-z, 1e-4)) / fp.pxRatio;   // Å per target px
    const halo = (s.selection.mode !== "tint" && s.selection.width > 0 ? s.selection.width + 6 : 0) * fp.pxRatio + 2;
    const px = (x, y, z) => {
      const cx = P[0] * x + P[4] * y + P[8] * z + P[12], cy = P[1] * x + P[5] * y + P[9] * z + P[13];
      const cw = P[3] * x + P[7] * y + P[11] * z + P[15] || 1e-9;
      return [(cx / cw * 0.5 + 0.5) * W, (cy / cw * 0.5 + 0.5) * H];
    };
    const fz = fp.fused?.mode === "glass" ? fp.fused.plan : null;
    for (let i = 0; i < n; i++) {
      let x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
      if (md) { x += k * md[3 * i]; y += k * md[3 * i + 1]; z += k * md[3 * i + 2]; }
      const X = v[0] * x + v[4] * y + v[8] * z + v[12], Y = v[1] * x + v[5] * y + v[9] * z + v[13], Z = v[2] * x + v[6] * y + v[10] * z + v[14];
      vx[3 * i] = X; vx[3 * i + 1] = Y; vx[3 * i + 2] = Z;
    }
    const fb = fz ? new Float32Array(n) : null, fobj = fz ? new Array(n) : null;
    if (fz) for (const o of fp.fused.objects) { fb[o.i] = o.bound; fobj[o.i] = o; }
    for (let i = 0; i < n; i++) {
      if (!this._glassBallAt(i, gs.balls, gs.joints, E)) continue;
      const X = vx[3 * i], Y = vx[3 * i + 1], Z = vx[3 * i + 2];
      const fused = !!(fb && fb[i] > 0), rb = fused ? fb[i] : R[i];
      const [sx, sy] = px(X, Y, Z), q = pw(Z + (fused ? Math.min(rb, -Z - 1e-3) : 0)), rp = rb / q + halo, fo = rp + mA / q;
      const it = { bond: false, i, z: Z, rect: [sx - rp, sy - rp, sx + rp, sy + rp], foot: [sx - fo, sy - fo, sx + fo, sy + fo] };
      if (fused) it.fused = fobj[i];
      items.push(it);
    }
    const inst = this._inst, st = this._instStyle?.style;
    const flags = this._glassFlags && this._glassFlags.length >= Math.max(inst.count, 1) ? this._glassFlags
      : (this._glassFlags = new Float32Array(Math.max(inst.count, 1)));
    flags.fill(0);
    if (gs.sticks) {
      const e = inst.ends, rb = Math.max(+s.bond.radius || 0, 0.05);
      for (let w = 0; w < inst.count; w++) {
        const i = e[4 * w], j = e[4 * w + 1];
        if (fz && fz.lineFused[w]) { flags[w] = 1; continue; }   // a fused line: part of its atoms' objects
        if ((f[i] | f[j]) & 5) continue;
        if (st && (st[4 * w] < -0.5 || st[4 * w + 2] > 0.5)) continue;
        const zi = vx[3 * i + 2], zj = vx[3 * j + 2];
        const [ax, ay] = px(vx[3 * i], vx[3 * i + 1], zi), [bx, by] = px(vx[3 * j], vx[3 * j + 1], zj);
        const q = pw(Math.max(zi, zj)), rp = (rb + (st && st[4 * w] > 0 ? st[4 * w] : 0) + 0.3) / q + 2, fo = rp + mB / q;
        const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
        items.push({ bond: true, i: w, z: 0.5 * (zi + zj), rect: [x0 - rp, y0 - rp, x1 + rp, y1 + rp], foot: [x0 - fo, y0 - fo, x1 + fo, y1 + fo] });
        flags[w] = 1;
      }
    }
    const bub = this._bubbleGlass(fp, items);
    if ((fz || bub) && !fp.ortho) {
      const pk = bub ? bub.key : null;
      const da = (i) => (pk && pk.has(i) ? pk.get(i) : Math.hypot(vx[3 * i], vx[3 * i + 1], vx[3 * i + 2]));
      const dist = (it) => {
        if (!it.bond) return da(it.i);
        const a = 3 * e2[4 * it.i], b = 3 * e2[4 * it.i + 1];
        const dm = 0.5 * Math.hypot(vx[a] + vx[b], vx[a + 1] + vx[b + 1], vx[a + 2] + vx[b + 2]);
        const d0 = da(e2[4 * it.i]), d1 = da(e2[4 * it.i + 1]), lo = Math.min(d0, d1), hi = Math.max(d0, d1);
        return hi - lo > 2e-4 ? Math.min(Math.max(dm, lo + 1e-4), hi - 1e-4) : dm;
      };
      const e2 = inst.ends;
      for (const it of items) it.d = dist(it);
      items.sort((a, b) => b.d - a.d);
    } else items.sort((a, b) => a.z - b.z);
    return items;
  }

  _bubbleGlass(fp, items) {
    fp.bubble = null;
    if (this.info) this.info.bubble = null;
    const s = this.style;
    if (s?.atom?.glass?.cells === "spheres" || !fp.glass?.balls) return null;
    const f = this._flags, atoms = [];
    for (const it of items) if (!it.bond && !it.fused && !(f[it.i] & 8)) atoms.push(it.i);
    if (atoms.length < 2) return null;
    const n = this._n, k = fp.vib || 0, md = k && this._vib ? this._vib.mode : null;
    let pos = this._pos;
    if (md) {
      pos = this._bubblePos && this._bubblePos.length >= 3 * n ? this._bubblePos : (this._bubblePos = new Float32Array(3 * n));
      for (let q = 0; q < 3 * n; q++) pos[q] = this._pos[q] + k * md[q];
    }
    const R = this._radii;
    const cells = (this._cells ??= new CellCache()).get("glass", pos, R, atoms, { maxWalls: BUBBLE_GLASS_WALLS });
    let walls = false;
    for (let r = 0; r < cells.m && !walls; r++) if (cells.walls[r].length) walls = true;
    if (!walls) return null;
    const key = new Map(), keep = [];
    for (const it of items) {
      const r = it.bond || it.fused ? undefined : cells.row.get(it.i);
      if (r !== undefined && cells.empty[r]) continue;
      if (r !== undefined && cells.walls[r].length) {
        it.cell = r;
        const i = it.i;
        key.set(i, cellKey(fp.view, false, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], R[i]));
      }
      keep.push(it);
    }
    items.length = 0;
    items.push(...keep);
    if (this.info) this.info.bubble = { cells: cells.m, walls: cells.stats.wallsPerCell, maxWalls: cells.stats.maxWalls, whole: cells.stats.whole, ms: +(cells.ms || 0).toFixed(2) };
    fp.bubble = { cells, pos, R, key };
    return fp.bubble;
  }

  _uploadCells(kind, cells, pos, R) {
    const gl = this.gl;
    let c = this._cellTex[kind];
    gl.activeTexture(gl.TEXTURE0 + CELL_UNIT);
    if (!c || c.version !== cells.version || c.pos !== pos) {
      const pk = packCells(cells, pos, R);
      if (!c || c.w !== pk.width || c.h !== pk.height) {
        if (c?.tex) gl.deleteTexture(c.tex);
        c = this._cellTex[kind] = { tex: createTexture(gl, { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, width: pk.width, height: pk.height }), w: pk.width, h: pk.height };
      }
      updateTexture(gl, c.tex, { format: gl.RGBA, type: gl.FLOAT, width: pk.width, height: pk.height, data: pk.data });
      c.version = cells.version; c.pos = pos;
    }
    gl.bindTexture(gl.TEXTURE_2D, c.tex);
    gl.activeTexture(gl.TEXTURE0);
    return c;
  }

  _glassFlagsUpload(on) {
    const gl = this.gl;
    if (!this._bondVao || (!on && !this._glassFlagOn)) return;
    gl.bindVertexArray(this._bondVao);
    if (on) {
      this._glassFlagBuf ??= gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this._glassFlagBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this._glassFlags, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(5, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    } else gl.disableVertexAttribArray(5);
    gl.bindVertexArray(null);
    this._glassFlagOn = on;
  }

  static _glassBatches(items, W, H) {
    const C = 32, gw = Math.max(1, Math.ceil(W / C)), gh = Math.max(1, Math.ceil(H / C));
    const cells = new Array(gw * gh);
    const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const span = (r) => [Math.max(0, Math.floor(r[0] / C)), Math.max(0, Math.floor(r[1] / C)),
      Math.min(gw - 1, Math.floor(r[2] / C)), Math.min(gh - 1, Math.floor(r[3] / C))];
    const out = [];
    for (const it of items) {
      let lv = 0;
      const [x0, y0, x1, y1] = span(it.foot);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const c = cells[y * gw + x];
          if (c) for (const o of c) if (o.level >= lv && hit(o.rect, it.foot)) lv = o.level + 1;
        }
      }
      it.level = lv;
      const [a0, b0, a1, b1] = span(it.rect);
      for (let y = b0; y <= b1; y++) for (let x = a0; x <= a1; x++) (cells[y * gw + x] ??= []).push(it);
      const b = out[lv] ??= { items: [], copy: it.foot.slice() }, c = b.copy, f = it.foot;
      b.items.push(it);
      c[0] = Math.min(c[0], f[0]); c[1] = Math.min(c[1], f[1]); c[2] = Math.max(c[2], f[2]); c[3] = Math.max(c[3], f[3]);
    }
    const clip = (c) => [Math.max(0, Math.floor(c[0])), Math.max(0, Math.floor(c[1])), Math.min(W, Math.ceil(c[2])), Math.min(H, Math.ceil(c[3]))];
    const area = (c) => Math.max(0, c[2] - c[0]) * Math.max(0, c[3] - c[1]);
    for (const b of out) {
      const u = clip(b.copy), parts = b.items.map((it) => clip(it.foot));
      b.copies = parts.reduce((s, c) => s + area(c), 0) < 0.5 * area(u) ? parts : [u];
    }
    return out;
  }

  _drawGlass(scene, aux, fp) {
    const gl = this.gl, W = scene.width, H = scene.height;
    const items = fp.glassItems;
    this.info.glass = { objects: items.length, batches: 0 };
    if (!items.length) return;
    const batches = Viewer._glassBatches(items, W, H);
    this.info.glass.batches = batches.length;
    aux.glassSnap ??= new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR }], depth: "texture" });
    const T = aux.glassSnap;
    T.resize(W, H);
    const snap = (c) => {
      if (c[2] <= c[0] || c[3] <= c[1]) return;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.fb);
      gl.blitFramebuffer(c[0], c[1], c[2], c[3], c[0], c[1], c[2], c[3], gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      scene.bind();
    };
    gl.depthMask(true);
    gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, T.textures[0]);
    gl.activeTexture(gl.TEXTURE14); gl.bindTexture(gl.TEXTURE_2D, T.depthTexture);
    snap([0, 0, W, H]);
    this._bindAtomTextures();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    const pa = items.some((it) => !it.bond && !it.fused && it.cell === undefined) ? this._drawAtoms(fp, 0, false, false, true) : null;
    const bub = fp.bubble;
    let pc = null;
    if (bub && items.some((it) => it.cell !== undefined)) {
      this._uploadCells("glass", bub.cells, bub.pos, bub.R);
      pc = this._drawAtoms(fp, 0, false, false, true, false, true);
      const u = pc.uniforms;
      gl.uniform1i(u.uCells, CELL_UNIT);
      gl.uniform1i(u.uCellRows, bub.cells.m);
      gl.uniform4fv(u.uFilm, BUBBLE_FILM);
      gl.uniform4fv(u.uBorder, BUBBLE_BORDER);
    }
    const pf = items.some((it) => it.fused) ? this._drawAtoms(fp, 0, false, false, true, true) : null;   // fused joints
    const pb = items.some((it) => it.bond) ? this._drawBonds(fp, 0, false, true) : null;
    let vao = null;
    if (pb) {
      if (!this._glassBondVao) {
        this._glassBondVao = gl.createVertexArray();
        gl.bindVertexArray(this._glassBondVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._bquadBuf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        for (const a of [1, 2]) { gl.enableVertexAttribArray(a); gl.vertexAttribDivisor(a, 1); }
        for (const a of [3, 4]) gl.vertexAttribDivisor(a, 1);
      }
      vao = this._glassBondVao;
      gl.bindVertexArray(vao);
      for (const a of [3, 4]) if (this._instStyle) gl.enableVertexAttribArray(a); else gl.disableVertexAttribArray(a);
    }
    const st = this._instStyle;
    let cur = null;
    batches.forEach((b, k) => {
      if (k > 0) for (const c of b.copies) snap(c);

      for (const it of b.items) {
        if (it.bond && !pb) continue;
        if (it.fused) {
          if (cur !== pf) { gl.useProgram(pf.program); gl.bindVertexArray(this._atomVao); cur = pf; }
          this._fusedObject(pf, it.fused);
        } else if (it.cell !== undefined) {
          if (cur !== pc) { gl.useProgram(pc.program); gl.bindVertexArray(this._atomVao); cur = pc; }
          gl.uniform1i(pc.uniforms.uGlassOne, it.i);
          gl.uniform1i(pc.uniforms.uCellRow, it.cell);
        } else if (!it.bond) {
          if (cur !== pa) { gl.useProgram(pa.program); gl.bindVertexArray(this._atomVao); cur = pa; }
          gl.uniform1i(pa.uniforms.uGlassOne, it.i);
        } else {
          if (cur !== pb) { gl.useProgram(pb.program); gl.bindVertexArray(vao); cur = pb; }
          const w = it.i;
          gl.bindBuffer(gl.ARRAY_BUFFER, this._bondEndsBuf);
          gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_INT, 0, 16 * w);
          gl.bindBuffer(gl.ARRAY_BUFFER, this._bondParamsBuf);
          gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 16 * w);
          if (st) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this._bondStyleBuf);
            gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 16 * w);
            gl.bindBuffer(gl.ARRAY_BUFFER, this._bondColorBuf);
            gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 0, 4 * w);
          }
        }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE14); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, null);
    if (pc) { gl.activeTexture(gl.TEXTURE0 + CELL_UNIT); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.activeTexture(gl.TEXTURE0);
  }

  _bondUniforms(p, fp) {
    const gl = this.gl, s = this.style, b = s.bond, u = p.uniforms;
    const ebr = this._ellSized ? +this._ellOpts?.bondRadius || 0 : 0;
    gl.uniform1f(u.uBondRadius, ebr > 0 ? ebr : b.radius);
    gl.uniform1fv(u.uRadiusSel, new Float32Array([1, b.multipleScale, b.hbondScale, b.partialScale,
      b.aromaticScale ?? 1, b.aromaticDashScale > 0 ? b.aromaticDashScale : b.multipleScale]));
    gl.uniform1f(u.uGap, b.gap);
    gl.uniform4fv(u.uDash, dashUniforms(b));     // dashes fixed on the bond, Spacing or Count (R40, render/dashes.js)
    gl.uniform1f(u.uTrim, b.trim);
    gl.uniform1i(u.uColorMode, b.color === "uniform" ? 1 : b.color === "order" ? 2 : 0);
    const lightBond = b.color === "uniform" ? fp?.look?.bondColor : null;
    gl.uniform3fv(u.uUniformColor, parseColor(lightBond || b.uniformColor).slice(0, 3));
    const oc = new Float32Array(21);
    for (let k = 0; k < 7; k++) oc.set(bondColorForOrder(k === 0 ? 1 : k, s), 3 * k);
    gl.uniform3fv(u.uOrderColors, oc);
    gl.uniform1i(u.uSplitRadius, b.split === "radius" ? 1 : 0);
    gl.uniform1f(u.uBondOutline, b.outline);
    gl.uniform1f(u.uBondShade, Number.isFinite(b.shade) ? b.shade : 1); // bond.shade (R37, CYLview's darker bonds)
    gl.uniform1f(u.uBondGloss, Number.isFinite(b.gloss) ? b.gloss : 1); // bond.gloss (R42, HOUKMOL's matte sticks)
    gl.uniform4f(u.uBondGrad, b.gradient.enabled ? b.gradient.strength : 0, s.gradient.hueShift, s.gradient.lightShift, s.gradient.satShift);
    this._lookUniforms(p);
    const pc = this._periodicCellMats();
    gl.uniform1i(u.uPeriodic, pc ? (this.periodicBonds === "show" ? 2 : 1) : 0);
    gl.uniform1i(u.uPeriodicSide, 0);
    if (pc) {
      gl.uniformMatrix3fv(u.uCellInv, false, pc.inv);
      gl.uniformMatrix3fv(u.uCell, false, pc.cell);
    }
  }

  _periodicCellInv() {
    return this._periodicCellMats()?.inv ?? null;
  }

  _periodicCellMats() {
    const c = this.structure?.cell;
    if (!c || c.length < 9) return null;
    const k = this._pcKey;
    if (k && k.c === c && k.n === this.structure.n && k.v.every((x, i) => x === c[i])) return k.mats;
    const cell = usableCell(c, this.structure.n);
    let inv = null, lat = null;
    if (cell) {
      const [a, b, d, e, f, g, h, i2, j] = cell;   // rows: (a b d), (e f g), (h i2 j)
      const A = f * j - g * i2, B = -(e * j - g * h), C = e * i2 - f * h;
      const det = a * A + b * B + d * C;
      if (Math.abs(det) > 1e-12) {
        const m = [A, -(b * j - d * i2), b * g - d * f, B, a * j - d * h, -(a * g - d * e), C, -(a * i2 - b * h), a * f - b * e].map((x) => x / det);
        inv = new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
        lat = new Float32Array([a, e, h, b, f, i2, d, g, j]);
      }
    }
    const mats = inv ? { inv, cell: lat } : null;
    this._pcKey = { c, n: this.structure.n, v: Array.from(c).slice(0, 9), inv, mats };
    return mats;
  }

  setPeriodicBonds(mode) {
    this.periodicBonds = mode === "show" ? "show" : "hide";
    this._pickDirty = true;
    this.requestRender();
  }

  _drawBonds(fp, pass, pick, glass = false) {
    const gl = this.gl, s = this.style;
    if (!this._inst.count || (fp.points && !fp.lodLines)) return;
    const globalWire = s.representation === "wireframe" || fp.lodLines ? 1 : 0;
    const passes = fp.lodLines ? { wire: true, cyl: !!this._instStyle && this._bondPasses.cyl } : this._bondPasses;
    if (!this._instStyle) { gl.vertexAttrib4f(3, 0, 0, 0, 0); gl.vertexAttrib4f(4, 0, 0, 0, 0); }
    if (passes.wire && !glass) {
      const p = this._prog("wire", pick ? { PICK: 1 } : {});
      this._common(p, fp);
      const u = p.uniforms;
      this._bondUniforms(p, fp);
      const lw = Math.max(this._minLinePx(fp), fp.lodLines ? Math.min(2, Math.max(1, fp.lodBondPx || 1)) : s.bond.lineWidth);
      gl.uniform2f(u.uTargetPx, fp.logicalW, fp.logicalH);
      gl.uniform1f(u.uWidthPx, pick ? Math.max(5, lw) : lw);
      gl.uniform2f(u.uDashPx, 0, 0);
      gl.uniform4fv(u.uKindDash, dashUniforms(s.bond));
      gl.uniform1f(u.uDashUnit, 2 * Math.max(+s.bond.radius || 0, 0.02));
      gl.uniform3fv(u.uBgColor, (fp.bg ?? this._bg).slice(0, 3));
      gl.uniform1i(u.uGlobalWire, globalWire);
      gl.uniform1i(u.uFog, 1);
      gl.uniform1i(u.uPass, pass);
      gl.uniform1f(u.uDepthBias, 0);
      gl.uniform1f(u.uOffsetPx, lw * 1.4);
      gl.bindVertexArray(this._bondVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._inst.count);
    }
    if (passes.cyl) {
      const p = this._prog("bond", pick ? { PICK: 1 } : glass ? { GLASS: 1 } : {});
      this._common(p, fp);
      const u = p.uniforms;
      this._bondUniforms(p, fp);
      if (u.uGlass) gl.uniform1i(u.uGlass, !pick ? (fp.glass ? (fp.glass.balls ? 1 : 0) | (fp.glass.sticks ? 2 : 0) | (fp.glass.joints ? 4 : 0) : 0) | (fp.fused ? 2 : 0) : 0);
      if (glass) {
        this._glassUniforms(p, fp, "bond");
        if (u.uFusedNb) gl.uniform1i(u.uFusedNb, FUSED_UNIT);
        if (u.uFusedTrim) gl.uniform1f(u.uFusedTrim, fp.fused?.mode === "glass" ? Math.min(0.4, Math.max(0.05, +s.bond.jointSize || 0.12)) : 0);
      }
      gl.uniform1i(u.uPass, pass);
      gl.uniform1i(u.uFlat, s.shading === "xyzrender" ? 1 : 0);
      gl.uniform1i(u.uTrueDepth, s.shading === "xyzrender" && s.flatDepth !== "painter" ? 1 : 0);
      gl.uniform1i(u.uGlobalWire, globalWire);
      this._outlineUniforms(p);
      this._ellipsoidUniforms(p, fp);
      if (glass) return p;
      gl.bindVertexArray(this._bondVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._inst.count);
      if (this.periodicBonds === "show" && this._periodicCellMats()) {
        gl.uniform1i(u.uPeriodicSide, 1);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._inst.count);
      }
    }
  }

  _meshUniforms(p, m, fp) {
    const gl = this.gl, u = p.uniforms;
    this._clipUniforms(p, m.id, fp);
    gl.uniform1i(u.uHasNormals, m.gpu.hasNormals ? 1 : 0);
    gl.uniform1i(u.uVertexColor, m.gpu.vertexColor ? 1 : 0);
    gl.uniform4fv(u.uMeshColor, m.color);
    gl.uniform1f(u.uFlip, m.flip);
    gl.uniform1f(u.uOpacity, m.opacity);
    gl.uniform1f(u.uMeshSpecular, m.spheres ? this.dotShine : m.specular);
    gl.uniform1f(u.uMeshShininess, m.spheres ? 40 : m.shininess);
    if (m.spheres) gl.uniform1f(u.uSphereRadius, m.spheres.radius);
    gl.uniform1i(u.uLit, m.lit ? 1 : 0);
    gl.uniform1i(u.uMeshId, m.slot);
    gl.uniform1i(u.uMat, m.material ? 1 : 0);
    if (m.material) {
      const mu = materialUniforms(m.material);
      gl.uniform4fv(u.uMatA, mu.A);
      gl.uniform4fv(u.uMatB, mu.B);
      gl.uniform4fv(u.uMatC, mu.C);
      gl.uniform2fv(u.uMatD, mu.D);
    }
    this._meshMapUniforms(p, m);
    if (!m.gpu.hasNormals) gl.vertexAttrib3f(1, 0, 0, 1);
    if (!m.gpu.vertexColor) gl.vertexAttrib4f(2, 1, 1, 1, 1);
    if (!m.gpu.hasScalars) gl.vertexAttrib1f(3, 0);
  }

  _meshMapUniforms(p, m) {
    const gl = this.gl, u = p.uniforms;
    if (m.gpu.vol) {
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_3D, m.gpu.vol);
      gl.uniform1i(u.uVol, 5);
      gl.uniformMatrix4fv(u.uWorldToTex, false, m.gpu.worldToTex);
      gl.uniform1i(u.uVolClip, m.volumeClip ? 1 : 0);
      gl.uniform1i(u.uVolCubic, m.volumeSmooth ? 1 : 0);
      gl.uniform1f(u.uContourStep, m.contours ? m.contours.step : 0);
      const cc = m.contours?.color ?? [0, 0, 0, 1];
      gl.uniform4f(u.uContourColor, cc[0], cc[1], cc[2], m.contours ? m.contours.opacity : 0);
    }
    if (m.gpu.hasScalars || m.gpu.vol) {
      const sr = m.scalarRange ?? [0, 1];
      gl.uniform2f(u.uScalarRange, sr[0], sr[1]);
      gl.uniform3fv(u.uRamp, new Float32Array(m.ramp.flat()));
      gl.uniform1fv(u.uRampT, new Float32Array(m.rampPos || Viewer._rampPos(null)));
    }
  }

  _drawMesh(p, m) {
    const gl = this.gl;
    if (m.wireframe) {
      this._meshWire(m);
      gl.bindVertexArray(m.gpu.wireVao);
      gl.drawElements(gl.LINES, m.gpu.wireCount, gl.UNSIGNED_INT, 0);
      return;
    }
    gl.bindVertexArray(m.gpu.vao);
    if (m.gpu.spheres) {
      if (m.gpu.count) gl.drawElements(gl.TRIANGLES, m.gpu.count, gl.UNSIGNED_INT, 0);
      return;
    }
    if (m.doubleSided) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
    if (m.gpu.indexed) gl.drawElements(gl.TRIANGLES, m.gpu.count, gl.UNSIGNED_INT, 0);
    else gl.drawArrays(gl.TRIANGLES, 0, m.gpu.count);
    gl.disable(gl.CULL_FACE);
  }

  _drawMeshes(fp, which, pick, defines = {}, extra = null) {
    const gl = this.gl;
    const only = fp.layer ? fp.layer.only : null;          // surface layer (renderLayer): only the meshes of its pass
    for (const [id, m] of this.meshes) {
      if (only && !only.has(id)) continue;
      if (!m.visible || !m.gpu || (m.wireframe && !pick)) continue; // wireframes: _drawMeshWires
      if (pick && !m.pickable) continue;
      const opaque = this._meshOpaque(m);
      if (which === "opaque" && !opaque) continue;
      if (which === "transparent" && opaque) continue;
      const d = { ...defines };
      if (pick) d.PICK = 1;
      if (m.gpu.hasScalars && !pick) d.SCALAR = 1;
      if (m.gpu.vol && !pick) { d.VOLUME = 1; delete d.SCALAR; }
      if (m.gpu.spheres) d.SPHERES = 1;
      const p = this._prog("mesh", d);
      this._common(p, fp);
      this._meshUniforms(p, m, fp);
      if (which === "opaque" || pick) gl.uniform1f(p.uniforms.uOpacity, 1);
      extra?.(p);
      this._drawMesh(p, m);
    }
  }

  _drawVectors(fp, pick) {
    const gl = this.gl;
    const nv = this._arrowTpl.length / 4;
    for (const v of this.vectors.values()) {
      if (!v.visible || !v.gpu || !v.k) continue;
      const p = this._prog("arrow", pick ? { PICK: 1 } : {});
      this._common(p, fp);
      const u = p.uniforms;
      gl.uniform1f(u.uRadius, v.radius);
      gl.uniform1f(u.uHeadRadius, v.radius * 2.4 * v.headScale);
      gl.uniform1f(u.uHeadLength, v.radius * 5 * v.headScale);
      gl.uniform1f(u.uScale, v.scale);
      gl.uniform1f(u.uMinLength, v.minLength);
      gl.uniform1i(u.uInstanceColor, v.gpu.hasColors ? 1 : 0);
      gl.uniform4fv(u.uArrowColor, v.color);
      gl.uniform1i(u.uAnchor, v.anchor);
      gl.uniform1i(u.uObjectId, v.slot);
      if (!v.gpu.hasAtoms) gl.vertexAttrib1f(4, -1);
      if (!v.gpu.hasColors) gl.vertexAttrib4f(3, 0, 0, 0, 1);
      gl.bindVertexArray(v.gpu.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, nv, v.k);
    }
  }

  _drawLines(fp) {
    const gl = this.gl;
    if (!this.lines.size) return;
    const p = this._prog("line");
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const l of this.lines.values()) {
      if (!l.visible || !l.gpu || !l.k) continue;
      this._common(p, fp);
      const u = p.uniforms;
      gl.uniform2f(u.uTargetPx, fp.logicalW, fp.logicalH);
      gl.uniform1f(u.uWidthPx, Math.max(l.width, this._minLinePx(fp)));
      gl.uniform2f(u.uDashPx, l.dash[0], l.dash[1]);
      gl.uniform4fv(u.uColor, l.color);
      gl.uniform1i(u.uInstanceColor, l.gpu.hasColors ? 1 : 0);
      gl.uniform1i(u.uFog, l.fog ? 1 : 0);
      gl.uniform1i(u.uPass, 0);
      gl.uniform1f(u.uDepthBias, 2e-4);
      if (!l.gpu.hasAtoms) gl.vertexAttrib2f(4, -1, -1);
      if (l.onTop) gl.disable(gl.DEPTH_TEST); else gl.enable(gl.DEPTH_TEST);
      gl.bindVertexArray(l.gpu.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.k);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  _drawMeshWires(fp) {
    const gl = this.gl;
    const only = fp.layer ? fp.layer.only : null;          // surface layer: its draw set only
    let any = false;
    for (const [id, m] of this.meshes) if (m.visible && m.gpu && m.wireframe && (!only || only.has(id))) { any = true; break; }
    if (!any) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enable(gl.DEPTH_TEST);
    for (const [id, m] of this.meshes) {
      if (!m.visible || !m.gpu || !m.wireframe || (only && !only.has(id))) continue;
      this._meshWire(m);
      if (!m.gpu.wireLineCount) continue;
      const d = Viewer.meshWireDefines(m.gpu);
      const p = this._prog("line", d);
      this._common(p, fp);
      const u = p.uniforms;
      gl.uniform2f(u.uTargetPx, fp.logicalW, fp.logicalH);
      gl.uniform1f(u.uWidthPx, Math.max(1.1, this._minLinePx(fp)));
      gl.uniform2f(u.uDashPx, 0, 0);
      const c = m.color;
      if (d.VCOLOR) gl.uniform4f(u.uColor, 1, 1, 1, m.opacity);
      else gl.uniform4f(u.uColor, c[0], c[1], c[2], (c[3] ?? 1) * m.opacity);
      if (d.MESHWIRE) this._meshMapUniforms(p, m);
      gl.uniform1i(u.uInstanceColor, 0);
      gl.uniform1i(u.uFog, 1);
      gl.uniform1i(u.uPass, 0);
      gl.uniform1f(u.uDepthBias, 0);
      gl.vertexAttrib4f(3, 0, 0, 0, 1);
      gl.vertexAttrib2f(4, -1, -1);
      const planes = this._clip?.length ? this.clipPlanesFor(id) : NO_PLANES;
      const wc = planes.length ? this._wireClipped(m, planes) : null;
      if (wc && !wc.count) continue;
      gl.bindVertexArray(wc ? wc.vao : m.gpu.wireLineVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, wc ? wc.count : m.gpu.wireLineCount);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  _hasTransparentMeshes() {
    for (const m of this.meshes.values()) if (m.visible && m.gpu && !m.wireframe && !this._meshOpaque(m)) return true;
    return false;
  }

  _drawScene(scene, aux, fp, { background, transparentBg = false }) {
    const gl = this.gl;
    scene.bind();
    const bg = background ?? this._bg;
    if (transparentBg) gl.clearColor(0, 0, 0, 0); else gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    this._bindAtomTextures();
    fp.glass = this._glassState(fp);   // see-through glass balls / sticks: out of the opaque pass, drawn after it
    fp.fused = this._fusedState(fp);   // fused joints: their atoms and lines out of the opaque pass (shaders/fused.js)
    if (fp.glass) {
      fp.glassBg = transparentBg ? [0, 0, 0, 0] : [bg[0], bg[1], bg[2], 1];
      fp.glassBgL = Math.max(0, Math.min(1, 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]));
      fp.glassItems = this._glassItems(fp, scene.width, scene.height);   // before the opaque pass: its stick flags
      this._glassFlagsUpload(fp.glass.sticks || !!fp.fused);
    } else {
      if (this.info?.glass) this.info.glass = null;
      if (fp.fused) this._fusedFlags(fp.fused.plan);
      this._glassFlagsUpload(!!fp.fused);
      if (aux.glassSnap) { aux.glassSnap.destroy(); aux.glassSnap = null; }   // the snapshot target, freed with glass off
    }
    this._drawAtoms(fp, 0, false);
    this._drawBonds(fp, 0, false);
    if (fp.fused?.mode === "solid") this._drawFusedSolid(fp);   // solid fused joints
    this._drawMeshes(fp, "opaque", false);
    this._drawVectors(fp, false);
    if (fp.glass) this._drawGlass(scene, aux, fp);
    if (this._nTransparent) this._drawTransparentAtoms(scene, aux, fp);
    if (this._vdw && this._n && this._tex.rad) this._drawVdw(scene, aux, fp);
    if (this._hasTransparentMeshes()) {
      const mode = this.style.quality.transparency;
      if (mode === "wboit" && this.caps.colorBufferFloat) this._meshesWboit(scene, aux, fp);
      else if (mode === "blend") this._meshesBlend(fp);
      else this._meshesPeel(scene, aux, fp);
      scene.bind();
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (fp.dof) this._focalBlur(scene, aux, fp);
    this._bindAtomTextures();
    this._drawMeshWires(fp);
    this._drawLines(fp);
  }

  _dofParams(cam, fp, viewTexH, moving, interactive = false) {
    const f = this.style.fog;
    const amount = +f.blur || 0;
    if (!(amount > 0) || !(viewTexH > 0)) return null;
    if (interactive && this._lowTier()) return null;
    const fast = !!interactive;
    const v = fp.view;
    const zOf = (x, y, z) => v[2] * x + v[6] * y + v[10] * z + v[14];
    const sFront = fp.dofFront ?? fp.zFront, sBack = fp.dofBack ?? fp.zBack;
    let hi = sFront, lo = sBack; // view z of the nearest / farthest drawn atom centre
    let box = null;              // frames of the view: the drawn atoms' extent in view x, y (the region the blur changes)
    const n = this._n;
    if (n && n <= 50000) {
      const p = this.getDisplayedPositions(), hid = this._hidden, rad = this._radii;
      const E = interactive ? this._ell : null, ek = E?.kind, ed = E?.data, mh = E ? this._ellMarkHeight() : 0;
      let a = -Infinity, b = Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, rm = +this.style.bond?.radius || 0;
      for (let i = 0; i < n; i++) {
        if (hid && hid[i]) continue;
        const px = p[3 * i], py = p[3 * i + 1], pz = p[3 * i + 2];
        const z = zOf(px, py, pz);
        if (z > a) a = z;
        if (z < b) b = z;
        if (interactive) {
          const x = v[0] * px + v[4] * py + v[8] * pz + v[12], y = v[1] * px + v[5] * py + v[9] * pz + v[13];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          let ri = rad ? rad[i] : 0;
          if (ek && ek[i] === 1) ri = Math.max(ri, ed[12 * i + 3], ed[12 * i + 7], ed[12 * i + 11]) + mh;
          if (ri > rm) rm = ri;
        }
      }
      if (Number.isFinite(a) && Number.isFinite(b)) { hi = a; lo = b; }
      const shown = (map) => { for (const m of map?.values?.() ?? []) if (m.visible) return true; return false; };
      const others = this._vdw || this._vib || shown(this.meshes) || shown(this.vectors);
      if (interactive && !others && x1 >= x0) box = { x0, x1, y0, y1, r: 1.2 * rm + 0.3, near: -a, far: -b };
    }
    let zF;
    if (f.focus === "front") zF = hi;
    else {
      const c = cam.center || cam.sceneCenter;
      zF = zOf(c[0], c[1], c[2]);
    }
    const range = Math.max(zF - lo, 0.25 * 0.5 * (sFront - sBack), 1e-3);
    const start = Math.min(Math.max(+f.blurStart || 0, 0), 0.95);
    const sigmaMax = (amount / 100) * viewTexH;
    if (sigmaMax < 0.35) return null;
    let d;
    if (fast) {
      const ss = Math.max(1, Math.round(fp.ss || 1));
      let kd = Math.max(DOF_FAST_DEV, Math.ceil((3 * sigmaMax) / ss / DOF_FAST_TAPS));
      if (kd > 1 && kd % 2) kd++;                // 1 or even at every supersampling: the same picture moving and still
      if (kd * ss > 1 && (kd * ss) % 2) kd++;    // kd 1 at an odd supersampling (3): 2 device pixels, k even
      const k = Math.min(16, kd * ss);
      d = { focus: -zF, range, start, sigmaMax, step: 1, taps: Math.min(DOF_FAST_TAPS, Math.ceil((3 * sigmaMax) / k)), fast: k };
    } else {
      const step = Math.max(1, Math.ceil((3 * sigmaMax) / DOF_TAPS));
      d = { focus: -zF, range, start, sigmaMax, step, taps: Math.min(DOF_TAPS, Math.ceil((3 * sigmaMax) / step)), fast: 0 };
    }
    d.rect = Viewer._dofRect(fp, box, d.fast ? (d.taps + 2) * d.fast : d.taps * d.step + 2);
    return d;
  }

  static _dofRect(fp, box, pad) {
    if (!box || fp.tile) return null;
    const P = fp.proj, W = fp.targetW, H = fp.targetH, r = box.r;
    let ax = [box.x0 - r, box.x1 + r], ay = [box.y0 - r, box.y1 + r];
    if (!fp.ortho) {
      const dn = box.near - r, df = box.far + r;
      if (!(dn > 1e-3)) return null; // atoms at or behind the eye
      const proj = (c, low) => (low === c < 0 ? c / dn : c / df);
      ax = [proj(ax[0], true), proj(ax[1], false)];
      ay = [proj(ay[0], true), proj(ay[1], false)];
    }
    const nx0 = P[0] * ax[0] + P[12], nx1 = P[0] * ax[1] + P[12], ny0 = P[5] * ay[0] + P[13], ny1 = P[5] * ay[1] + P[13];
    const x0 = Math.max(0, Math.floor((nx0 * 0.5 + 0.5) * W) - pad), x1 = Math.min(W, Math.ceil((nx1 * 0.5 + 0.5) * W) + pad);
    const y0 = Math.max(0, Math.floor((ny0 * 0.5 + 0.5) * H) - pad), y1 = Math.min(H, Math.ceil((ny1 * 0.5 + 0.5) * H) + pad);
    if (!(x1 > x0 && y1 > y0)) return [0, 0, 0, 0];
    if ((x1 - x0) * (y1 - y0) > 0.9 * W * H) return null;
    return [x0, y0, x1 - x0, y1 - y0];
  }

  _dofUniforms(u, fp, d, sigmaMax, df, base = 0) {
    const gl = this.gl;
    gl.uniform1i(u.uDepth, 9);
    gl.uniform1f(u.uSigmaMax, sigmaMax);
    gl.uniform1f(u.uBase, base);
    gl.uniform1f(u.uFocus, d.focus);
    gl.uniform1f(u.uDepthRange, d.range);
    gl.uniform1f(u.uStart, d.start);
    gl.uniform1i(u.uDF, df);
    gl.uniform1i(u.uOrtho, fp.ortho ? 1 : 0);
    gl.uniform1f(u.uNear, fp.near);
    gl.uniform1f(u.uFar, fp.far);
  }

  _focalBlur(scene, aux, fp) {
    const gl = this.gl, d = fp.dof;
    const t0 = this.dofTiming ? performance.now() : 0; // (dofTiming: measure the pass, info.dofMs)
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    const lin = d.fast ? gl.LINEAR : gl.NEAREST;
    const mk = () => new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: lin }], depth: null });
    const keys = d.fast ? ["dofL0", "dofL1", "dofL2"] : ["dofA", "dofB"];
    const tw = d.fast ? Math.ceil(scene.width / d.fast) : scene.width, th = d.fast ? Math.ceil(scene.height / d.fast) : scene.height;
    for (const key of keys) { aux[key] ??= mk(); aux[key].resize(tw, th); }
    if (d.fast) {
      aux.dofM ??= new Target(gl, { color: [{ internalFormat: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST }], depth: null });
      aux.dofM.resize(tw, th);
    }
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, scene.depthTexture);
    gl.bindVertexArray(this._emptyVao);
    if (d.fast) this._focalBlurFast(scene, aux, fp);
    else {
      const p = this._prog("dof");
      gl.useProgram(p.program);
      const u = p.uniforms;
      this._dofUniforms(u, fp, d, d.sigmaMax, 1);
      gl.uniform1i(u.uSrc, 10);
      gl.uniform1f(u.uStep, d.step);
      gl.uniform1f(u.uSMin, 0.5 * d.step);
      gl.uniform1i(u.uTaps, d.taps);
      const reach = d.taps * d.step;
      const R = d.rect, RX = R && Viewer._grow(R, 0, reach, scene.width, scene.height);
      for (const [src, dst, dir, r] of [[scene, aux.dofA, [1, 0], RX], [aux.dofA, aux.dofB, [0, 1], R]]) {
        dst.bind();
        Viewer._scissor(gl, r);
        gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, src.textures[0]);
        gl.uniform2f(u.uDir, dir[0], dir[1]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, null);
      const W = scene.width, H = scene.height;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, aux.dofB.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scene.fb);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST); // (scissored to d.rect)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, null);
    scene.bind();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    const s = this.style;
    if (this._sel && s.selection.mode !== "tint" && s.selection.width > 0 && this._sel.includes(1)) {
      this._bindAtomTextures();
      this._drawAtoms(fp, 0, false, true);
      if (this._nTransparent) this._drawAtoms(fp, 1, false, true);
    }
    gl.depthMask(true);
    if (this.dofTiming) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); this.info.dofMs = performance.now() - t0; }
  }

  static _grow(r, gx, gy, W, H) {
    const x0 = Math.max(0, r[0] - gx), y0 = Math.max(0, r[1] - gy);
    return [x0, y0, Math.max(0, Math.min(W, r[0] + r[2] + gx) - x0), Math.max(0, Math.min(H, r[1] + r[3] + gy) - y0)];
  }

  static _scissor(gl, r) {
    if (!r) { gl.disable(gl.SCISSOR_TEST); return; }
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(r[0], r[1], r[2], r[3]);
  }

  _focalBlurFast(scene, aux, fp) {
    const gl = this.gl, d = fp.dof, k = d.fast;
    const lw = aux.dofL0.width, lh = aux.dofL0.height, t = d.taps + 2, R = d.rect;
    const RL = R && Viewer._grow([Math.floor(R[0] / k), Math.floor(R[1] / k), Math.ceil(R[2] / k) + 1, Math.ceil(R[3] / k) + 1], 2, 2, lw, lh);
    const base = k > 1 ? DOF_FAST_BASE : 0;
    const pd = this._prog("dofdown");
    gl.useProgram(pd.program);
    aux.dofL0.bind();
    Viewer._scissor(gl, RL && Viewer._grow(RL, t, t, lw, lh));
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, scene.textures[0]);
    this._dofUniforms(pd.uniforms, fp, d, d.sigmaMax / k, k);
    gl.uniform1i(pd.uniforms.uSrc, 10);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (d.taps > DOF_FAST_WIN) {
      const pm = this._prog("dofmax");
      gl.useProgram(pm.program);
      aux.dofM.bind();
      Viewer._scissor(gl, RL && Viewer._grow(RL, t, t, lw, lh));
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, aux.dofL0.textures[0]);
      gl.uniform1i(pm.uniforms.uSrc, 10);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (const [src, dst, dir, w, r] of [[aux.dofL0, aux.dofL1, [1, 0], false, RL && Viewer._grow(RL, 0, t, lw, lh)], [aux.dofL1, aux.dofL2, [0, 1], true, RL]]) {
      const p = this._prog("doffast", w ? { DOF_W: 1 } : {});
      gl.useProgram(p.program);
      const u = p.uniforms;
      this._dofUniforms(u, fp, d, d.sigmaMax / k, k, base);
      gl.uniform1i(u.uSrc, 10);
      gl.uniform1i(u.uRef, 11);
      gl.uniform1i(u.uMax, 12);
      gl.uniform1f(u.uSMin, k > 1 ? 0.25 : 0.5); // half a scene texel, as the full pass (R47: k = 1)
      gl.uniform1i(u.uTaps, d.taps);
      gl.uniform2f(u.uDir, dir[0], dir[1]);
      dst.bind();
      Viewer._scissor(gl, r);
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, src.textures[0]);
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, aux.dofL0.textures[0]);
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, aux.dofM.textures[0]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, null);
    const pc = this._prog("dofcomp");
    gl.useProgram(pc.program);
    this._dofUniforms(pc.uniforms, fp, d, d.sigmaMax, k, base);
    gl.uniform1i(pc.uniforms.uBlur, 10);
    gl.uniform1i(pc.uniforms.uCode, 11);
    gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, aux.dofL1.textures[0]); // R47: the blur codes
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, aux.dofL2.textures[0]);
    scene.bind();
    Viewer._scissor(gl, R);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, scene.depthTexture, 0);
    gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, null);
  }

  _drawTransparentAtoms(scene, aux, fp) {
    const gl = this.gl;
    aux.depthSave ??= new Target(gl, { color: [], depth: "texture" });
    const save = aux.depthSave;
    if (save.resize(scene.width, scene.height)) this._bindAtomTextures();
    Viewer._blitDepth(gl, scene, save);
    scene.bind();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.colorMask(false, false, false, false);
    gl.depthMask(true);
    this._drawAtoms(fp, 1, false);
    this._drawBonds(fp, 1, false);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this._drawAtoms(fp, 1, false);
    this._drawBonds(fp, 1, false);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    Viewer._blitDepth(gl, save, scene);
    scene.bind();
  }

  static _blitDepth(gl, from, to) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fb);
    gl.depthMask(true);
    gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  _drawVdw(scene, aux, fp) {
    const gl = this.gl, v = this._vdw;
    aux.vdw ??= new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }], depth: "texture" });
    const T = aux.vdw;
    T.resize(scene.width, scene.height);
    const bub = v.look === "bubbles" ? this._vdwCells(fp) : null;
    T.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (bub) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
    }
    this._bindAtomTextures();
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this._tex.rad);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, scene.depthTexture);
    if (bub) {
      this._uploadCells("vdw", bub.cells, bub.pos, bub.R);
      gl.activeTexture(gl.TEXTURE0 + CELL_ORDER_UNIT); gl.bindTexture(gl.TEXTURE_2D, bub.order);
      gl.activeTexture(gl.TEXTURE0);
    }
    const p = this._prog("atom", bub ? { VDW: 1, BUBBLE: 1 } : { VDW: 1 });
    this._common(p, fp);
    this._clipUniforms(p, "vdw", fp);
    const u = p.uniforms;
    gl.uniform1i(u.uPass, 3);
    gl.uniform1i(u.uDisc, 0);
    gl.uniform1f(u.uHaloPx, 0);
    gl.uniform1f(u.uSelTint, 0);
    gl.uniform1f(u.uSelDotPx, 0);
    gl.uniform1f(u.uStrokeWorld, 0);
    gl.uniform1f(u.uMinRadius, 0);
    gl.uniform1i(u.uGradient, 0);
    gl.uniform1f(u.uOutlinePx, 0);
    gl.uniform1f(u.uOutlineWorld, 0);
    gl.uniform1i(u.uRad, 4);
    gl.uniform1f(u.uRadScale, v.scale);
    gl.uniform4fv(u.uVdwColor, v.color ? [v.color[0], v.color[1], v.color[2], 1] : [0, 0, 0, 0]);
    gl.uniform1i(u.uOpaqueDepth, 6);
    gl.bindVertexArray(this._atomVao);
    if (bub) {
      gl.uniform1i(u.uCells, CELL_UNIT);
      gl.uniform1i(u.uCellOrder, CELL_ORDER_UNIT);
      gl.uniform1i(u.uCellRows, bub.cells.m);
      gl.uniform4f(u.uVdwLook, v.opacity, BUBBLE_FILM[3], BUBBLE_FILM[2], 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, bub.cells.m);
      gl.activeTexture(gl.TEXTURE0 + CELL_ORDER_UNIT); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0 + CELL_UNIT); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    } else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this._n);
    scene.bind();
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const f = this._prog("fade");
    gl.useProgram(f.program);
    gl.uniform1f(f.uniforms.uOpacity, bub ? 1 : v.opacity);
    this._fullscreen(f, 4, T.textures[0]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    this._bindAtomTextures();
  }

  _vdwCells(fp) {
    const gl = this.gl, v = this._vdw, n = this._n, f = this._flags, Z = this.structure?.Z;
    if (n > BUBBLE_VDW_MAX) return null;
    const rk = `${v.table}|${v.scale}|${n}|${Z ? Z.length : 0}`;
    if (this._vdwR?.key !== rk || this._vdwR.Z !== Z) {
      const R = new Float32Array(n);
      for (let i = 0; i < n; i++) R[i] = tableRadius(v.table, Z ? Z[i] : 6) * v.scale;
      this._vdwR = { key: rk, Z, R };
    }
    const R = this._vdwR.R, atoms = [];
    for (let i = 0; i < n; i++) if (!(f[i] & 1) && R[i] > 0) atoms.push(i);
    if (!atoms.length) return null;
    const k = fp.vib || 0, md = k && this._vib ? this._vib.mode : null;
    let pos = this._pos;
    if (md) {
      pos = this._vdwPos && this._vdwPos.length >= 3 * n ? this._vdwPos : (this._vdwPos = new Float32Array(3 * n));
      for (let q = 0; q < 3 * n; q++) pos[q] = this._pos[q] + k * md[q];
    }
    const cells = (this._cells ??= new CellCache()).get("vdw", pos, R, atoms, { maxWalls: BUBBLE_VDW_WALLS });
    const mt = this.caps?.maxTexture || 4096;
    if (2 + 2 * cells.maxWalls > mt || cells.m > mt) return null;
    const ord = cellOrder(cells, pos, R, fp.view, !!fp.ortho, this._vdwOrd);
    this._vdwOrd = ord;
    const rows = Math.max(1, Math.ceil(cells.m / TEX_WIDTH));
    let o = this._cellTex.order;
    gl.activeTexture(gl.TEXTURE0 + CELL_ORDER_UNIT);
    if (!o || o.h !== rows) {
      if (o?.tex) gl.deleteTexture(o.tex);
      o = this._cellTex.order = { tex: createTexture(gl, { internalFormat: gl.R32F, format: gl.RED, type: gl.FLOAT, width: TEX_WIDTH, height: rows }), h: rows };
      o.buf = new Float32Array(TEX_WIDTH * rows);
    }
    o.buf.fill(0);
    o.buf.set(ord.subarray(0, cells.m));
    updateTexture(gl, o.tex, { format: gl.RED, type: gl.FLOAT, width: TEX_WIDTH, height: rows, data: o.buf });
    gl.activeTexture(gl.TEXTURE0);
    if (this.info) this.info.vdwBubble = { cells: cells.m, walls: cells.stats.wallsPerCell, maxWalls: cells.stats.maxWalls, ms: +(cells.ms || 0).toFixed(2) };
    return { cells, pos, R, order: o.tex };
  }

  _fullscreen(prog, unit, tex) {
    const gl = this.gl;
    gl.useProgram(prog.program);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(prog.uniforms.uSrc, unit);
    gl.bindVertexArray(this._emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _meshesPeel(scene, aux, fp, extraDraw = null) {
    const gl = this.gl;
    const W = scene.width, H = scene.height;
    const cf = fp.layer?.colorFormat || { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    const mk = (depth) => new Target(gl, { color: [cf], depth });
    aux.peelA ??= mk("texture");
    aux.peelB ??= mk("texture");
    aux.peelAcc ??= mk(null);
    for (const t of [aux.peelA, aux.peelB, aux.peelAcc]) t.resize(W, H);
    aux.peelAcc.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const copy = this._prog("copy");
    let layers = fp.layer?.peelLayers || Math.max(1, Math.min(8, Math.round(this.style.quality.peelLayers) || 4));
    if (!fp.layer && fp.fastMotion) layers = Math.min(layers, 2);
    const defs = fp.layer?.surfFront ? { PEEL: 1, LAYER_HL: 1 } : { PEEL: 1 };
    for (let k = 0; k < layers; k++) {
      const T = k % 2 ? aux.peelB : aux.peelA, prev = k % 2 ? aux.peelA : aux.peelB;
      T.bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);
      this._bindAtomTextures();
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, scene.depthTexture);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, k ? prev.depthTexture : scene.depthTexture);
      fp.layer?.bindPeel?.();
      this._drawMeshes(fp, "transparent", false, defs, (p) => {
        gl.uniform1i(p.uniforms.uOpaqueDepth, 6);
        gl.uniform1i(p.uniforms.uPrevDepth, 7);
        gl.uniform1i(p.uniforms.uPeelIndex, k);
        if (defs.LAYER_HL) gl.uniform1i(p.uniforms.uSurfFront, 9);
      });
      extraDraw?.(k);
      aux.peelAcc.bind();
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE_MINUS_DST_ALPHA, gl.ONE);
      this._fullscreen(copy, 4, T.textures[0]);
    }
    scene.bind();
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this._fullscreen(copy, 4, aux.peelAcc.textures[0]);
  }

  _meshesWboit(scene, aux, fp) {
    const gl = this.gl;
    aux.oit ??= new Target(gl, { color: [{ internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }, { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }], depth: null });
    const oit = aux.oit;
    oit.resize(scene.width, scene.height);
    oit.attachDepth(scene.depthTexture);
    oit.bind();
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    this._bindAtomTextures();
    this._drawMeshes(fp, "transparent", false, { OIT: 1 });
    scene.bind();
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const c = this._prog("oit");
    gl.useProgram(c.program);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, oit.textures[0]);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, oit.textures[1]);
    gl.uniform1i(c.uniforms.uAccum, 4);
    gl.uniform1i(c.uniforms.uWeight, 5);
    gl.bindVertexArray(this._emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _meshesBlend(fp) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    for (const face of [gl.FRONT, gl.BACK]) {
      for (const m of this.meshes.values()) {
        if (!m.visible || !m.gpu || m.wireframe || this._meshOpaque(m)) continue;
        const d = m.gpu.vol ? { VOLUME: 1 } : m.gpu.hasScalars ? { SCALAR: 1 } : {};
        if (m.gpu.spheres) {
          if (face !== gl.BACK) continue;
          d.SPHERES = 1;
        }
        const p = this._prog("mesh", d);
        this._common(p, fp);
        this._meshUniforms(p, m, fp);
        if (m.gpu.spheres) { gl.disable(gl.CULL_FACE); this._drawMesh(p, m); gl.enable(gl.CULL_FACE); continue; }
        gl.bindVertexArray(m.gpu.vao);
        gl.cullFace(face);
        if (m.gpu.indexed) gl.drawElements(gl.TRIANGLES, m.gpu.count, gl.UNSIGNED_INT, 0);
        else gl.drawArrays(gl.TRIANGLES, 0, m.gpu.count);
      }
    }
    gl.disable(gl.CULL_FACE);
  }

  _ambientOcclusion(scene, aux, fp) {
    const gl = this.gl, a = this.style.ao;
    const W = Math.max(1, scene.width >> 1), H = Math.max(1, scene.height >> 1);
    const mk = () => new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR }], depth: null });
    aux.ao ??= mk();
    aux.aoTmp ??= mk();
    aux.ao.resize(W, H);
    aux.aoTmp.resize(W, H);
    const inv = mat4Invert(fp.proj) || new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, scene.depthTexture);
    aux.ao.bind();
    const p = this._prog("ao");
    gl.useProgram(p.program);
    gl.uniform1i(p.uniforms.uDepth, 5);
    gl.uniformMatrix4fv(p.uniforms.uInvProj, false, inv);
    gl.uniform2f(p.uniforms.uAoSize, W, H);
    gl.uniform1f(p.uniforms.uRadius, a.radius);
    gl.uniform1f(p.uniforms.uProjScale, fp.proj[5] * scene.height * 0.5);
    gl.uniform1i(p.uniforms.uOrtho, fp.ortho ? 1 : 0);
    gl.uniform1f(p.uniforms.uIntensity, a.intensity);
    gl.uniform2f(p.uniforms.uAoOrigin, fp.aoOrigin?.[0] ?? 0, fp.aoOrigin?.[1] ?? 0);
    gl.bindVertexArray(this._emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const b = this._prog("aoblur");
    gl.useProgram(b.program);
    gl.uniform1i(b.uniforms.uDepth, 5);
    gl.uniform1i(b.uniforms.uAO, 6);
    gl.uniformMatrix4fv(b.uniforms.uInvProj, false, inv);
    gl.uniform2f(b.uniforms.uAoSize, W, H);
    gl.uniform1f(b.uniforms.uRadius, a.radius);
    for (const [src, dst, dir] of [[aux.ao, aux.aoTmp, [1, 0]], [aux.aoTmp, aux.ao, [0, 1]]]) {
      dst.bind();
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, src.textures[0]);
      gl.uniform2f(b.uniforms.uDir, dir[0], dir[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.depthMask(true);
    return aux.ao.textures[0];
  }

  _aoActive(moving) {
    return !!this.style.ao?.enabled && !moving && !this._lowTier();
  }

  _resolve(scene, fp, ss, { fxaa = false, offset = [0, 0], ao = null } = {}) {
    const gl = this.gl, s = this.style;
    const p = this._prog("resolve");
    gl.useProgram(p.program);
    const u = p.uniforms;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, scene.textures[0]);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, scene.depthTexture);
    gl.uniform1i(u.uColor, 4);
    gl.uniform1i(u.uDepth, 5);
    gl.uniform1i(u.uSS, Math.max(1, Math.round(ss)));
    gl.uniform1i(u.uUp, ss < 1 ? Math.round(1 / ss) : 1);
    gl.uniform2i(u.uSrcOffset, offset[0], offset[1]);
    const o = s.outline;
    const edge = o.enabled && o.post && !this._lowTier();
    gl.uniform1f(u.uEdgeStrength, edge ? o.postStrength : 0);
    gl.uniform1f(u.uEdgePx, Math.max(1, (o.units === "px" ? o.width : 1.2) * fp.pxRatio * 0.6));
    gl.uniform1f(u.uEdgeDepth, 0.6);
    gl.uniform3fv(u.uEdgeColor, parseColor(o.color).slice(0, 3));
    gl.uniform1i(u.uFxaa, fxaa ? 1 : 0);
    gl.uniform1i(u.uOrtho, fp.ortho ? 1 : 0);
    gl.uniform1f(u.uNear, fp.near);
    gl.uniform1f(u.uFar, fp.far);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, ao || this._white);
    gl.uniform1i(u.uAO, 6);
    gl.uniform1f(u.uAOStrength, ao ? s.ao.strength : 0);
    gl.bindVertexArray(this._emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _frame(time) {
    this._raf = 0;
    if (this._destroyed) return;
    const now = performance.now();
    this._syncSize();
    if (this._inertia) {
      const it = this._inertia;
      const dt = Math.min(50, now - it.last);
      it.last = now;
      const k = Math.pow(0.92, dt / 16.7);
      it.dx *= k; it.dy *= k;
      this.camera.rotateScreen(it.dx * dt / 16.7, it.dy * dt / 16.7, it.speed);
      this._movingUntil = now + IDLE_MS;
      if (Math.hypot(it.dx, it.dy) < 0.05) { this._inertia = null; this._markMoving(); }
    }
    const vib = this._vib;
    this._vibNow = vib ? this.vibrationOffset(now) : 0;
    const moving = now < this._movingUntil;
    this._paceMotion?.(now, moving);
    const hidden = this._hadLayout && !this._hasLayoutBox();
    if (hidden) {
    } else if (!this.gl) {
      this._render2D();
    } else if (!this._lost) {
      try {
        this._renderGL(moving);
        if (this._renderError) { this._renderError = false; this.overlay.setNotice(null); }
      } catch (err) {
        console.error("render failed", err);
        this._renderError = true;
        this.overlay.setNotice("Rendering error: " + String(err.message || err).split("\n")[0]);
      }
    }
    this.overlay.draw();
    if (this._viewVersion !== this._emittedView) {
      this._emittedView = this._viewVersion;
      this._emit("view-changed", {});
      this.app?.emit?.("view-changed", {});
    }
    for (const cb of [...this._frameCbs]) {
      try { cb({ viewer: this, camera: this.camera, time: now }); } catch (e) { console.error("onFrame callback failed", e); }
    }
    this._emit("frame", { time: now, moving });
    if (((vib && !vib.paused) || this._inertia) && !hidden) this.requestRender();
  }

  _renderGL(moving) {
    const gl = this.gl;
    const ss = this._chooseSS(moving);
    const W = this.canvas.width, H = this.canvas.height;
    const k = this._pixelScale ?? 1;
    const fp = this._frameParams(this.camera, W * ss, H * ss, this._dpr * ss * k, null, moving, ss, k);
    fp.dof = this._dofParams(this.camera, fp, H * ss, moving, true);
    fp.fastMotion = moving && ss < 1;
    fp.interactive = true;

    this.info.dofFrame = fp.dof ? (fp.dof.fast ? "fast" : "full") : null;
    this._scene.resize(W * ss, H * ss);
    this._drawScene(this._scene, this._aux, fp, {});
    const ao = this._aoActive(moving) ? this._ambientOcclusion(this._scene, this._aux, fp) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    this._resolve(this._scene, fp, ss, { fxaa: ss === 1 && this.style.quality.fxaa, ao });
    this._lastFp = fp;
    this.info.supersample = ss;
    this.info.points = fp.points;
    this.info.lodLines = !!fp.lodLines;
  }

  _fallbackOptions(screen = false) {
    const s = this.style;
    const look = screen ? this._look : null;
    const uniformBond = s.bond.color === "uniform" ? s.bond.uniformColor : null;
    return {
      pos: this.getDisplayedPositions(), radii: this._radii, colors: this._baseColors, bonds: this._bonds,
      orders: this._orders, showOrders: s.bond.showOrders, hidden: this._hidden, selected: this._sel,
      background: look?.background || s.background, bondRadius: s.bond.radius,
      bondColor: uniformBond && look?.bondColor ? look.bondColor : uniformBond, selectionColor: look?.selection?.color || s.selectionColor,
    };
  }

  _render2D() {
    if (!this._ctx2d) return;
    this._updateSceneBounds();
    drawFallback2D(this._ctx2d, { ...this._fallbackOptions(true), width: this._cssW, height: this._cssH, dpr: this._dpr, camera: this.camera });
  }

  _renderPick() {
    const gl = this.gl;
    const W = Math.max(1, Math.round(this._cssW)), H = Math.max(1, Math.round(this._cssH));
    this._pickTarget.resize(W, H);
    const fp = this._frameParams(this.camera, W, H, 1, null, false);
    fp.points = false;
    fp.lodLines = false;
    this._pickTarget.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    this._bindAtomTextures();
    gl.depthMask(false);
    this._drawMeshes(fp, "transparent", true);
    gl.depthMask(true);
    this._drawAtoms(fp, 2, true);
    this._drawBonds(fp, 2, true);
    this._drawMeshes(fp, "opaque", true);
    this._drawVectors(fp, true);
    this._pickDirty = false;
    this._pickVib = this._vibNow;
  }

  _decodePick(res) {
    if (!res || !res.kind) return { kind: null, index: -1 };
    if (res.kind === "mesh") {
      for (const [id, m] of this.meshes) if (m.slot === res.index) return { kind: "mesh", index: res.index, id };
      return { kind: "mesh", index: res.index, id: null };
    }
    if (res.kind === "vector") {
      const slot = Math.floor(res.index / 2 ** VECTOR_SHIFT), i = res.index % 2 ** VECTOR_SHIFT;
      for (const [id, v] of this.vectors) if (v.slot === slot) return { kind: "vector", index: i, id };
      return { kind: "vector", index: i, id: null };
    }
    return { kind: res.kind, index: res.index };
  }

  pick(x, y, { radius = 4 } = {}) {
    if (!this.gl || this._lost) return this._cpuPick(x, y);
    const gl = this.gl;
    this._syncSize();
    if (this._pickDirty || this._vib) this._renderPick();
    const W = this._pickTarget.width, H = this._pickTarget.height;
    const px = Math.round(x), py = H - 1 - Math.round(y);
    const r = Math.max(0, Math.round(radius));
    const x0 = Math.max(0, px - r), y0 = Math.max(0, py - r);
    const x1 = Math.min(W - 1, px + r), y1 = Math.min(H - 1, py + r);
    if (x1 < x0 || y1 < y0) return { kind: null, index: -1 };
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const buf = new Uint8Array(4 * w * h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._pickTarget.fb);
    gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const res = pickFromBlock(buf, w, h, px - x0, py - y0);
    return this._decodePick(res);
  }

  async pickAsync(x, y) {
    if (!this.gl || this._lost) return this._cpuPick(x, y);
    const gl = this.gl;
    this._syncSize();
    if (this._pickDirty || this._vib) this._renderPick();
    const W = this._pickTarget.width, H = this._pickTarget.height;
    const px = Math.min(W - 1, Math.max(0, Math.round(x))), py = Math.min(H - 1, Math.max(0, H - 1 - Math.round(y)));
    const pbo = gl.createBuffer(); // one per request: overlapping hover picks must not share it
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 4, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._pickTarget.fb);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const live = () => !this._lost && this.gl === gl && !gl.isContextLost();
    for (let k = 0; k < 30 && live(); k++) {
      await nextFrameOrTimeout(); // rAF does not run in hidden windows: a timer keeps the promise settling
      if (!live()) break;
      const st = gl.clientWaitSync(sync, 0, 0);
      if (st === gl.ALREADY_SIGNALED || st === gl.CONDITION_SATISFIED) break;
    }
    if (!live()) return this._cpuPick(x, y); // objects of a lost context are gone with it
    gl.deleteSync(sync);
    const out = new Uint8Array(4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(pbo);
    return this._decodePick(decodePickPixel(out[0], out[1], out[2], out[3]));
  }

  visibleAtomsInRect(rect = null) {
    if (!this.gl || this._lost || !this._n) return this._n ? null : new Uint32Array(0);
    const gl = this.gl;
    this._syncSize();
    if (this._pickDirty || this._vib) this._renderPick();
    const W = this._pickTarget.width, H = this._pickTarget.height;
    const r = rect || { x0: 0, y0: 0, x1: W, y1: H };
    const x0 = Math.max(0, Math.floor(Math.min(r.x0, r.x1))), x1 = Math.min(W - 1, Math.ceil(Math.max(r.x0, r.x1)));
    const yt = Math.max(0, Math.floor(Math.min(r.y0, r.y1))), yb = Math.min(H - 1, Math.ceil(Math.max(r.y0, r.y1)));
    if (x1 < x0 || yb < yt) return new Uint32Array(0);
    const w = x1 - x0 + 1, h = yb - yt + 1;
    const buf = new Uint8Array(4 * w * h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._pickTarget.fb);
    gl.readPixels(x0, H - 1 - yb, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const seen = new Uint8Array(this._n);
    let count = 0;
    for (let k = 0; k < buf.length; k += 4) {
      const a = buf[k + 3];
      if ((a & 7) !== 1) continue;                                   // kind 1 = atom (render/picking.js)
      const i = buf[k] + buf[k + 1] * 256 + buf[k + 2] * 65536 + (a >> 3) * 16777216 - 1;
      if (i >= 0 && i < this._n && !seen[i]) { seen[i] = 1; count++; }
    }
    const out = new Uint32Array(count);
    for (let i = 0, t = 0; i < this._n; i++) if (seen[i]) out[t++] = i;
    return out;
  }

  _cpuPick(x, y) {
    if (!this._n) return { kind: null, index: -1 };
    const scr = this.projectAtoms();
    const cam = this.camera;
    const rpx = new Float32Array(this._n);
    const view = cam.viewMatrix();
    const p = this.getDisplayedPositions();
    for (let i = 0; i < this._n; i++) {
      const z = view[2] * p[3 * i] + view[6] * p[3 * i + 1] + view[10] * p[3 * i + 2] + view[14];
      rpx[i] = Math.max(this._radii[i], 0.25) / cam.pixelSize(z);
    }
    const mask = this._pickMask();
    const a = cpuPickAtom(scr, rpx, x, y, { hidden: mask });
    if (a >= 0) return { kind: "atom", index: a };
    const b = cpuPickBond(scr, this._bonds, x, y, { hidden: mask });
    return b >= 0 ? { kind: "bond", index: b } : { kind: null, index: -1 };
  }

  async renderImage({ scale = 1, width = null, height = null, transparent = false, background = null, supersample = "auto", dpi = null, overlay = true, type = "image/png", quality = undefined, canvas = false, fxaa = null, viewSize = null } = {}) {
    try { this.app?.display?.flushStyle?.(); } catch (e) { console.error("renderImage: style flush", e); }
    this._syncSize();
    this._updateSceneBounds();
    if (this._vib?.paused) this._vibNow = this.vibrationOffset();
    const wide = viewSize?.w > 0 && viewSize?.h > 0;
    const viewW = wide ? +viewSize.w : this._cssW, viewH = wide ? +viewSize.h : this._cssH;
    const g = wide ? viewH / Math.max(1, this._cssH) : 1;
    const viewHH = this.camera.halfHeight * g;
    const planArgs = {
      viewWidth: viewW, viewHeight: viewH, width, height, scale, supersample,
      maxTarget: this.gl ? Math.min(this.caps.maxTexture, this.caps.maxRenderbuffer, 4096) : 4096,
    };
    let plan = planExport(planArgs);
    if (plan.tiles.length > 1) {
      const hh = exportHalfHeight(viewW, viewH, viewHH, plan.outW, plan.outH);
      let pxPerA = plan.outH / (2 * hh);
      if (this.camera.isPerspective) {
        const near = this.camera.nearFar()[0];
        pxPerA *= this.camera.distance / Math.max(near, 1e-3);
      }
      const o = this.style.outline;
      plan = planExport({
        ...planArgs,
        margin: exportMargin({
          pxPerA, ss: plan.ss, scale: plan.scale * (this._pixelScale ?? 1),
          aoRadius: this._aoActive(false) ? this.style.ao.radius : 0,
          edgePx: o.enabled && o.post ? (o.units === "px" ? o.width : 1.2) : 0,
          blurPx: (+this.style.fog.blur || 0) * plan.outH / 100,
        }),
      });
    }
    const { outW, outH, ss, tiles } = plan;
    if (outW > MAX_CANVAS_SIDE || outH > MAX_CANVAS_SIDE || outW * outH > MAX_CANVAS_AREA) {
      throw new Error(`renderImage: ${outW}×${outH} px is larger than the largest image the browser can encode (max ${MAX_CANVAS_SIDE} px per side, ${Math.round(MAX_CANVAS_AREA / 1e6)} Mpx)`);
    }
    const doc = this.canvas.ownerDocument;
    const out = doc.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error(`renderImage: could not allocate a ${outW}×${outH} image`);
    const cam = new Camera();
    cam.setState(this.camera.getState());
    if (wide) cam.fov = (2 * Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * g) * 180) / Math.PI;
    cam.halfHeight = exportHalfHeight(viewW, viewH, viewHH, outW, outH);
    cam.setViewport(outW / plan.scale, outH / plan.scale);
    cam.setScene(this.camera.sceneCenter, this.camera.sceneRadius);
    if (overlay) {
      const W = outW / plan.scale, H = outH / plan.scale;
      let rl = 0, rr = 0;
      for (const e of this.overlay.callbacks) {
        if (!e.reserve) continue;
        try { const r = e.reserve({ width: W, height: H }) || {}; rl = Math.max(rl, r.left || 0); rr = Math.max(rr, r.right || 0); } catch (_) { /* ignore */ }
      }
      if (rl + rr > 0 && W - rl - rr > 0.3 * W) {
        cam.halfHeight *= W / (W - rl - rr);
        cam.pan[0] += ((rl - rr) / 2) * ((2 * cam.halfHeight) / cam.height);
      }
    }
    const schemeBg = this._schemeBg || this._bg;
    const bg = background ? parseColor(background) : schemeBg;
    const customBg = !!background || this._bg !== schemeBg;
    if (this.gl && !this._lost) {
      const gl = this.gl;
      const E = {
        scene: new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR }], depth: "texture" }),
        aux: {},
        out: new Target(gl, { color: [{ internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }], depth: null }),
      };
      try {
        await this._renderTiles(E, { cam, plan, ctx, bg, customBg, transparent, tiles, ss, outW, outH, fxaa });
      } finally {
        if (this.gl === gl && !gl.isContextLost()) {
          E.scene.destroy();
          E.out.destroy();
          for (const t of Object.values(E.aux)) t?.destroy?.();
        }
      }
      this.requestRender();
    } else {
      const bgCss = `rgb(${bg.slice(0, 3).map((v) => Math.round(v * 255)).join(",")})`;
      drawFallback2D(ctx, {
        ...this._fallbackOptions(), width: outW, height: outH, dpr: plan.scale, camera: cam,
        background: transparent ? "rgba(0,0,0,0)" : bgCss,
      });
    }
    if (overlay) {
      ctx.save();
      ctx.setTransform(plan.scale, 0, 0, plan.scale, 0, 0);
      this.overlay.drawInto(ctx, this._overlayFrame(true, cam, plan.scale, outW / plan.scale, outH / plan.scale));
      ctx.restore();
    }
    if (canvas) return out;
    const mime = type === "image/jpeg" || type === "image/webp" ? type : "image/png";
    const blob = await new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error(`${mime} encoding failed`))), mime, quality));
    if (!dpi || mime !== "image/png") return blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return new Blob([pngWithDpi(bytes, dpi)], { type: "image/png" });
  }

  async _renderTiles(E, { cam, plan, ctx, bg, customBg = false, transparent, tiles, ss, outW, outH, fxaa = null }) {
    const gl = this.gl;
    const vibNow = this._vibNow;
    const fogBg = customBg
      ? (!this.style.fog.color ? { bg, fogColor: bg.slice(0, 3), fogLab: labFromRgb255(bg.slice(0, 3).map((v) => Math.round(v * 255))) } : { bg })
      : null;
    const m = plan.margin || 0;
    for (const t of tiles) {
      if (this.gl !== gl || gl.isContextLost()) throw new Error("renderImage: the graphics context was lost during the export");
      const ex = tileBox(t, m, outH, ss);
      const k = this._pixelScale ?? 1;
      const fp = this._frameParams(cam, ex.w * ss, ex.h * ss, ss * plan.scale * k, tileFrustum(ex, outW, outH), false, ss, k);
      fp.aoOrigin = [(ex.x * ss) >> 1, ((outH - ex.y - ex.h) * ss) >> 1];
      if (fogBg) Object.assign(fp, fogBg);
      fp.look = null; // exports: the scheme's selection colour and bonds
      fp.vib = vibNow ?? 0;
      fp.fogToAlpha = !!transparent;
      fp.points = this.style.representation === "points";
      fp.lodLines = false;
      fp.dof = this._dofParams(cam, fp, outH * ss, false);
      E.scene.resize(ex.w * ss, ex.h * ss);
      this._drawScene(E.scene, E.aux, fp, { background: bg, transparentBg: transparent });
      const ao = this._aoActive(false) ? this._ambientOcclusion(E.scene, E.aux, fp) : null;
      E.out.resize(ex.w, ex.h);
      E.out.bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this._resolve(E.scene, fp, ss, { fxaa: ss === 1 && (fxaa ?? this.style.quality.fxaa), ao });
      const px = new Uint8Array(4 * t.w * t.h);
      gl.readPixels(ex.left, ex.bottom, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const img = new ImageData(unpremultiplyFlip(px, t.w, t.h), t.w, t.h);
      ctx.putImageData(img, t.x, t.y);
      if (tiles.length > 1) await yieldToEventLoop(); // keep the UI responsive on huge exports
    }
  }

  async renderLayer({ width, height, ss = 2, camera = null, region, viewSize = null, draw = [], hold = [], holdouts = null,
    fog = null, mode = "svg", signal = null, onProgress = null, kit = null, rect = null, appearance = null } = {}) {
    const gl = this.gl;
    if (!gl || this._lost || gl.isContextLost()) throw new Error("renderLayer: WebGL 2 is not available");
    const K = kit;
    if (!K?.HoldoutPass || !K.LAYER_RESOLVE_FS) throw new Error("renderLayer: the surface layer helpers (features/export/layer_gl.js LAYER_KIT) are missing");
    const { regionFrustum, composeFrustum, fogUniforms, alphaBBox } = K;
    try { this.app?.display?.flushStyle?.(); } catch (e) { console.error("renderLayer: style flush", e); }
    this._syncSize();
    this._updateSceneBounds();
    const t0 = performance.now();
    const W = Math.max(1, Math.round(width)), H = Math.max(1, Math.round(height));
    const vs = viewSize?.w > 0 && viewSize?.h > 0 ? { w: +viewSize.w, h: +viewSize.h } : { w: this._cssW, h: this._cssH };
    const cam = new Camera();
    cam.setState(camera || this.camera.getState());
    cam.setViewport(vs.w, vs.h);
    const sc = this.camera.sceneCenter, R0 = this.camera.sceneRadius;
    cam.setScene(sc, R0);
    if (holdouts && holdouts.nOpaque + holdouts.nPartial > 0) {
      const V = cam.viewMatrix();
      const zc = V[2] * sc[0] + V[6] * sc[1] + V[10] * sc[2] + V[14];
      const d = cam.distance;
      const need = Math.max(Math.abs(holdouts.zMax - d - zc), Math.abs(holdouts.zMin - d - zc));
      if (need > R0) cam.setScene(sc, need);
    }
    const emf = mode === "emf";
    const usable = (id) => { const m = this.meshes.get(id); return !!(m && m.visible && m.gpu); };
    const drawIds = new Set([...(draw || [])].filter(usable));
    const holdIds = new Set([...(hold || [])].filter((id) => usable(id) && !drawIds.has(id)));
    const opaqueMesh = (id) => this._meshOpaque(this.meshes.get(id));
    const drawT = new Set([...drawIds].filter((id) => !this.meshes.get(id).wireframe && !opaqueMesh(id)));
    const holdO = new Set([...holdIds].filter((id) => emf || opaqueMesh(id)));
    const holdT = new Set([...holdIds].filter((id) => !holdO.has(id)));
    const HP = new K.HoldoutPass(gl, (k, d) => this.programs.get("holdout", K.HOLDOUT_VS, K.HOLDOUT_FS, d));
    const RGBA8 = { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    const cf = this.caps.colorBufferFloat ? { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } : RGBA8;
    const rx = rect ? Math.max(0, Math.min(W - 1, Math.floor(rect.x))) : 0, ry = rect ? Math.max(0, Math.min(H - 1, Math.floor(rect.y))) : 0;
    const RW = rect ? Math.max(1, Math.min(W - rx, Math.ceil(rect.x + rect.w) - rx)) : W;
    const RH = rect ? Math.max(1, Math.min(H - ry, Math.ceil(rect.y + rect.h) - ry)) : H;
    const E = { F: null, U: null, out: null, aux: {} };
    let appTex = null;
    const out = new Uint8Array(RW * RH * 4);
    let passes = 0, plan = null;
    try {
      HP.upload(holdouts);
      const partial = !emf && (HP.has("partial") || holdT.size > 0);
      const ap = partial && appearance?.data && K.appearanceXf && appearance.cw > 0 && appearance.ch > 0 ? appearance : null;
      if (ap) {
        appTex = createTexture(gl, { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, width: ap.cw, height: ap.ch,
          data: ap.data instanceof Uint8Array ? ap.data : new Uint8Array(ap.data.buffer, ap.data.byteOffset, ap.data.byteLength) });
      }
      const k = this._pixelScale ?? 1;
      plan = planExport({ viewWidth: RW, viewHeight: RH, width: RW, height: RH, supersample: Math.max(1, Math.min(4, Math.round(ss) || 1)),
        maxTarget: Math.min(this.caps.maxTexture, this.caps.maxRenderbuffer, 1024) });
      const rf = regionFrustum(region, vs);
      const pxRatio = ((plan.ss * W) / region.w) * k;
      const fo = fogUniforms(fog, cam.distance);
      const fogOverride = { ...fo, lab: labFromRgb255(fo.color.map((v) => Math.round(v * 255))) };
      const peelLayers = Math.max(1, Math.min(8, (Math.round(this.style.quality.peelLayers) || 4) + (partial ? 1 : 0)));
      E.F = new Target(gl, { color: [cf], depth: "texture" });
      E.out = new Target(gl, { color: [RGBA8], depth: null });
      for (let ti = 0; ti < plan.tiles.length; ti++) {
        const t0t = plan.tiles[ti];
        const t = { x: rx + t0t.x, y: ry + t0t.y, w: t0t.w, h: t0t.h };       // layer px
        if (signal?.aborted) throw new DOMException("The surface layer was cancelled", "AbortError");
        if (this.gl !== gl || gl.isContextLost()) throw new Error("renderLayer: the graphics context was lost");
        const TW = t.w * plan.ss, TH = t.h * plan.ss;
        const fp = this._frameParams(cam, TW, TH, pxRatio, composeFrustum(rf, tileFrustum(t, W, H)), false, plan.ss, k);
        Object.assign(fp, { look: null, vib: 0, fogToAlpha: false, points: false, lodLines: false, dof: null, fogOverride });
        fp.layer = { only: drawIds, colorFormat: cf, peelLayers, surfFront: null, bindPeel: null };
        const hoArgs = { proj: fp.proj, eyeDist: cam.distance, outRect: [t.x, t.y, t.w, t.h] };
        let hfront = null;
        if (partial && HP.has("partial")) {
          E.aux.hfront ??= new Target(gl, { color: [], depth: "texture" });
          E.aux.hfront.resize(TW, TH);
          E.aux.hfront.bind();
          gl.depthMask(true);
          gl.clearDepth(1);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LESS);
          gl.disable(gl.BLEND);
          gl.colorMask(false, false, false, false);
          HP.draw("all", hoArgs);
          gl.colorMask(true, true, true, true);
          hfront = E.aux.hfront.depthTexture;
        }
        const appear = appTex ? { tex: appTex, xf: K.appearanceXf(ap, t, plan.ss) } : null;
        const o = { HP, hoArgs, hfront, holdO, holdT, drawIds, drawT, partial, emf, appear };
        E.F.resize(TW, TH);
        this._layerPass(E.F, E.aux, fp, { ...o, withDraw: true });
        passes++;
        if (partial) {
          E.U ??= new Target(gl, { color: [cf], depth: "texture" });
          E.U.resize(TW, TH);
          this._layerPass(E.U, E.aux, fp, { ...o, withDraw: false });
          passes++;
        }
        E.out.resize(t.w, t.h);
        E.out.bind();
        this._layerResolve(E.F, partial ? E.U : null, plan.ss, K.LAYER_RESOLVE_FS);
        const px = new Uint8Array(4 * t.w * t.h);
        gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const row = 4 * t.w;
        for (let y = 0; y < t.h; y++) {                   // GL rows bottom-up -> the layer's rows top-first
          const s0 = (t.h - 1 - y) * row;
          out.set(px.subarray(s0, s0 + row), ((t0t.y + y) * RW + t0t.x) * 4);
        }
        try { onProgress?.((ti + 1) / plan.tiles.length); } catch (_) { /* ignore */ }
        await yieldToEventLoop();                        // keep the UI responsive between tiles
      }
    } finally {
      if (this.gl === gl && !gl.isContextLost()) {
        HP.destroy();
        for (const t of [E.F, E.U, E.out, ...Object.values(E.aux)]) t?.destroy?.();
        if (appTex) gl.deleteTexture(appTex);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
      }
      this.requestRender();
    }
    return { rgba: out, width: RW, height: RH, origin: [rx, ry], bbox: alphaBBox(out, RW, RH), ms: Math.round(performance.now() - t0),
      passes, ss: plan.ss, tiles: plan.tiles.length };
  }

  _layerPass(T, aux, fp, o) {
    const gl = this.gl;
    T.bind();
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    this._bindAtomTextures();
    gl.colorMask(false, false, false, false);
    o.HP.draw(o.emf ? "all" : "opaque", o.hoArgs);
    if (o.holdO.size) { fp.layer.only = o.holdO; this._drawMeshes(fp, o.emf ? "all" : "opaque", false); }
    gl.colorMask(true, true, true, true);
    if (o.withDraw) { fp.layer.only = o.drawIds; this._drawMeshes(fp, "opaque", false); }
    const surfT = o.withDraw && o.drawT.size > 0;
    if (surfT || o.partial) {
      fp.layer.surfFront = null;
      if (surfT && o.partial) {
        aux.sfront ??= new Target(gl, { color: [], depth: "texture" });
        aux.sfront.resize(T.width, T.height);
        Viewer._blitDepth(gl, T, aux.sfront);
        aux.sfront.bind();
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.colorMask(false, false, false, false);
        this._bindAtomTextures();
        fp.layer.only = o.drawT;
        this._drawMeshes(fp, "transparent", false);
        gl.colorMask(true, true, true, true);
        fp.layer.surfFront = aux.sfront.depthTexture;
      }
      fp.layer.bindPeel = () => {
        if (fp.layer.surfFront) { gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, fp.layer.surfFront); }
        if (o.hfront) { gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, o.hfront); }
      };
      fp.layer.only = o.withDraw ? o.drawT : new Set();
      this._meshesPeel(T, aux, fp, o.partial ? (k) => this._layerPeelExtra(fp, o, k) : null);
      T.bind();
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (o.withDraw) {
      fp.layer.only = o.drawIds;
      this._bindAtomTextures();
      this._drawMeshWires(fp);
    }
    fp.layer.only = o.drawIds;
  }

  _layerPeelExtra(fp, o, k) {
    const gl = this.gl;
    const ap = o.appear;
    const apSetup = (p) => {
      if (!ap) return;
      gl.activeTexture(gl.TEXTURE13);
      gl.bindTexture(gl.TEXTURE_2D, ap.tex);
      gl.uniform1i(p.uniforms.uAppear, 13);
      gl.uniform4f(p.uniforms.uApXf, ap.xf[0], ap.xf[1], ap.xf[2], ap.xf[3]);
    };
    const setup = (p) => {
      gl.uniform1i(p.uniforms.uOpaqueDepth, 6);
      gl.uniform1i(p.uniforms.uPrevDepth, 7);
      gl.uniform1i(p.uniforms.uPeelIndex, k);
      gl.uniform1i(p.uniforms.uHoldFront, 10);
      apSetup(p);
    };
    if (o.HP.has("partial")) o.HP.draw("partial", { ...o.hoArgs, defines: ap ? { PEEL: 1, HOLDOUT_FRONT: 1, APPEAR: 1 } : { PEEL: 1, HOLDOUT_FRONT: 1 }, setup });
    if (o.holdT.size) {
      const keep = fp.layer.only;
      fp.layer.only = o.holdT;
      this._bindAtomTextures();
      this._drawMeshes(fp, "transparent", false, ap ? { PEEL: 1, HOLDOUT_COLOR: 1, HOLDOUT_APPEAR: 1 } : { PEEL: 1, HOLDOUT_COLOR: 1 }, (p) => {
        gl.uniform1i(p.uniforms.uOpaqueDepth, 6);
        gl.uniform1i(p.uniforms.uPrevDepth, 7);
        gl.uniform1i(p.uniforms.uPeelIndex, k);
        apSetup(p);
      });
      fp.layer.only = keep;
    }
  }

  _layerResolve(F, U, ss, fs) {
    const gl = this.gl;
    const p = this.programs.get("layerResolve", POST_VS, fs);
    gl.useProgram(p.program);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, F.textures[0]);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, (U || F).textures[0]);
    gl.uniform1i(p.uniforms.uF, 4);
    gl.uniform1i(p.uniforms.uU, 5);
    gl.uniform1i(p.uniforms.uHasU, U ? 1 : 0);
    gl.uniform1i(p.uniforms.uSS, Math.max(1, Math.round(ss)));
    gl.bindVertexArray(this._emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    this._destroyed = true;
    cancelAnimationFrame(this._raf);
    clearTimeout(this._idleTimer);
    this._ro?.disconnect();
    window.removeEventListener("resize", this._onWinResize);
    this.canvas.removeEventListener("webglcontextlost", this._onLost);
    this.canvas.removeEventListener("webglcontextrestored", this._onRestored);
    for (const off of this._appOffs || []) off?.();
    this.interaction.destroy();
    this.overlay.destroy();
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      for (const m of this.meshes.values()) this._freeMesh(m);
      for (const v of this.vectors.values()) this._freeSimple(v);
      for (const l of this.lines.values()) this._freeSimple(l);
      this.programs?.destroy();
      for (const t of Object.values(this._tex || {})) if (t) gl.deleteTexture(t);
      for (const t of [this._dummyMode, this._white, this._fusedTex]) if (t) gl.deleteTexture(t);
      for (const c of Object.values(this._cellTex || {})) if (c?.tex) gl.deleteTexture(c.tex);
      for (const t of [this._scene, this._pickTarget, ...Object.values(this._aux || {})]) t?.destroy?.();
      for (const b of [this._quadBuf, this._bquadBuf, this._arrowBuf, this._bondEndsBuf, this._bondParamsBuf, this._bondStyleBuf, this._bondColorBuf, this._glassFlagBuf]) if (b) gl.deleteBuffer(b);
      for (const a of [this._atomVao, this._emptyVao, this._bondVao, this._glassBondVao]) if (a) gl.deleteVertexArray(a);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this._tex = {};
    this.gl = null;
  }
}

