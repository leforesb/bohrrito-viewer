export const TEX_WIDTH = 2048;
export const TEX_SHIFT = 11;

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|warp|mesa offscreen/i;

export function detectSoftwareRenderer(s) {
  return SOFTWARE_RE.test(String(s || ""));
}

export function createContext(canvas, attrs = {}) {
  let gl = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: false, antialias: false, depth: true, stencil: false, premultipliedAlpha: true,
      preserveDrawingBuffer: false, powerPreference: "high-performance", desynchronized: false, ...attrs,
    });
  } catch (e) {
    return { gl: null, reason: String(e?.message || e) };
  }
  if (!gl) return { gl: null, reason: "WebGL2 is not available (GPU disabled, blocklisted driver or remote session)" };
  return { gl, caps: probeCaps(gl) };
}

export function probeCaps(gl) {
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
  const colorBufferFloat = !!gl.getExtension("EXT_color_buffer_float");
  const floatBlend = !!gl.getExtension("EXT_float_blend");
  const floatLinear = !!gl.getExtension("OES_texture_float_linear");
  return {
    renderer: String(renderer || ""),
    vendor: String(vendor || ""),
    software: detectSoftwareRenderer(renderer),
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    maxViewport: Array.from(gl.getParameter(gl.MAX_VIEWPORT_DIMS)),
    colorBufferFloat,
    floatBlend,
    floatLinear,
    max3DTexture: gl.getParameter(gl.MAX_3D_TEXTURE_SIZE),
    pointSizeRange: Array.from(gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)),
    maxSamples: gl.getParameter(gl.MAX_SAMPLES),
  };
}

function startCompile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}

function compile(gl, type, src, name, s = startCompile(gl, type, src)) {
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(s);
    const lines = src.split("\n").map((l, i) => `${String(i + 1).padStart(4)}: ${l}`).join("\n");
    gl.deleteShader(s);
    throw new Error(`${name}: ${type === gl.VERTEX_SHADER ? "vertex" : "fragment"} shader failed:\n${log}\n${lines}`);
  }
  return s;
}

export function withDefines(src, defines) {
  const lines = Object.entries(defines).filter(([, v]) => v !== false && v != null)
    .map(([k, v]) => `#define ${k} ${v === true ? 1 : v}`).join("\n");
  const nl = src.indexOf("\n");
  return src.slice(0, nl + 1) + lines + "\n" + src.slice(nl + 1);
}

export function programKey(name, defines = {}) {
  return name + "|" + JSON.stringify(defines);
}

export class ProgramCache {
  constructor(gl) {
    this.gl = gl;
    this.map = new Map();
    this.pending = new Map(); // key → {prog, v, f, vs, fs}: compiling in the background (prewarm, start)
    this.prewarm = false;
    this.parallel = null;
    try { this.parallel = gl?.getExtension?.("KHR_parallel_shader_compile") || null; } catch (_) { /* optional */ }
  }

  _begin(vs, fs, defines) {
    const gl = this.gl;
    const vsrc = withDefines(vs, defines), fsrc = withDefines(fs, defines);
    const sv = startCompile(gl, gl.VERTEX_SHADER, vsrc), sf = startCompile(gl, gl.FRAGMENT_SHADER, fsrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, sv);
    gl.attachShader(prog, sf);
    gl.linkProgram(prog);
    return { prog, v: sv, f: sf, vs: vsrc, fs: fsrc };
  }

  start(name, vs, fs, defines = {}) {
    const key = programKey(name, defines);
    if (!this.map.has(key) && !this.pending.has(key)) this.pending.set(key, this._begin(vs, fs, defines));
    return key;
  }

  isReady(key) {
    if (this.map.has(key)) return true;
    const started = this.pending.get(key), ext = this.parallel, gl = this.gl;
    if (!started || !ext || gl.isContextLost?.()) return null;
    const done = gl.getProgramParameter(started.prog, ext.COMPLETION_STATUS_KHR ?? 0x91B1);
    return typeof done === "boolean" ? done : null;
  }

  flush() {
    try { this.gl.flush(); } catch (_) { /* lost context */ }
  }

  get(name, vs, fs, defines = {}) {
    const key = programKey(name, defines);
    let p = this.map.get(key);
    if (p) return p;
    const gl = this.gl;
    let started = this.pending.get(key);
    if (!started) {
      if (this.prewarm) {
        this.start(name, vs, fs, defines);
        return null;
      }
      started = this._begin(vs, fs, defines);
    }
    this.pending.delete(key);
    const prog = started.prog;
    let v, f;
    try {
      v = compile(gl, gl.VERTEX_SHADER, started.vs, name, started.v);
      f = compile(gl, gl.FRAGMENT_SHADER, started.fs, name, started.f);
    } catch (e) {
      gl.deleteProgram(prog);
      if (v) gl.deleteShader(v);
      throw e;
    }
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`${name}: link failed: ${gl.getProgramInfoLog(prog)}`);
    }
    const uniforms = {};
    const nu = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(prog, i);
      const nm = info.name.replace(/\[0\]$/, "");
      uniforms[nm] = gl.getUniformLocation(prog, info.name);
    }
    p = { program: prog, uniforms, name };
    this.map.set(key, p);
    return p;
  }

  destroy() {
    for (const p of this.map.values()) this.gl.deleteProgram(p.program);
    for (const p of this.pending.values()) {
      this.gl.deleteProgram(p.prog);
      this.gl.deleteShader(p.v);
      this.gl.deleteShader(p.f);
    }
    this.map.clear();
    this.pending.clear();
  }
}

export function createTexture(gl, { internalFormat, format, type, width, height, data = null, filter = null, wrap = null }) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, Math.max(1, width), Math.max(1, height));
  const f = filter ?? gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ?? gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ?? gl.CLAMP_TO_EDGE);
  if (data) {
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, type, data);
  }
  t._w = width; t._h = height; t._if = internalFormat;
  return t;
}

export function updateTexture(gl, tex, { format, type, width, height, data, y0 = 0 }) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, width, height, format, type, data);
}

export function createBuffer(gl, data, usage = null, target = null) {
  const b = gl.createBuffer();
  const tg = target ?? gl.ARRAY_BUFFER;
  gl.bindBuffer(tg, b);
  gl.bufferData(tg, data, usage ?? gl.STATIC_DRAW);
  return b;
}

export class Target {
  constructor(gl, { color = [], depth = "texture" } = {}) {
    this.gl = gl;
    this.colorSpecs = color;
    this.depthSpec = depth;
    this.fb = gl.createFramebuffer();
    this.textures = [];
    this.depthTexture = null;
    this.depthRb = null;
    this.width = 0;
    this.height = 0;
  }

  resize(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (w === this.width && h === this.height) return false;
    const gl = this.gl;
    this._release();
    this.width = w; this.height = h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    const bufs = [];
    this.colorSpecs.forEach((c, i) => {
      const t = createTexture(gl, { internalFormat: c.internalFormat, format: c.format, type: c.type, width: w, height: h, filter: c.filter ?? gl.NEAREST });
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      this.textures.push(t);
      bufs.push(gl.COLOR_ATTACHMENT0 + i);
    });
    if (this.depthSpec === "texture") {
      this.depthTexture = createTexture(gl, { internalFormat: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, width: w, height: h });
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTexture, 0);
    } else if (this.depthSpec === "renderbuffer") {
      this.depthRb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depthRb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depthRb);
    } else {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    }
    if (bufs.length) gl.drawBuffers(bufs);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (st !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`framebuffer incomplete: 0x${st.toString(16)}`);
    return true;
  }

  attachDepth(tex) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  bind() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.viewport(0, 0, this.width, this.height);
  }

  _release() {
    const gl = this.gl;
    for (const t of this.textures) gl.deleteTexture(t);
    this.textures = [];
    if (this.depthTexture) gl.deleteTexture(this.depthTexture);
    if (this.depthRb) gl.deleteRenderbuffer(this.depthRb);
    this.depthTexture = null;
    this.depthRb = null;
  }

  destroy() {
    this._release();
    this.gl.deleteFramebuffer(this.fb);
  }
}
