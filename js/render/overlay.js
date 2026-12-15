export function drawAxes(ctx, m, { x, y, size = 64, colors = ["#d62728", "#2ca02c", "#1f5fd6"], labels = ["X", "Y", "Z"], font = "bold 11px Segoe UI, Arial, sans-serif", lineWidth = 2 } = {}) {
  const L = size * 0.33; // arrow length; the labels sit 8 px further and stay inside the size × size square
  const axes = [0, 1, 2].map((k) => ({ k, vx: m[3 * k], vy: m[3 * k + 1], vz: m[3 * k + 2] }));
  axes.sort((a, b) => a.vz - b.vz); // back to front
  ctx.save();
  ctx.lineCap = "round";
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const a of axes) {
    const ex = x + a.vx * L, ey = y - a.vy * L;
    const col = colors[a.k];
    ctx.globalAlpha = 0.55 + 0.45 * (a.vz * 0.5 + 0.5);
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    const len = Math.hypot(ex - x, ey - y);
    if (len > 4) {
      const ux = (ex - x) / len, uy = (ey - y) / len, h = Math.min(7, len * 0.45);
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * h - uy * h * 0.45, ey - uy * h + ux * h * 0.45);
      ctx.lineTo(ex - ux * h + uy * h * 0.45, ey - uy * h - ux * h * 0.45);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
      ctx.fill();
    }
    const lx = x + a.vx * (L + 8), ly = y - a.vy * (L + 8);
    ctx.globalAlpha = 1;
    ctx.fillText(labels[a.k], lx, ly);
  }
  ctx.restore();
}

export function textReporter(ctx, base, report) {
  if (typeof report !== "function" || !ctx) return null;
  let inv = null;
  try { inv = base && typeof base.inverse === "function" ? base.inverse() : null; } catch (_) { inv = null; }
  const own = { fillText: Object.prototype.hasOwnProperty.call(ctx, "fillText"), strokeText: Object.prototype.hasOwnProperty.call(ctx, "strokeText") };
  const fill = ctx.fillText, stroke = ctx.strokeText;
  const box = (text, x, y) => {
    try {
      const t = String(text ?? "");
      if (!t || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const m = ctx.measureText ? ctx.measureText(t) : null;
      const px = Number.parseFloat(/(\d+(?:\.\d+)?)px/.exec(String(ctx.font || ""))?.[1]) || 12;
      const w = Number.isFinite(m?.width) ? m.width : t.length * px * 0.6;
      let l = m?.actualBoundingBoxLeft, r = m?.actualBoundingBoxRight, a = m?.actualBoundingBoxAscent, d = m?.actualBoundingBoxDescent;
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        const al = ctx.textAlign;
        l = al === "center" ? w / 2 : al === "right" || al === "end" ? w : 0;
        r = w - l;
      }
      if (!Number.isFinite(a) || !Number.isFinite(d)) {
        const bl = ctx.textBaseline;
        a = bl === "top" || bl === "hanging" ? 0 : bl === "middle" ? px * 0.6 : bl === "bottom" || bl === "ideographic" ? px : px * 0.8;
        d = px - a;
      }
      const pad = 2;
      const xs = [x - l - pad, x + r + pad], ys = [y - a - pad, y + d + pad];
      const T = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
      const M = T && inv ? inv.multiply(T) : null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const X of xs) for (const Y of ys) {
        const u = M ? M.a * X + M.c * Y + M.e : X, v = M ? M.b * X + M.d * Y + M.f : Y;
        if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v;
      }
      report({ x0, y0, x1, y1 });
    } catch (_) { /* a context without measuring: nothing reported */ }
  };
  ctx.fillText = function (text, x, y, ...rest) { box(text, x, y); return fill.call(this, text, x, y, ...rest); };
  ctx.strokeText = function (text, x, y, ...rest) { box(text, x, y); return stroke.call(this, text, x, y, ...rest); };
  return () => {
    if (own.fillText) ctx.fillText = fill; else delete ctx.fillText;
    if (own.strokeText) ctx.strokeText = stroke; else delete ctx.strokeText;
  };
}

export class Overlay {
  constructor(viewer, glCanvas) {
    this.viewer = viewer;
    this.callbacks = [];
    this.axes = { show: false, size: 64, position: "bottom-left" };
    this.notice = null;
    this.canvas = null;
    this.ctx = null;
    const doc = glCanvas.ownerDocument;
    if (!doc) return;
    const c = doc.createElement("canvas");
    c.className = "qcv-overlay";
    Object.assign(c.style, { position: "absolute", pointerEvents: "none", left: "0px", top: "0px" });
    glCanvas.insertAdjacentElement("afterend", c);
    const parent = glCanvas.parentElement;
    if (parent && doc.defaultView && doc.defaultView.getComputedStyle(parent).position === "static") parent.style.position = "relative";
    this.canvas = c;
    this.ctx = c.getContext("2d");
    this.glCanvas = glCanvas;
  }

  add(fn, { order = 0, id = null, reserve = null, extent = false } = {}) {
    const e = { fn, order, id, reserve, extent: !!extent };
    this.callbacks.push(e);
    this.callbacks.sort((a, b) => a.order - b.order);
    this.requestDraw();
    return () => this.remove(fn);
  }

  reportedExtent() { return this._reported ? { ...this._reported } : null; }

  textIds() { return this.callbacks.filter((e) => e.extent && e.drewText && e.id != null).map((e) => String(e.id)); }

  remove(fnOrId) {
    const n = this.callbacks.length;
    this.callbacks = this.callbacks.filter((e) => e.fn !== fnOrId && (e.id == null || e.id !== fnOrId));
    if (this.callbacks.length !== n) this.requestDraw();
  }

  setAxes(opts = {}) {
    this.axes = { ...this.axes, ...opts };
    this.requestDraw();
  }

  setNotice(text) {
    this.notice = text || null;
    this.requestDraw();
  }

  requestDraw() {
    if (this._raf || !this.canvas) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
  }

  syncSize(cssW, cssH, dpr) {
    if (!this.canvas) return;
    const c = this.canvas, g = this.glCanvas;
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.style.width = cssW + "px";
    c.style.height = cssH + "px";
    c.style.left = g.offsetLeft + "px";
    c.style.top = g.offsetTop + "px";
    this.dpr = dpr;
  }

  drawInto(ctx, frame) {
    let ext = null;
    if (!frame.export) {
      frame.report = (b) => {
        if (!b || !(Number.isFinite(b.x0) && Number.isFinite(b.y0) && Number.isFinite(b.x1) && Number.isFinite(b.y1))) return;
        if (!ext) ext = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
        else { ext.x0 = Math.min(ext.x0, b.x0); ext.y0 = Math.min(ext.y0, b.y0); ext.x1 = Math.max(ext.x1, b.x1); ext.y1 = Math.max(ext.y1, b.y1); }
      };
    } else frame.report ??= () => {};
    const base = !frame.export && typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
    for (const e of this.callbacks) {
      ctx.save();
      let drew = false;
      const undo = e.extent && base ? textReporter(ctx, base, (b) => { drew = true; frame.report(b); }) : null;
      try { e.fn(ctx, frame); } catch (err) { console.error("overlay callback failed", err); }
      if (undo) { undo(); e.drewText = drew; }
      ctx.restore();
    }
    if (!frame.export) {
      const old = this._reported;
      this._reported = ext;
      const moved = !old !== !ext || (ext && ["x0", "y0", "x1", "y1"].some((k) => Math.abs(ext[k] - old[k]) > 0.5));
      if (moved) {
        try { this.viewer?._emit?.("overlay-extent", { extent: ext }); this.viewer?.app?.emit?.("overlay-extent", { extent: ext }); } catch (_) { /* no listeners */ }
      }
    }
    const a = this.axes;
    if (a.show) {
      const s = a.size, pad = 8;
      const x = a.position.endsWith("right") ? frame.width - s / 2 - pad : s / 2 + pad;
      const y = a.position.startsWith("top") ? s / 2 + pad : frame.height - s / 2 - pad;
      drawAxes(ctx, frame.camera.rotationMatrix(), { x, y, size: s });
    }
    if (this.notice && !frame.export) {
      ctx.save();
      ctx.font = "13px Segoe UI, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lines = String(this.notice).split("\n");
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24;
      const h = lines.length * 18 + 14;
      ctx.fillStyle = "rgba(255,255,240,0.92)";
      ctx.strokeStyle = "rgba(160,120,0,0.8)";
      const x0 = frame.width / 2 - w / 2, y0 = 12;
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1);
      ctx.fillStyle = "#3a3000";
      lines.forEach((l, k) => ctx.fillText(l, frame.width / 2, y0 + 16 + k * 18));
      ctx.restore();
    }
  }

  draw() {
    if (!this.ctx) return;
    const ctx = this.ctx, c = this.canvas, dpr = this.dpr || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!this.callbacks.length && !this.axes.show && !this.notice) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawInto(ctx, this.viewer._overlayFrame(false));
  }

  destroy() {
    this.callbacks = [];
    this.canvas?.remove();
  }
}
