export const HEAD_MS = 20_000;

export const MESSAGES = Object.freeze({
  loading: "Loading…",
  standalone: "This window shows a structure of the Bohrrito viewer: open it from the viewer (⋯ ▸ Open in a window).",
  noLink: "This window could not reach the viewer in the slide. Close it and open it again.",
  failed: "The structure could not be handed over to this window. Close it and open it again.",
  unreadable: "The structure could not be read in this window.",
});

export function windowKeyAction(e, mode) {
  if (!e || e.ctrl || e.alt || e.meta) return null;
  const key = String(e.key ?? "");
  if (key === "Escape" || key === "Esc") return "close";
  if (key === "r" || key === "R") return "spin";
  if (mode !== "read") return null;
  if (e.onButton && (key === " " || key === "Spacebar" || key === "Enter")) return null;
  if (["PageDown", "ArrowRight", "ArrowDown", " ", "Spacebar", "Enter", "n", "N"].includes(key)) return "next";
  if (["PageUp", "ArrowLeft", "ArrowUp", "Backspace", "p", "P"].includes(key)) return "previous";
  if (String(e.code ?? "").startsWith("Numpad") || key === "+" || key === "-") return "consume";
  return null;
}

export function startWindow(deps) {
  const { ui, viewer, codec, handover: H, link } = deps;
  const S = deps.spin;
  const T = deps.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
  const token = deps.token;
  let title = "";
  const state = {
    phase: "loading", how: null, mode: deps.mode === "edit" ? "edit" : "read", labels: "off", spin: S.spinState(), picks: [], measure: null, measureSize: "m",
    vignette: { on: false, look: "b", bg: "dark" }, handle: null, cp: null, bar: true,
  };
  let stopTicker = null, headTimer = null;
  const send = (msg) => { if (!link || !token) return false; try { return link.send(H.encode({ ...msg, k: token })); } catch (_) { return false; } };
  const redraw = () => { try { viewer.overlay?.requestDraw?.(); } catch (_) { /* no overlay */ } };
  const controls = () => ui.setControls({
    view: state.mode, kind: "window", hasScene: !!state.handle, labels: state.labels,
    spin: { on: state.spin.on, speed: state.spin.speed }, measureSize: state.measureSize, bar: state.bar,
  });
  const paintVignette = () => ui.setVignette({ ...state.vignette, can: state.mode === "edit" });
  const setMode = (m) => { ui.setView(m, "window"); paintVignette(); };
  function setPhase(phase, text = "") { state.phase = phase; ui.setPhase(phase, { text }); controls(); }
  function armHead() {
    if (headTimer != null) T.clearTimeout(headTimer);
    headTimer = T.setTimeout(() => { headTimer = null; if (state.phase === "loading") setPhase("problem", MESSAGES.failed); }, HEAD_MS);
  }
  function disarmHead() { if (headTimer != null) { T.clearTimeout(headTimer); headTimer = null; } }

  function setSpin(next) {
    state.spin = next;
    if (next.on && !stopTicker) stopTicker = ui.startTicker((dt) => tick(dt));
    else if (!next.on && stopTicker) { stopTicker(); stopTicker = null; }
  }
  function tick(dtMs) {
    if (!state.handle) return 0;
    const r = S.spinStep(state.spin, dtMs, { visible: ui.visible() });
    state.spin = r.state;
    if (r.angle) viewer.camera.rotateBy("y", r.angle);
    return r.angle;
  }
  function fitNow() {
    const [w, h] = ui.frameSize();
    if (state.handle && w > 0 && h > 0) state.handle.fit(w, h);
  }
  function setPicks(list) {
    state.picks = list;
    if (state.cp != null) { state.cp = null; ui.showSheet?.(null); }
    try { viewer.setSelection(list.length ? list : null); } catch (_) { /* no structure */ }
    state.measure = list.length > 1 ? deps.measureLabel(list, viewer.getDisplayedPositions(), state.handle.names) : null;
    redraw();
  }
  function selectCp(index) {
    state.picks = []; state.measure = null; state.cp = index;
    try { viewer.setSelection(null); } catch (_) { /* nothing selected */ }
    ui.showSheet?.(deps.sheetOf ? deps.sheetOf(state.handle.scene, index) : null);
    redraw();
  }
  function clearCp() {
    if (state.cp == null) return false;
    state.cp = null; ui.showSheet?.(null); redraw();
    return true;
  }
  function hitCritical(ev) {
    const h = state.handle, P = deps.pick;
    if (!P || !deps.sheetOf || !h?.look || !h.plan || !(h.plan.cps?.length || h.plan.paths?.length)) return null;
    try {
      const G = deps.G;
      const { radii, projected } = P.projectPlan(h.plan, (p) => viewer.project(p), G);
      const atomHit = h.look.showAtoms === false ? null : () => {
        const p = ev.pick();
        if (!p || p.kind !== "atom" || !(p.index >= 0)) return null;
        const pos = viewer.getDisplayedPositions();
        const R = viewer.atomRadii()[p.index];
        return Number.isFinite(R) ? { a: [pos[3 * p.index], pos[3 * p.index + 1], pos[3 * p.index + 2]], R, index: p.index } : null;
      };
      return P.hitCp(h.plan, radii, projected, ev.x, ev.y, { atomHit, viewDir: G.viewDir(viewer.camera), G });
    } catch (e) { console.error("critical point pick", e); return null; }
  }
  async function show(bytes, meta) {
    let scene;
    try { scene = await codec.unpackScene(bytes); } catch (_) { setPhase("problem", MESSAGES.unreadable); return false; }
    const m = meta && typeof meta === "object" ? meta : {};
    state.mode = m.mode === "edit" ? "edit" : "read";
    if (typeof m.bar === "boolean") state.bar = m.bar;
    setMode(state.mode);
    state.handle = deps.applyScene(viewer, scene, { id: token || "window" });
    if (m.camera) state.handle.setView(m.camera, m.view);
    fitNow();
    state.labels = ["off", "heavy", "all"].includes(m.labels) ? m.labels : "off";
    state.measureSize = ["s", "m", "l"].includes(m.measureSize) ? m.measureSize : "m";
    const n = scene.structure?.n ?? 0;
    const picks = Array.isArray(m.picks) ? m.picks.filter((i) => Number.isInteger(i) && i >= 0 && i < n).slice(0, 4) : [];
    if (picks.length) setPicks(picks);
    else if (Number.isInteger(m.cp) && m.cp >= 0 && deps.sheetOf?.(scene, m.cp)) selectCp(m.cp);
    setSpin(S.spinState(m.spin || {}));
    state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
    setVignetteState(m.vignette);
    let counts = null;
    try { counts = codec.sceneStats ? codec.sceneStats(scene) : null; } catch (_) { counts = null; }
    title = typeof m.title === "string" ? m.title : "";
    ui.setInfo?.({ title, counts, version: deps.version ?? null, kind: "window" });
    setPhase("scene");
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    redraw();
    ui.focus?.();
    return true;
  }

  function setVignetteState(v) {
    const o = v && typeof v === "object" ? v : {};
    state.vignette = { on: o.on === true, look: typeof o.look === "string" ? o.look : "b", bg: typeof o.bg === "string" ? o.bg : "dark" };
    paintVignette();
  }

  let receiver = null;
  function onMessage(text) {
    const m = H.decode(text);
    if (!m || m.k !== token) return;
    if (m.t === "head" && state.phase === "loading") {
      armHead();
      receiver = H.createReceiver({ base64ToBytes: codec.base64ToBytes, crc32: codec.crc32 });
      if (!receiver.head(m)) { disarmHead(); send({ t: "done", ok: false, error: "head" }); setPhase("problem", MESSAGES.failed); }
    } else if (m.t === "piece" && receiver && state.phase === "loading") {
      const r = receiver.piece(m);
      if (!r.ok) { disarmHead(); send({ t: "done", ok: false, error: `piece ${(m.i ?? 0) + 1}` }); setPhase("problem", MESSAGES.failed); return; }
      if (r.complete) disarmHead(); else armHead();
      send({ t: "got", i: r.i });
      if (!r.complete) return;
      const res = receiver.result();
      receiver = null;
      if (!res.ok) { send({ t: "done", ok: false, error: res.error }); setPhase("problem", MESSAGES.failed); return; }
      state.how = "messages";
      show(res.bytes, res.meta).then((ok) => send({ t: "done", ok, error: ok ? undefined : "unreadable" }));
    } else if (m.t === "vignette" && m.vignette) {
      setVignetteState(m.vignette);
    }
  }

  async function begin() {
    setPhase("loading", MESSAGES.loading);
    setMode(state.mode);
    ui.focus?.();
    if (!token || !link) { setPhase("problem", MESSAGES.standalone); return; }
    link.onMessage(onMessage);
    let ok = false;
    try { ok = (await link.ready) === true; } catch (_) { ok = false; }
    if (!ok) { setPhase("problem", MESSAGES.noLink); return; }
    let rec = null;
    if (deps.fromStorage && deps.store?.available) {
      try { rec = await deps.store.take(token); } catch (_) { rec = null; }
      const good = rec && rec.bytes instanceof Uint8Array && rec.bytes.length && typeof rec.crc === "string" && H.hex8(codec.crc32(rec.bytes)) === rec.crc;
      if (!good) rec = null;
    }
    send({ t: "ready", have: !!rec });
    if (rec) {
      state.how = "shared storage";
      const shown = await show(rec.bytes, rec.meta);
      send({ t: "done", ok: shown, error: shown ? undefined : "unreadable" });
      return;
    }
    armHead();
  }

  function toggleSpin() {
    if (!state.handle) return;
    const next = S.spinState({ on: !state.spin.on, speed: state.spin.speed });
    setSpin(next.on ? S.spinDelay(next, 400) : next);
    controls();
  }
  function onKey(e) {
    const a = windowKeyAction(e, state.mode);
    if (a === "close") { if (!clearCp()) send({ t: "close" }); return true; }
    if (a === "next" || a === "previous") { send({ t: "key", dir: a }); return true; }
    if (a === "spin") { toggleSpin(); return true; }
    return a === "consume";
  }
  viewer.interaction?.onPointer?.((ev) => {
    if (ev.type !== "click" || ev.button !== 0 || ev.shift || ev.ctrl || ev.alt || ev.meta || !state.handle) return false;
    const hit = hitCritical(ev);
    if (hit) { selectCp(hit.index); return false; }
    let p = null;
    try { p = ev.pick(); } catch (_) { p = null; }
    if (p && p.kind === "atom" && p.index >= 0) setPicks(deps.nextPicks(state.picks, p.index));
    else setPicks([]);
    return false;
  });
  deps.installOverlays?.(viewer, () => ({ handle: state.handle, labels: state.labels, picks: state.picks, measure: state.measure, cp: state.cp, measureSize: state.measureSize }), deps.G);
  ui.setKeyHandler((e) => onKey(e));
  ui.on("close", () => { send({ t: "close" }); });
  ui.on("sheet-closed", () => { state.cp = null; redraw(); });
  ui.on("labels", () => {
    if (!state.handle) return;
    state.labels = state.labels === "off" ? "heavy" : state.labels === "heavy" ? "all" : "off";
    controls(); redraw();
  });
  ui.on("spin", () => toggleSpin());
  ui.on("spin-speed", ({ speed } = {}) => {
    if (![5, 10, 20].includes(speed)) return;
    state.spin = { ...state.spin, speed };
    controls();
  });
  ui.on("measure-size", ({ size } = {}) => {
    if (!["s", "m", "l"].includes(size)) return;
    state.measureSize = size;
    controls(); redraw();
  });
  ui.on("bar", ({ shown } = {}) => { state.bar = shown !== false; controls(); });
  ui.on("copy-xyz", async () => {
    const st = state.handle?.scene?.structure;
    if (!st || typeof deps.xyzText !== "function") return;
    const text = deps.xyzText(st, { comment: title });
    let ok = false;
    try { ok = (await deps.copyText?.(text)) === true; } catch (_) { ok = false; }
    if (ok) ui.message?.(`XYZ coordinates copied (${st.n} atom${st.n === 1 ? "" : "s"}).`, { kind: "info" });
    else ui.showReport?.("XYZ coordinates", text);
  });
  ui.on("reset", () => {
    if (!state.handle) return;
    state.handle.resetView();
    fitNow();
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
  });
  ui.on("zoom", ({ step } = {}) => {
    if (!state.handle || (step !== 1 && step !== -1)) return;
    const k = deps.zoomStep > 0 ? deps.zoomStep : 0.87;
    viewer.camera.zoom(step > 0 ? k : 1 / k);
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    state.spin = S.spinRelease(S.spinHold(state.spin));
  });
  ui.on("vignette", ({ on } = {}) => { if (state.mode === "edit") send({ t: "vignette", action: on === false ? "off" : "on" }); });
  ui.on("vignette-look", ({ look, bg } = {}) => { if (state.mode === "edit") send({ t: "vignette", action: "set", look, bg }); });
  ui.on("resize", () => fitNow());
  ui.on("pointer-down", () => { state.spin = S.spinHold(state.spin); });
  ui.on("pointer-up", () => { if (state.spin.held) state.spin = S.spinRelease(state.spin); });
  ui.on("wheel", () => { state.spin = S.spinRelease(S.spinHold(state.spin)); });
  ui.on("shown", () => { state.spin = S.spinDelay(state.spin, S.SPIN_START_MS); });

  const ready = begin().catch((e) => { console.error("window start-up failed", e); setPhase("problem", MESSAGES.failed); });
  return { ready, state, tick, onMessage };
}
