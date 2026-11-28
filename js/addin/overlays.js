const FALLBACK_FONT = "Segoe UI, Arial, sans-serif";
export const MEASURE_SCALE = Object.freeze({ s: 1.2, m: 1.8, l: 2.6 });

export function fontOf(labels, k = 1) {
  const L = labels || {};
  let px = Number.isFinite(+L.size) && +L.size > 0 ? +L.size : 12;
  if (L.unit === "pt") px = (px * 96) / 72;
  px = Math.max(4, px * (k > 0 ? k : 1));
  const family = typeof L.font === "string" && L.font && !/[;{}<>]/.test(L.font) ? L.font : FALLBACK_FONT;
  return { css: `${L.bold ? "bold " : ""}${+px.toFixed(2)}px ${family}`, px };
}

export function toneOf(background) {
  const m = /^#?([0-9a-f]{6})/i.exec(String(background ?? ""));
  const s = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(String(background ?? ""));
  let rgb = null;
  if (m) { const v = parseInt(m[1], 16); rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  else if (s) rgb = [1, 2, 3].map((i) => parseInt(s[i] + s[i], 16));
  if (!rgb) return "light";
  const lin = rgb.map((c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2] < 0.18 ? "dark" : "light";
}

export function cpLabelText(label, mode) {
  const text = String(label ?? "");
  if (mode !== "numbers") return text;
  const m = /(\d+)\s*$/.exec(text);
  return m ? m[1] : text;
}

export function formatBarValue(v) {
  if (!Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const a = Math.abs(v);
  let s = a >= 1000 || a < 0.001 ? v.toExponential(1) : a >= 100 ? v.toFixed(0) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
  if (!s.includes("e")) s = s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return s.replace("-", "−");
}

export function barTicks(range) {
  const lo = +range?.[0], hi = +range?.[1];
  if (!(Number.isFinite(lo) && Number.isFinite(hi)) || hi === lo) return [];
  const out = [{ t: 0, text: formatBarValue(lo) }];
  if (lo < 0 && hi > 0) {
    const t = -lo / (hi - lo);
    if (t > 0.12 && t < 0.88) out.push({ t, text: "0" });
  }
  out.push({ t: 1, text: formatBarValue(hi) });
  return out;
}

const css255 = (c) => `rgb(${Math.round(255 * c[0])}, ${Math.round(255 * c[1])}, ${Math.round(255 * c[2])})`;

function inks(style) {
  const dark = toneOf(style?.background) === "dark";
  return {
    dark,
    ink: dark ? "#eef1f5" : style?.labels?.color || "#1a2230",
    halo: dark ? "rgba(0, 0, 0, 0.72)" : "rgba(255, 255, 255, 0.94)",
  };
}

function haloText(ctx, text, x, y, k, ink, halo, withHalo = true) {
  ctx.lineJoin = "round";
  if (withHalo) { ctx.strokeStyle = halo; ctx.lineWidth = 3 * k; ctx.strokeText(text, x, y); }
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

export function installOverlays(viewer, getState, G) {
  const ov = viewer?.overlay;
  if (!ov?.add) return () => {};
  const state = () => { try { return getState() || {}; } catch (_) { return {}; } };

  function drawBar(ctx, frame) {
    const bar = state().handle?.colorbar;
    if (!bar || !Array.isArray(bar.ramp) || bar.ramp.length < 2) return;
    const k = frame.pixelScale || 1;
    const st = frame.style || {};
    const { ink, halo } = inks(st);
    const w = 220 * k, h = 12 * k, x0 = 16 * k, y0 = frame.height - 38 * k;
    const pos = Array.isArray(bar.rampPos) && bar.rampPos.length === bar.ramp.length ? bar.rampPos : bar.ramp.map((_, i) => i / (bar.ramp.length - 1));
    const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
    bar.ramp.forEach((c, i) => { try { g.addColorStop(Math.min(1, Math.max(0, +pos[i])), css255(c)); } catch (_) { /* a bad stop */ } });
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(0.5, 0.75 * k);
    ctx.strokeRect(x0, y0, w, h);
    const f = fontOf({ ...(st.labels || {}), bold: false, size: 12, unit: "px" }, k);
    ctx.font = f.css;
    ctx.textBaseline = "top";
    const ticks = barTicks(bar.range);
    ctx.beginPath();
    for (const t of ticks) { if (t.t > 0 && t.t < 1) { ctx.moveTo(x0 + t.t * w, y0); ctx.lineTo(x0 + t.t * w, y0 + h); } }
    ctx.stroke();
    ticks.forEach((t, i) => {
      ctx.textAlign = i === 0 ? "left" : i === ticks.length - 1 ? "right" : "center";
      haloText(ctx, t.text + (i === ticks.length - 1 && bar.unit ? ` ${bar.unit}` : ""), x0 + t.t * w, y0 + h + 3 * k, k, ink, halo);
    });
  }

  function drawCps(ctx, frame) {
    const s = state();
    const plan = s.handle?.plan, look = s.handle?.look;
    if (!plan || !look || !plan.cps.length) return;
    const sel = !frame.export && s.cp != null ? s.cp : null;
    const want = look.labels === "numbers" || look.labels === "kind";
    if (!want && sel == null) return;
    const k = frame.pixelScale || 1;
    const list = plan.cps;
    const C = new Float32Array(3 * list.length);
    list.forEach((c, i) => { C[3 * i] = c.pos[0]; C[3 * i + 1] = c.pos[1]; C[3 * i + 2] = c.pos[2]; });
    const p = frame.project(C);
    let rad = null;
    try { rad = G?.screenRadii ? G.screenRadii(frame.project, C, list.map((c) => c.r)) : null; } catch (_) { rad = null; }
    const st = frame.style || {};
    if (want) {
      const L = st.labels || {};
      const dark = toneOf(st.background) === "dark";
      const f = fontOf({ ...L, size: Math.max(8, (L.unit === "pt" ? ((+L.size || 9) * 96) / 72 : +L.size || 12)) * 0.9, unit: "px" }, k);
      ctx.font = f.css;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const ink = dark ? "#eef1f5" : L.color || "#1a2230";
      const halo = dark ? "rgba(0, 0, 0, 0.72)" : "rgba(255, 255, 255, 0.94)";
      for (let i = 0; i < list.length; i++) {
        if (!(p[3 * i + 2] >= 0)) continue;
        const r = rad ? rad[i] : 4 * k;
        haloText(ctx, cpLabelText(list[i].label, look.labels), p[3 * i] + r + 2 * k, p[3 * i + 1] - r * 0.6, k, ink, halo, L.halo !== false);
      }
    }
    if (sel != null) {
      const i = list.findIndex((c) => c.index === sel);
      if (i >= 0 && p[3 * i + 2] >= 0) {
        const R = (rad ? rad[i] : 6 * k) + 4 * k;
        ctx.beginPath();
        ctx.arc(p[3 * i], p[3 * i + 1], R, 0, 2 * Math.PI);
        ctx.strokeStyle = "#15181b";
        ctx.lineWidth = 4 * k;
        ctx.stroke();
        ctx.strokeStyle = "#d08a00";
        ctx.lineWidth = 2 * k;
        ctx.stroke();
      }
    }
  }

  function drawAtoms(ctx, frame) {
    const s = state();
    const h = s.handle;
    if (!h || (s.labels !== "heavy" && s.labels !== "all")) return;
    const names = h.names, Z = h.scene?.structure?.Z;
    const n = names.length;
    if (!n) return;
    const k = frame.pixelScale || 1;
    const st = frame.style || {};
    const L = st.labels || {};
    const { ink, halo } = inks(st);
    ctx.font = fontOf(L, k).css;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (let i = 0; i < n; i++) {
      if (s.labels === "heavy" && Z && Z[i] === 1) continue;
      let o = null;
      try { o = frame.viewer.atomOutline(i, frame.camera); } catch (_) { o = null; }
      if (!o || !(o.depth >= 0)) continue;
      const r = Math.max(o.a || 0, 1.5 * k);
      haloText(ctx, names[i], o.cx + 0.72 * r + 2 * k, o.cy - 0.72 * r - 1 * k, k, ink, halo, L.halo !== false);
    }
  }

  function drawMeasure(ctx, frame) {
    const s = state();
    const m = s.measure;
    if (!m || !s.handle) return;
    const k = frame.pixelScale || 1;
    const st = frame.style || {};
    const { ink, halo, dark } = inks(st);
    const color = st.measure?.color || (dark ? "#eef1f5" : "#1a2230");
    const pts = [];
    for (const [a, b] of m.segments) {
      const pa = frame.atomScreen(a), pb = frame.atomScreen(b);
      if (!pa || !pb || !(pa[2] >= 0) || !(pb[2] >= 0)) continue;
      pts.push([pa, pb]);
    }
    ctx.lineCap = "round";
    for (const pass of [0, 1]) {
      ctx.setLineDash([5 * k, 4 * k]);
      ctx.strokeStyle = pass === 0 ? halo : color;
      ctx.lineWidth = (pass === 0 ? 3.5 : 1.5) * k;
      ctx.beginPath();
      for (const [pa, pb] of pts) { ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const sz = MEASURE_SCALE[s.measureSize] || MEASURE_SCALE.m;
    const L = st.labels || {};
    const fAtoms = fontOf({ ...L, bold: false, size: 12 * sz, unit: "px" }, k);
    const fValue = fontOf({ ...L, bold: true, size: 20 * sz, unit: "px" }, k);
    const pad = 7 * sz * k, gap = 2 * sz * k;
    ctx.font = fAtoms.css;
    const wAtoms = ctx.measureText(m.atoms || "").width;
    ctx.font = fValue.css;
    const wValue = ctx.measureText(m.valueText || "").width;
    const w = Math.max(wAtoms, wValue) + 2 * pad;
    const h = fAtoms.px * 1.2 + gap + fValue.px * 1.15 + 2 * pad;
    const bar = state().handle?.colorbar;
    const hasBar = !!bar && Array.isArray(bar.ramp) && bar.ramp.length >= 2;
    const x0 = 16 * k;
    const bottom = hasBar ? frame.height - 38 * k - 10 * k : frame.height - 16 * k;
    const y0 = bottom - h;
    const r = 6 * sz * k;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x0, y0, w, h, r);
    else ctx.rect(x0, y0, w, h);
    ctx.fillStyle = dark ? "rgba(24, 28, 36, 0.88)" : "rgba(255, 255, 255, 0.92)";
    ctx.fill();
    ctx.strokeStyle = dark ? "rgba(238, 241, 245, 0.35)" : "rgba(26, 34, 48, 0.25)";
    ctx.lineWidth = Math.max(0.5, 0.75 * k);
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = fAtoms.css;
    ctx.fillStyle = dark ? "rgba(238, 241, 245, 0.8)" : "#4a5565";
    ctx.fillText(m.atoms || "", x0 + pad, y0 + pad);
    ctx.font = fValue.css;
    ctx.fillStyle = ink;
    ctx.fillText(m.valueText || "", x0 + pad, y0 + pad + fAtoms.px * 1.2 + gap);
  }

  const offs = [
    ov.add(drawBar, { order: 10, id: "bv-bar" }),
    ov.add(drawCps, { order: 30, id: "bv-cps" }),
    ov.add(drawAtoms, { order: 40, id: "bv-atoms" }),
    ov.add(drawMeasure, { order: 50, id: "bv-measure" }),
  ];
  return () => { for (const off of offs.splice(0)) { try { off(); } catch (_) { /* gone */ } } };
}
