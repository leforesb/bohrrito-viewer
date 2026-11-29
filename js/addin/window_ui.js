const LABEL_TEXT = { off: "Labels", heavy: "Labels: heavy", all: "Labels: all" };

export function createWindowUi(root, { canvas, createSheet = null, looks = [], bgs = [], win = window } = {}) {
  const doc = root.ownerDocument;
  const listeners = new Map();
  const emit = (type, detail = {}) => {
    for (const fn of [...(listeners.get(type) || [])]) { try { fn(detail); } catch (e) { console.error(`window ui "${type}" failed`, e); } }
  };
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
  let keyHandler = null, mode = "read", vignette = null;

  const bar = el("div", "bw-bar");
  const bLabels = button("bv-btn", "Labels", "Atom labels: off, heavy atoms, all atoms", () => emit("labels"));
  const bSpin = button("bv-btn", "Spin", "Slow rotation (R)", () => emit("spin"));
  bSpin.setAttribute("aria-pressed", "false");
  bar.append(bLabels, bSpin);
  const bClose = button("bw-close", "", "Close the window (Esc)", () => emit("close"));
  bClose.append(el("span", "bw-close-face", "Close"));
  bClose.setAttribute("aria-label", "Close");

  const card = el("div", "bv-card");
  const cardText = el("p", "bv-card-text", "Loading…");
  card.append(el("div", "bv-mark", "Bohrrito"), cardText);

  const vig = el("div", "bw-vignette");
  vig.hidden = true;
  const vOff = button("bv-btn bv-primary", "Show on the slide", "Show the structure on the slide again", () => emit("vignette-off"));
  const lookRow = el("div", "bv-menu-row");
  lookRow.append(el("span", null, "Vignette"));
  const lookButtons = looks.map(([id, name]) => {
    const b = button("bv-chip", name, null, () => emit("vignette-set", { look: id, bg: vignette?.bg }));
    b.dataset.look = id;
    lookRow.append(b);
    return b;
  });
  const bgRow = el("div", "bv-menu-row");
  bgRow.append(el("span", null, "Background"));
  const bgButtons = bgs.map(([id, name]) => {
    const b = button("bv-chip", name, null, () => emit("vignette-set", { look: vignette?.look, bg: id }));
    b.dataset.bg = id;
    bgRow.append(b);
    return b;
  });
  vig.append(vOff, lookRow, bgRow);

  root.append(bar, bClose, card, vig);
  const sheet = createSheet ? createSheet(root, { onClose: () => emit("sheet-closed") }) : null;

  if (canvas) {
    if (!canvas.hasAttribute("tabindex")) canvas.tabIndex = -1;      // focusable by script (the keys work at once)
    canvas.addEventListener("pointerdown", () => emit("pointer-down"));
    canvas.addEventListener("wheel", () => emit("wheel"), { passive: true });
  }
  const up = () => emit("pointer-up");
  win.addEventListener("pointerup", up, true);
  win.addEventListener("pointercancel", up, true);
  win.addEventListener("blur", up);
  doc.addEventListener("visibilitychange", () => { if (doc.visibilityState === "visible") emit("shown"); });
  doc.addEventListener("keydown", (e) => {
    if (!keyHandler) return;
    let used = false;
    const onButton = !!e.target && e.target.tagName === "BUTTON";
    try { used = keyHandler({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey, onButton }) === true; } catch (err) { console.error("key handler failed", err); }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  let lastSize = "";
  const sized = () => {
    const key = `${root.clientWidth}x${root.clientHeight}`;
    if (key === lastSize) return;
    lastSize = key;
    emit("resize", { w: root.clientWidth, h: root.clientHeight });
  };
  if (typeof win.ResizeObserver === "function") new win.ResizeObserver(sized).observe(root);
  win.addEventListener("resize", sized);

  function paintVignette() {
    vig.hidden = !(mode === "edit" && vignette?.on);
    for (const b of lookButtons) b.setAttribute("aria-pressed", String(b.dataset.look === vignette?.look));
    for (const b of bgButtons) b.setAttribute("aria-pressed", String(b.dataset.bg === vignette?.bg));
  }

  return {
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type)?.delete(fn);
    },
    setKeyHandler(fn) { keyHandler = fn; },
    focus() {
      try { win.focus(); } catch (_) { /* not allowed */ }
      try { (canvas || root).focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
    },
    setPhase(phase, text = "") {
      root.dataset.phase = phase;
      card.hidden = phase === "scene";
      cardText.textContent = text;
      bar.hidden = phase !== "scene";
    },
    setMode(m) { mode = m === "edit" ? "edit" : "read"; root.dataset.view = mode; paintVignette(); },
    setControls({ labels = "off", spin = {}, hasScene = false } = {}) {
      bLabels.textContent = LABEL_TEXT[labels] || LABEL_TEXT.off;
      bLabels.setAttribute("aria-pressed", String(labels !== "off"));
      bSpin.setAttribute("aria-pressed", String(!!spin.on));
      bLabels.disabled = bSpin.disabled = !hasScene;
    },
    setVignette(v) { vignette = v && v.on ? { ...v } : null; paintVignette(); },
    showSheet(s) { if (!sheet) return; if (s) sheet.show(s); else sheet.hide(); },
    frameSize: () => [root.clientWidth, root.clientHeight],
    visible: () => doc.visibilityState !== "hidden",
    startTicker(fn) {
      let raf = 0, last = null, stopped = false;
      const step = (t) => {
        if (stopped) return;
        const dt = last == null ? 0 : t - last;
        last = t;
        try { fn(dt); } catch (e) { console.error("ticker failed", e); }
        raf = win.requestAnimationFrame(step);
      };
      const away = () => { last = null; };
      doc.addEventListener("visibilitychange", away);
      raf = win.requestAnimationFrame(step);
      return () => { stopped = true; win.cancelAnimationFrame(raf); doc.removeEventListener("visibilitychange", away); };
    },
    elements: { bar, card, close: bClose, vignette: vig, sheet: sheet?.element ?? null },
  };
}
