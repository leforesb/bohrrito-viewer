import { eventShortcut } from "../core/app.js";
import { currentName, FORMER_MOUSE_MAPS } from "../core/legacy_names.js";

export const MOUSE_MAPS = {
  classic(button, m) {
    if (button === 2) {
      if (m.ctrl && m.shift) return "zoom";
      if (m.alt) return "roll";
      if (m.ctrl || m.shift) return "pan";
      return "rotate";
    }
    if (button === 1) return m.shift ? "zoom" : "pan";
    if (button === 0) {
      if (m.alt) return "roll";
      if (m.ctrl && m.shift) return "zoom";
      if (m.shift) return "pan";
      return "rotate";
    }
    return null;
  },
  standard(button, m) {
    if (button === 0) {
      if (m.alt) return "roll";
      if (m.ctrl && m.shift) return "zoom";
      if (m.shift) return "pan";
      return "rotate";
    }
    if (button === 2) return m.shift ? "zoom" : "pan";
    if (button === 1) return "zoom";
    return null;
  },
};

const mods = (e) => ({ shift: !!e.shiftKey, ctrl: !!(e.ctrlKey || e.metaKey), alt: !!e.altKey, meta: !!e.metaKey });

export class Interaction {
  constructor(viewer, canvas) {
    this.viewer = viewer;
    this.canvas = canvas;
    this.mode = "view";
    this.mouseMap = "classic";
    this.rotateSpeed = 0.01;
    this.zoomSpeed = 1;
    this.wheelSensitivity = 1;
    this.panSpeed = 1; // drag translate multiplier (Preferences > Interface)
    this.touchpad = false; // touchpad mode: two-finger scroll pans, pinch (ctrl+wheel) zooms
    this.keyStep = 5;
    this.fineStep = 1;
    this.panStep = 20;
    this.inertia = false;
    this.enabled = true;
    this.dragThreshold = 4;
    this._handlers = [];
    this._g = null;            // current gesture
    this._touches = new Map(); // pointerId -> {x, y}
    this._pinch = null;
    this._lastClick = null;
    this._hoverPending = null;
    this._velocity = null;
    this._listeners = [];
    this._attach();
  }

  setMode(name) {
    const prev = this.mode;
    this.mode = String(name || "view");
    if (prev !== this.mode) this.viewer._emit("interaction-mode", { mode: this.mode, previous: prev });
  }

  onPointer(handler, { priority = 0 } = {}) {
    const h = { handler, priority };
    this._handlers.push(h);
    this._handlers.sort((a, b) => b.priority - a.priority);
    return () => { this._handlers = this._handlers.filter((x) => x !== h); };
  }

  setMouseMap(map) { this.mouseMap = currentName(FORMER_MOUSE_MAPS, map); }

  _setGesture(name) {
    const ds = this.canvas?.dataset;
    if (!ds) return;
    if (name) ds.gesture = name;
    else delete ds.gesture;
  }

  gestureFor(button, m) { return this._gestureFor(button, m); }

  _gestureFor(button, m) {
    const f = typeof this.mouseMap === "function" ? this.mouseMap : MOUSE_MAPS[this.mouseMap] || MOUSE_MAPS.classic;
    return f(button, m);
  }

  _pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  _event(type, e, extra = {}) {
    const [x, y] = e && "clientX" in e ? this._pos(e) : [extra.x ?? 0, extra.y ?? 0];
    let consumed = false, picked;
    const ev = {
      type, x, y, button: e?.button ?? -1, buttons: e?.buttons ?? 0, ...(e ? mods(e) : {}),
      mode: this.mode, pointerType: e?.pointerType ?? "mouse", original: e, viewer: this.viewer,
      startX: this._g?.x0 ?? x, startY: this._g?.y0 ?? y, dx: 0, dy: 0,
      pick: () => (picked === undefined ? (picked = this.viewer.pick(x, y)) : picked),
      consume: () => { consumed = true; },
      get consumed() { return consumed; },
      ...extra,
    };
    return ev;
  }

  _dispatch(ev, only = null) {
    const list = only ? [only] : this._handlers;
    for (const h of list) {
      let r = false;
      try { r = h.handler(ev); } catch (err) { console.error("interaction handler failed", err); }
      if (r === true || ev.consumed) return h;
    }
    return null;
  }

  _on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._listeners.push([target, type, fn, opts]);
  }

  _attach() {
    const c = this.canvas;
    if (!c.hasAttribute("tabindex")) c.tabIndex = 0;
    c.style.touchAction = "none";
    c.style.outline = "none";
    this._on(c, "pointerdown", (e) => this._down(e));
    this._on(c, "pointermove", (e) => this._move(e));
    this._on(c, "pointerup", (e) => this._up(e));
    this._on(c, "pointercancel", (e) => this._cancel(e));
    this._on(c, "lostpointercapture", (e) => this._lostCapture(e));
    this._on(c, "pointerleave", (e) => { if (!this._g) this._dispatch(this._event("leave", e)); });
    this._on(c, "wheel", (e) => this._wheel(e), { passive: false });
    this._on(c, "contextmenu", (e) => {
      e.preventDefault();
      this._dispatch(this._event("contextmenu", e));
    });
    this._on(c, "keydown", (e) => this._key(e));
    this._on(c, "dblclick", (e) => e.preventDefault());
  }

  destroy() {
    this._setGesture(null);
    for (const [t, type, fn, opts] of this._listeners) t.removeEventListener(type, fn, opts);
    this._listeners = [];
    this._handlers = [];
  }

  _down(e) {
    if (!this.enabled) return;
    try { this.canvas.focus({ preventScroll: true }); } catch (_) { /* old engines */ }
    this._velocity = null;
    this.viewer._stopInertia?.();
    if (e.pointerType === "touch") {
      this._touches.set(e.pointerId, this._pos(e));
      if (this._touches.size === 2) {
        const g = this._g;
        this._g = null;
        this._setGesture(null);
        if (g?.owner) this._dispatch(this._event("up", e, { cancelled: true, startX: g.x0, startY: g.y0 }), g.owner);
        this._startPinch();
        return;
      }
    }
    if (this._g) return; // one gesture at a time
    const [x, y] = this._pos(e);
    this._g = { id: e.pointerId, button: e.button, x0: x, y0: y, x, y, t0: performance.now(), dragging: false, owner: null, gesture: null, mods: mods(e) };
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events */ }
    const ev = this._event("down", e);
    this._g.owner = this._dispatch(ev);
  }

  _move(e) {
    if (!this.enabled) return;
    if (e.pointerType === "touch" && this._touches.has(e.pointerId)) {
      this._touches.set(e.pointerId, this._pos(e));
      if (this._pinch) { this._updatePinch(); return; }
    }
    const g = this._g;
    if (!g || g.id !== e.pointerId) {
      if (!g && e.buttons === 0) this._hover(e);
      return;
    }
    const [x, y] = this._pos(e);
    const dx = x - g.x, dy = y - g.y;
    g.x = x; g.y = y;
    if (!g.dragging) {
      if (Math.hypot(x - g.x0, y - g.y0) < this.dragThreshold) return;
      g.dragging = true;
      if (!g.owner) {
        g.owner = this._dispatch(this._event("drag-start", e, { dx: x - g.x0, dy: y - g.y0, button: g.button }));
        if (!g.owner) { g.gesture = this._gestureFor(g.button, mods(e)); this._setGesture(g.gesture); }
      } else {
        this._dispatch(this._event("drag-start", e, { dx: x - g.x0, dy: y - g.y0, button: g.button }), g.owner);
      }
    }
    if (g.owner) {
      this._dispatch(this._event("drag", e, { dx, dy, button: g.button }), g.owner);
      return;
    }
    this._applyGesture(g.gesture, dx, dy, x, y);
  }

  _applyGesture(gesture, dx, dy, x, y) {
    const v = this.viewer, cam = v.camera;
    if (!gesture) return;
    v._markMoving();
    if (gesture === "rotate") {
      cam.rotateScreen(dx, dy, this.rotateSpeed);
      this._velocity = { dx, dy, t: performance.now() };
    } else if (gesture === "pan") {
      cam.panBy(dx * this.panSpeed, dy * this.panSpeed);
    } else if (gesture === "zoom") {
      cam.zoom(Math.exp(dy * 0.005 * this.zoomSpeed));
    } else if (gesture === "roll") {
      const cx = cam.width / 2, cy = cam.height / 2;
      const a0 = Math.atan2(y - dy - cy, x - dx - cx), a1 = Math.atan2(y - cy, x - cx);
      let d = a1 - a0;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      cam.roll((-d * 180) / Math.PI); // screen y is down: clockwise on screen = negative roll
    }
  }

  _up(e) {
    if (e.pointerType === "touch") {
      this._touches.delete(e.pointerId);
      if (this._pinch) {
        if (this._touches.size < 2) this._pinch = null;
        return;
      }
    }
    const g = this._g;
    if (!g || g.id !== e.pointerId) return;
    this._g = null;
    this._setGesture(null);
    try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (g.owner) this._dispatch(this._event("up", e, { startX: g.x0, startY: g.y0 }), g.owner);
    if (!g.dragging) {
      const t = performance.now();
      const ts = Number(e?.timeStamp);
      const now = Number.isFinite(ts) && ts > 0 && ts <= t && t - ts < 2000 ? ts : t;
      const ev = this._event("click", e, { startX: g.x0, startY: g.y0 });
      if (g.owner) this._dispatch(ev, g.owner);
      else this._dispatch(ev);
      const lc = this._lastClick;
      if (lc && lc.button === e.button && now - lc.t < 400 && Math.hypot(lc.x - ev.x, lc.y - ev.y) < 5) {
        const dbl = this._event("dblclick", e);
        if (g.owner) this._dispatch(dbl, g.owner);
        else this._dispatch(dbl);
        this._lastClick = null;
      } else {
        this._lastClick = { t: now, x: ev.x, y: ev.y, button: e.button };
      }
    } else if (!g.owner && g.gesture === "rotate" && this.inertia && this._velocity) {
      const age = performance.now() - this._velocity.t;
      if (age < 60 && Math.hypot(this._velocity.dx, this._velocity.dy) > 1) {
        this.viewer._startInertia?.(this._velocity.dx, this._velocity.dy, this.rotateSpeed);
      }
    }
    this.viewer._markMoving(); // final quality frame follows after the idle delay
  }

  _cancel(e) {
    this._touches.delete(e.pointerId);
    if (this._touches.size < 2) this._pinch = null;
    if (this._g && this._g.id === e.pointerId) {
      if (this._g.owner) this._dispatch(this._event("up", e, { cancelled: true }), this._g.owner);
      this._g = null;
      this._setGesture(null);
    }
  }

  _lostCapture(e) {
    const g = this._g;
    if (!g || g.id !== e.pointerId) return;
    if (e.pointerType === "touch") {
      this._touches.delete(e.pointerId);
      if (this._touches.size < 2) this._pinch = null;
    }
    if (g.owner) this._dispatch(this._event("up", e, { cancelled: true }), g.owner);
    this._g = null;
    this._setGesture(null);
  }

  _hover(e) {
    if (!this._handlers.length) return;
    this._hoverPending = e;
    if (this._hoverRaf) return;
    this._hoverRaf = requestAnimationFrame(() => {
      this._hoverRaf = 0;
      const ev = this._hoverPending;
      this._hoverPending = null;
      if (ev) this._dispatch(this._event("hover", ev));
    });
  }

  _startPinch() {
    const [a, b] = [...this._touches.values()];
    this._pinch = { a: a.slice(), b: b.slice() };
  }

  _updatePinch() {
    const p = this._pinch;
    const [a, b] = [...this._touches.values()];
    if (!a || !b) return;
    const cam = this.viewer.camera;
    this.viewer._markMoving();
    const d0 = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const m0 = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2], m1 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    cam.batch(() => {
      if (d0 > 1 && d1 > 1) cam.zoom(d0 / d1, m1[0], m1[1]);
      cam.panBy(m1[0] - m0[0], m1[1] - m0[1]);
      const ang0 = Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]), ang1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
      let da = ang1 - ang0;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      cam.roll((-da * 180) / Math.PI);
    });
    this._pinch = { a: a.slice(), b: b.slice() };
  }

  _wheel(e) {
    if (!this.enabled) return;
    e.preventDefault(); // also stops WebView2 page zoom on Ctrl+wheel
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const dy = e.deltaY * unit;
    const ev = this._event("wheel", e, { deltaY: dy, deltaX: e.deltaX * unit });
    if (this._dispatch(ev)) return;
    const cam = this.viewer.camera;
    this.viewer._markMoving();
    const m = mods(e);
    if (this.touchpad && !m.alt && !m.shift) {
      if (m.ctrl) { // pinch gesture arrives as ctrl+wheel
        const [x, y] = this._pos(e);
        cam.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, dy * 0.01 * this.wheelSensitivity))), x, y);
      } else cam.panBy(-e.deltaX * unit * this.panSpeed, -dy * this.panSpeed);
      return;
    }
    if (m.ctrl) {
      cam.roll(Math.sign(dy) * Math.min(Math.abs(dy) / 100, 3) * 5);
    } else if (m.alt) {
      if (cam.isPerspective) cam.setFov(cam.fov * Math.exp(dy * 0.001));
    } else {
      const k = (m.shift ? 0.25 : 1) * 0.0015 * this.wheelSensitivity;
      const [x, y] = this._pos(e);
      cam.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, dy * k))), x, y);
    }
  }

  _key(e) {
    if (!this.enabled) return;
    const ev = this._event("key", null, { key: e.key, code: e.code, ...mods(e), original: e });
    if (this._dispatch(ev)) { e.preventDefault(); return; }
    const app = this.viewer.app;
    const sc = eventShortcut(e);
    if (sc && app?.commands?.forShortcut?.(sc)) return; // the application keymap wins
    if (this.handleViewKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  handleViewKey(e) {
    const cam = this.viewer.camera;
    const m = mods(e);
    const step = m.shift ? this.fineStep : this.keyStep;
    const pan = m.shift ? this.panStep / 5 : this.panStep;
    const code = e.code || "";
    let done = true;
    if (m.ctrl && (code === "NumpadAdd" || code === "NumpadSubtract")) return false;
    switch (code || e.key) {
      case "ArrowLeft": m.ctrl ? cam.panBy(-pan, 0) : cam.rotateBy("y", -step); break;
      case "ArrowRight": m.ctrl ? cam.panBy(pan, 0) : cam.rotateBy("y", step); break;
      case "ArrowUp": m.ctrl ? cam.panBy(0, -pan) : cam.rotateBy("x", -step); break;
      case "ArrowDown": m.ctrl ? cam.panBy(0, pan) : cam.rotateBy("x", step); break;
      case "Numpad4": cam.rotateBy("y", -step); break;
      case "Numpad6": cam.rotateBy("y", step); break;
      case "Numpad8": cam.rotateBy("x", -step); break;
      case "Numpad2": cam.rotateBy("x", step); break;
      case "Numpad7": cam.roll(step); break;
      case "Numpad9": cam.roll(-step); break;
      case "NumpadAdd": case "PageUp": cam.zoom(m.shift ? 0.97 : 0.85); break;
      case "NumpadSubtract": case "PageDown": cam.zoom(m.shift ? 1.03 : 1 / 0.85); break;
      default: done = false;
    }
    if (done) this.viewer._markMoving();
    return done;
  }
}
