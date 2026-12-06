const PROBE = "mmmmmmmmmmlliWQ@#0Ω";

export function canvasMeasure(doc) {
  let ctx = null;
  try { ctx = doc.createElement("canvas").getContext("2d"); } catch (_) { ctx = null; }
  if (!ctx) return null;
  return (font, text) => {
    ctx.font = font;
    const m = ctx.measureText(String(text));
    return { width: m.width, ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent };
  };
}

export function fontCheck(doc) {
  let ctx = null;
  try { ctx = doc.createElement("canvas").getContext("2d"); } catch (_) { ctx = null; }
  if (!ctx) return () => null;
  const width = (family) => { ctx.font = `72px ${family}`; return ctx.measureText(PROBE).width; };
  const base = ["monospace", "serif", "sans-serif"].map((g) => [g, width(g)]);
  const known = new Map();
  return (name) => {
    if (typeof name !== "string" || !name || /["\\;]/.test(name)) return false;
    if (known.has(name)) return known.get(name);
    const ok = base.some(([g, w]) => Math.abs(width(`"${name}", ${g}`) - w) > 0.5);
    known.set(name, ok);
    return ok;
  };
}

export function createLabelEditor(root, { win = null, draw, onApply, onCancel = null } = {}) {
  const doc = root.ownerDocument;
  const W = win || doc.defaultView;
  const D = draw;
  const lim = D.limits || { lines: 8, chars: 500, sizes: [2, 96], lhs: [1, 2], pads: [0, 10] };
  const def = D.defaults || { font: "Segoe UI", size: 12, align: "center", lh: 1.15 };
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const button = (cls, text, title, act) => {
    const b = el("button", cls, text);
    b.type = "button";
    if (title) b.title = title;
    b.addEventListener("click", (e) => { e.stopPropagation(); act(e); });
    return b;
  };
  const row = (label) => { const r = el("div", "bv-menu-row bv-label-row"); if (label) r.append(el("span", null, label)); return r; };
  const number = (min, max, step, label) => {
    const n = el("input", "bv-label-num");
    n.type = "number"; n.min = String(min); n.max = String(max); n.step = String(step);
    n.setAttribute("aria-label", label);
    return n;
  };

  let cur = null;           // {text, font, size, b, i, u, s, align, color, lh, pad, bgc}
  let bg = "dark", title = "", open = false;

  const panel = el("div", "bv-panel bv-label-editor");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Edit label");
  const head = el("div", "bv-panel-head");
  const apply = button("bv-btn bv-primary", "Apply", "Apply to the vignette (Ctrl+Enter)", () => doApply());
  const cancel = button("bv-btn", "Cancel", "Close without a change (Esc)", () => doCancel());
  apply.dataset.act = "label-apply"; cancel.dataset.act = "label-cancel";
  head.append(el("span", "bv-panel-title", "Edit label"), apply, cancel);

  const text = el("textarea", "bv-label-text");
  text.rows = 3;
  text.maxLength = lim.chars;
  text.spellcheck = false;
  text.setAttribute("aria-label", "Label text");
  const hint = el("p", "bv-label-hint", "H_2O  ·  [Cu(NH_3)_4]^2+  ·  ^{13}C  ·  *t*Bu italic  ·  **bold**  ·  \\_ a plain _");
  const note = el("p", "bv-label-note", "");

  const tools = row(null);
  const formula = button("bv-chip", "Formula", "Make the digits of formulas subscripts (and a trailing charge a superscript)", () => {
    text.value = D.formulaMarkup(text.value);
    changed();
  });
  formula.dataset.act = "label-formula";
  tools.append(formula);
  const symbols = (D.symbols || []).map((sym) => {
    const b = button("bv-chip bv-label-sym", sym, `Insert ${sym}`, () => {
      const a = text.selectionStart ?? text.value.length, z = text.selectionEnd ?? a;
      text.setRangeText(sym, a, z, "end");
      changed();
      try { text.focus(); } catch (_) { /* not focusable */ }
    });
    b.dataset.sym = sym;
    tools.append(b);
    return b;
  });

  const fontRow = row("Font");
  const font = el("select", "bv-label-font");
  font.setAttribute("aria-label", "Font");
  const other = el("input", "bv-label-other");
  other.type = "text"; other.maxLength = 64; other.placeholder = "Font name";
  other.setAttribute("aria-label", "Other font");
  fontRow.append(font, other);
  const fillFonts = (chosen) => {
    font.replaceChildren();
    const names = [...new Set([...(D.fonts || []), ...(chosen && !(D.fonts || []).includes(chosen) ? [chosen] : [])])];
    for (const name of names) {
      const ok = D.available ? D.available(name) : null;
      const o = el("option", null, ok === false ? `${name} — not on this PC` : name);
      o.value = name;
      o.dataset.available = ok === null ? "unknown" : String(ok);
      font.append(o);
    }
    const o = el("option", null, "Other…");
    o.value = "";
    font.append(o);
  };

  const sizeRow = row("Size");
  const size = number(lim.sizes[0], lim.sizes[1], 0.5, "Size in points");
  sizeRow.append(size, el("span", null, "pt"));
  const styles = {};
  for (const [k, t, title2] of [["b", "B", "Bold"], ["i", "I", "Italic"], ["u", "U", "Underline"], ["s", "S", "Strikethrough"]]) {
    const b = button(`bv-chip bv-label-style bv-label-${k}`, t, title2, () => { cur[k] = !cur[k]; changed(false); });
    b.dataset.style = k;
    styles[k] = b;
    sizeRow.append(b);
  }

  const alignRow = row("Align");
  const aligns = [["left", "Left"], ["center", "Centre"], ["right", "Right"]].map(([a, t]) => {
    const b = button("bv-chip", t, null, () => { cur.align = a; changed(false); });
    b.dataset.align = a;
    alignRow.append(b);
    return b;
  });
  const lh = number(lim.lhs[0], lim.lhs[1], 0.05, "Line spacing");
  const pad = number(lim.pads[0], lim.pads[1], 0.1, "Margin in points");
  pad.placeholder = "auto";
  alignRow.append(el("span", null, "Spacing"), lh, el("span", null, "Margin"), pad);

  const colorRow = row("Colour");
  const color = el("input", "bv-label-color");
  color.type = "color";
  color.setAttribute("aria-label", "Text colour");
  colorRow.append(color);
  let presets = [];
  const auto = button("bv-chip", "Auto", "The background's own text colour", () => { cur.color = null; changed(false); });
  auto.dataset.preset = "auto";

  const bgRow = row("Background");
  const bgs = [["dark", "Dark"], ["white", "White"]].map(([id, t]) => {
    const b = button("bv-chip", t, null, () => { bg = id; cur.bgc = null; fillPresets(); changed(false); });
    b.dataset.bg = id;
    bgRow.append(b);
    return b;
  });
  const bgColor = el("input", "bv-label-color");
  bgColor.type = "color";
  bgColor.setAttribute("aria-label", "Background colour");
  bgRow.append(bgColor);

  const preview = el("div", "bv-label-preview");
  preview.setAttribute("aria-label", "Preview");
  const box = el("p", "bv-label-box", "");
  panel.append(head, text, hint, note, tools, fontRow, sizeRow, alignRow, colorRow, bgRow, preview, box);
  root.append(panel);

  function fillPresets() {
    for (const b of presets) b.remove();
    auto.remove();
    presets = (D.presets ? D.presets(bg) : []).map(([id, name, hex]) => {
      const b = button("bv-chip bv-label-preset", name, `${name} (${hex})`, () => { cur.color = hex; changed(false); });
      b.dataset.preset = id;
      b.dataset.color = hex;
      colorRow.append(b);
      return b;
    });
    colorRow.append(auto);
  }

  const clamp = (x, [lo, hi]) => Math.max(lo, Math.min(hi, x));
  function readFields() {
    let t = text.value.replace(/\r\n?/g, "\n");
    const lines = t.split("\n");
    note.textContent = "";
    if (lines.length > lim.lines) {
      t = lines.slice(0, lim.lines).join("\n");
      note.textContent = `At most ${lim.lines} lines: the lines after the ${lim.lines}th are left out.`;
    }
    cur.text = t;
    const f = font.value === "" ? other.value.trim() : font.value;
    other.hidden = font.value !== "";
    cur.font = f || def.font;
    const z = parseFloat(size.value);
    if (Number.isFinite(z)) cur.size = Math.round(clamp(z, lim.sizes) * 2) / 2;
    const l = parseFloat(lh.value);
    if (Number.isFinite(l)) cur.lh = Math.round(clamp(l, lim.lhs) * 100) / 100;
    const p = parseFloat(pad.value);
    cur.pad = pad.value.trim() === "" || !Number.isFinite(p) ? null : Math.round(clamp(p, lim.pads) * 10) / 10;
  }
  function value() {
    const L = D.labelOf({ ...cur, box: null });
    const label = { text: L.text ?? "", font: L.font, size: L.size, b: L.b, i: L.i, u: L.u, s: L.s, align: L.align, color: L.color, lh: L.lh, pad: L.pad, bgc: L.bgc };
    const measure = D.measure || undefined;
    return { ...label, box: D.measureLabel(label, measure, { title }) };
  }
  function paint() {
    for (const [k, b] of Object.entries(styles)) b.setAttribute("aria-pressed", String(!!cur[k]));
    for (const b of aligns) b.setAttribute("aria-pressed", String(b.dataset.align === cur.align));
    for (const b of bgs) b.setAttribute("aria-pressed", String(!cur.bgc && b.dataset.bg === bg));
    for (const b of presets) b.setAttribute("aria-pressed", String(cur.color === b.dataset.color));
    auto.setAttribute("aria-pressed", String(!cur.color));
    const v = value();
    if (cur.color) color.value = cur.color;
    bgColor.value = cur.bgc || (bg === "white" ? "#ffffff" : "#0e2840");
    const missing = (D.available ? D.available(cur.font) : null) === false;
    font.title = missing ? "Not on this PC: the label is drawn in another font here" : "";
    preview.innerHTML = D.labelSvg(v, bg, { title });
    preview.style.background = D.background(bg, v);
    box.textContent = `Box: ${v.box.width} × ${v.box.height} pt · ${v.box.lines.length} line${v.box.lines.length === 1 ? "" : "s"}${missing ? ` · ${cur.font} is not on this PC` : ""}`;
  }
  function changed(read = true) {
    if (!cur) return;
    if (read) readFields();
    paint();
  }
  for (const f of [text, other, size, lh, pad]) f.addEventListener("input", () => changed());
  font.addEventListener("change", () => { changed(); if (font.value === "") { try { other.focus(); } catch (_) { /* not focusable */ } } });
  color.addEventListener("input", () => { cur.color = color.value.toLowerCase(); changed(false); });
  bgColor.addEventListener("input", () => { cur.bgc = bgColor.value.toLowerCase(); changed(false); });
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Esc") { e.preventDefault(); doCancel(); } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doApply(); }
    e.stopPropagation();
  });
  for (const t of ["pointerdown", "click", "wheel"]) panel.addEventListener(t, (e) => e.stopPropagation(), { passive: t === "wheel" });

  function doApply() {
    if (!open) return;
    readFields();
    const v = value();
    const b = bg;
    close();
    onApply?.(v, b);
  }
  function doCancel() {
    if (!open) return;
    close();
    onCancel?.();
  }
  function close() { open = false; panel.hidden = true; }

  return {
    open({ label = null, bg: b = "dark", title: t = "" } = {}) {
      title = typeof t === "string" ? t : "";
      bg = b === "white" ? "white" : "dark";
      const L = D.labelOf(label || {});
      cur = { text: L.text ?? (title || ""), font: L.font, size: L.size, b: L.b, i: L.i, u: L.u, s: L.s, align: L.align, color: L.color, lh: L.lh, pad: L.pad, bgc: L.bgc };
      text.value = cur.text;
      fillFonts(cur.font);
      if ([...font.options].some((o) => o.value === cur.font)) { font.value = cur.font; other.value = ""; } else { font.value = ""; other.value = cur.font; }
      size.value = String(cur.size);
      lh.value = String(cur.lh);
      pad.value = cur.pad == null ? "" : String(cur.pad);
      color.value = cur.color || "#1b2633";
      bgColor.value = cur.bgc || (bg === "white" ? "#ffffff" : "#0e2840");
      fillPresets();
      open = true;
      panel.hidden = false;
      changed();
      try { text.focus({ preventScroll: true }); W?.setTimeout?.(() => { try { text.select(); } catch (_) { /* gone */ } }, 0); } catch (_) { /* not focusable */ }
    },
    close,
    isOpen: () => open,
    value: () => (cur ? value() : null),
    element: panel,
    fields: { text, font, other, size, lh, pad, color, bgColor, preview, box, apply, cancel, formula, symbols, styles, aligns, bgs, get presets() { return presets; } },
  };
}
