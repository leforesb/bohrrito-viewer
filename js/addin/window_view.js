export const HEAD_MS = 20_000;
export const FILE_MS = 180_000;         // Open…: no answer from the slide this long after the last message (the slide's

export const MESSAGES = Object.freeze({
  loading: "Loading…",
  standalone: "This window shows a structure of the Bohrrito viewer: open it from the viewer (⋯ ▸ Open in a window).",
  noLink: "This window could not reach the viewer in the slide. Close it and open it again.",
  failed: "The structure could not be handed over to this window. Close it and open it again.",
  unreadable: "The structure could not be read in this window.",
  replace: "Replace the structure in this viewer? The slide gets the new file.",
  badFile: "This file could not be read as a .bohrview file.",
  sending: "Opening in the slide…",
  noAnswer: "The slide did not answer in time: look at the slide, it may still take the file.",
});

export function windowKeyAction(e, mode) {
  if (!e || e.ctrl || e.alt || e.meta) return null;
  const key = String(e.key ?? "");
  if (key === "Escape" || key === "Esc") return "close";
  if (key === "r" || key === "R") return "spin";
  if (key === "v" || key === "V") return "vibration";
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
  const F = deps.frames ?? null;      // the frame watch of the slide (startup.js), or null
  const T = deps.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
  const token = deps.token;
  let title = "";
  const state = {
    phase: "loading", how: null, mode: deps.mode === "edit" ? "edit" : "read", labels: "off", spin: S.spinState(), picks: [], measure: null, measureSize: "m",
    vignette: { on: false, look: "b", bg: "dark", size: 4, tone: "grey", sat: 30 }, handle: null, cp: null, bar: true, answers: true,
    vib: { on: true, amp: 1 }, movingFrames: false,
  };
  let stopTicker = null, headTimer = null;
  let intervals = [], idleIntervals = [];   // watchFrames: the frames while it moves, while it does not
  let upload = null;                 // Open…: {n, scene, bytes, pieces, timer} until the slide answers
  let late = null;                   // {n, scene}: the attempt the window stopped waiting for
  let attempts = 0;
  const send = (msg) => { if (!link || !token) return false; try { return link.send(H.encode({ ...msg, k: token })); } catch (_) { return false; } };
  const redraw = () => { try { viewer.overlay?.requestDraw?.(); } catch (_) { /* no overlay */ } };
  const controls = () => ui.setControls({
    view: state.mode, kind: "window", hasScene: !!state.handle, labels: state.labels,
    canOpen: canOpenFile(),
    spin: { on: state.spin.on, speed: state.spin.speed, mode: state.spin.mode, span: state.spin.span }, measureSize: state.measureSize, bar: state.bar,
    vib: vibCtl(),
  });
  const canOpenFile = () => state.mode === "edit" && state.phase === "scene" && state.answers && !upload;
  const paintVignette = () => ui.setVignette({ ...state.vignette, can: state.mode === "edit" && !upload });
  const setMode = (m) => { ui.setView(m, "window"); paintVignette(); };
  function setPhase(phase, text = "") { state.phase = phase; ui.setPhase(phase, { text }); controls(); }
  function armHead() {
    if (headTimer != null) T.clearTimeout(headTimer);
    headTimer = T.setTimeout(() => { headTimer = null; if (state.phase === "loading") setPhase("problem", MESSAGES.failed); }, HEAD_MS);
  }
  function disarmHead() { if (headTimer != null) { T.clearTimeout(headTimer); headTimer = null; } }

  function setSpin(next) {
    state.spin = next;
    syncTicker();
  }
  function syncTicker() {
    const run = state.spin.on || (!!vibData() && state.vib.on);
    if (run && !stopTicker) stopTicker = ui.startTicker((dt) => tick(dt));
    else if (!run && stopTicker) { stopTicker(); stopTicker = null; }
  }
  let vibWait = 0, vibPose = "", vibWarm = 0;     // vibWarm: ms of playing left whose frame intervals are not watched
  const vibData = () => state.handle?.vibration ?? null;
  const vibPlaying = () => !!vibData() && state.vib.on && !(vibWait > 0) && ui.visible();
  function vibCtl() {
    const v = vibData();
    return v ? { on: state.vib.on, amp: state.vib.amp, freq: v.freq, index: v.index ?? null, irrep: v.irrep ?? null, ir: Number.isFinite(v.ir) ? v.ir : null } : null;
  }
  function applyVib() {
    if (!vibData()) { vibPose = ""; return; }
    const playing = vibPlaying(), pose = `${playing ? "play" : "rest"}/${state.vib.amp}`;
    if (pose === vibPose) return;
    if (playing && !vibPose.startsWith("play")) vibWarm = F?.VIB_WARM_MS ?? 0;
    vibPose = pose;
    try { state.handle.vibrate({ amp: state.vib.amp, playing }); } catch (e) { console.error("vibration", e); }
  }
  function vibStart(waitMs) { vibPose = ""; vibWait = state.vib.on ? waitMs : 0; syncTicker(); applyVib(); }
  function vibDelay(ms) { if (vibData() && state.vib.on) vibWait = Math.max(vibWait, ms); applyVib(); }
  function setVibOn(on) {
    if (!vibData() || !!on === state.vib.on) return;
    state.vib = { ...state.vib, on: !!on };
    vibWait = on ? 400 : 0;
    syncTicker(); applyVib(); controls();
  }
  function tick(dtMs) {
    if (!state.handle) return 0;
    if (vibWait > 0 && ui.visible() && Number.isFinite(dtMs) && dtMs > 0) vibWait = Math.max(0, vibWait - Math.min(dtMs, 500));
    applyVib();
    if (vibWarm > 0 && vibPlaying() && Number.isFinite(dtMs) && dtMs > 0) vibWarm = Math.max(0, vibWarm - Math.min(dtMs, 500));
    if (!state.movingFrames) watchFrames(dtMs, ui.visible());
    const r = S.spinStep(state.spin, dtMs, { visible: ui.visible() });
    state.spin = r.state;
    if (state.movingFrames && (r.angle || vibPlaying())) { try { viewer.markMoving?.(); } catch (_) { /* an older renderer */ } }
    if (r.angle) viewer.camera.rotateBy("y", r.angle);
    return r.angle;
  }
  function watchFrames(dtMs, visible) {
    if (!F) return;
    if (!(dtMs > 0) || dtMs >= F.STALL_MS || !visible || (!state.spin.on && !(vibData() && state.vib.on))) { intervals = []; return; }
    const turning = !!S.spinTurning?.(state.spin, { visible }), shaking = vibPlaying();
    if (!turning && !shaking) {
      intervals = [];
      if (!state.spin.held) {
        idleIntervals.push(dtMs);
        if (idleIntervals.length > F.FRAME_WINDOW / 2) idleIntervals.splice(0, idleIntervals.length - F.FRAME_WINDOW / 2);
      }
      return;
    }
    if ((turning && state.spin.ramp > 0) || (shaking && vibWarm > 0) || idleIntervals.length < F.BASE_SAMPLES) return;
    intervals.push(dtMs);
    if (intervals.length > F.FRAME_WINDOW) intervals.splice(0, intervals.length - F.FRAME_WINDOW);
    if (!F.needsMovingFrames(intervals, { baseMs: F.medianOf(idleIntervals) })) return;
    state.movingFrames = true;
    intervals = [];
  }
  function fitNow() {
    const [w, h] = ui.frameSize();
    if (state.handle && w > 0 && h > 0) state.handle.fit(w, h);
  }
  function setPicks(list) {
    state.picks = list;
    if (state.cp != null) { state.cp = null; ui.showSheet?.(null); }
    try { viewer.setSelection(list.length ? list : null); } catch (_) { /* no structure */ }
    const pos = state.handle?.vibration ? state.handle.scene.structure.pos : viewer.getDisplayedPositions();
    state.measure = list.length > 1 ? deps.measureLabel(list, pos, state.handle.names) : null;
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
    state.answers = m.answers !== false;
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
    if (m.frames === "moving") state.movingFrames = true;
    const vb = m.vib && typeof m.vib === "object" ? m.vib : {};
    state.vib = { on: vb.on !== false, amp: [0.5, 1, 2].includes(vb.amp) ? vb.amp : 1 };
    vibStart(S.SPIN_START_MS);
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
    state.vignette = {
      on: o.on === true, look: typeof o.look === "string" ? o.look : "b", bg: typeof o.bg === "string" ? o.bg : "dark",
      size: Number.isFinite(o.size) ? o.size : 4, tone: typeof o.tone === "string" ? o.tone : "grey", sat: Number.isFinite(o.sat) ? o.sat : 30,
      ...(o.label && typeof o.label === "object" && !Array.isArray(o.label) && { label: o.label }),
    };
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
    } else if (m.t === "file-want" || m.t === "file-got" || m.t === "opened") {
      onFileAnswer(m);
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

  function armFile() {
    if (!upload) return;
    if (upload.timer != null) T.clearTimeout(upload.timer);
    upload.timer = T.setTimeout(() => {
      upload.timer = null;
      late = { n: upload.n, scene: upload.scene };
      endUpload();
      ui.message(MESSAGES.noAnswer, { kind: "error", sticky: true });
    }, FILE_MS);
  }
  function endUpload() {
    if (upload?.timer != null) T.clearTimeout(upload.timer);
    const key = upload?.key;
    upload = null;
    if (key && deps.store?.available) { try { deps.store.remove(key); } catch (_) { /* swept later */ } }
    controls();
    paintVignette();
  }
  function sendPiece(i) {
    if (!upload?.pieces || i >= upload.pieces.length) return;
    send({ t: "file-piece", i, data: upload.pieces[i] });
    armFile();
  }
  async function sendFile(input) {
    if (!canOpenFile()) return false;
    let bytes = null;
    try { bytes = input instanceof Uint8Array ? input : new Uint8Array(input); } catch (_) { bytes = null; }
    let scene = null;
    try { scene = bytes && bytes.length ? await codec.unpackScene(bytes) : null; } catch (_) { scene = null; }
    if (!scene) { ui.message(MESSAGES.badFile, { kind: "error", sticky: true }); return false; }
    const crc = H.hex8(codec.crc32(bytes));
    upload = { n: ++attempts, scene, bytes, crc, pieces: null, timer: null, key: null };
    late = null;
    controls();
    paintVignette();
    ui.message(MESSAGES.sending, { kind: "info", sticky: true });
    let have = false;
    if (state.how === "shared storage" && deps.store?.available && H.fileKey) {
      const key = H.fileKey(token);
      try { have = (await deps.store.put(key, { bytes, crc, meta: {} })) === true; } catch (_) { have = false; }
      if (have && upload) upload.key = key;
    }
    if (!upload) return false;
    send({ t: "file", n: upload.n, have, bytes: bytes.length, crc });
    armFile();
    return true;
  }
  function onFileAnswer(m) {
    if (m.t === "opened" && late && m.n === late.n) {
      const scene = late.scene;
      late = null;
      if (m.ok) { replaceShown(scene); ui.message(m.text || "", { kind: m.warn ? "error" : "info", sticky: !!m.warn }); }
      return;
    }
    if (!upload || (m.n != null && m.n !== upload.n)) return;
    if (m.t === "file-want") {
      if (!codec.bytesToBase64 || !H.splitText) { endUpload(); ui.message(MESSAGES.noAnswer, { kind: "error", sticky: true }); return; }
      const b64 = codec.bytesToBase64(upload.bytes);
      upload.pieces = H.splitText(b64, H.PIECE_CHARS);
      send({ t: "file-head", chars: b64.length, bytes: upload.bytes.length, crc: upload.crc, pieces: upload.pieces.length, meta: {} });
      sendPiece(0);
    } else if (m.t === "file-got") {
      if (Number.isInteger(m.i)) sendPiece(m.i + 1);
      armFile();
    } else if (m.t === "opened") {
      const scene = upload.scene;
      endUpload();
      if (!m.ok) { ui.message(`The structure was not replaced${m.text ? `: ${m.text}` : "."}`, { kind: "error", sticky: true }); return; }
      replaceShown(scene);
      ui.message(m.text || "", { kind: m.warn ? "error" : "info", sticky: !!m.warn });
    }
  }
  function replaceShown(scene) {
    setPicks([]);
    if (state.handle) { try { state.handle.dispose(); } catch (e) { console.error("dispose", e); } }
    state.handle = deps.applyScene(viewer, scene, { id: token || "window" });
    fitNow();
    state.labels = "off";
    setSpin(S.spinState({ speed: state.spin.speed, mode: state.spin.mode, span: state.spin.span, on: false }));
    state.vib = { on: true, amp: 1 };          // a new file plays at its own amplitude
    vibStart(400);
    title = scene.title || "";
    let counts = null;
    try { counts = codec.sceneStats ? codec.sceneStats(scene) : null; } catch (_) { counts = null; }
    ui.setInfo?.({ title, counts, version: deps.version ?? null, kind: "window" });
    controls();
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    redraw();
    ui.focus?.();
  }

  function unrock() {
    const off = state.spin.mode === "rock" ? state.spin.off || 0 : 0;
    if (off && state.handle) { try { viewer.camera.rotateBy("y", -off); viewer.requestRender?.(); } catch (_) { /* no camera */ } }
    state.spin = { ...state.spin, off: 0, phase: 0 };
  }
  function toggleSpin() {
    if (!state.handle) return;
    if (state.spin.on) unrock();
    const next = S.spinState({ speed: state.spin.speed, mode: state.spin.mode, span: state.spin.span, on: !state.spin.on });
    setSpin(next.on ? S.spinDelay(next, 400) : next);
    controls();
  }
  function onKey(e) {
    const a = windowKeyAction(e, state.mode);
    if (a === "close") { if (!clearCp()) send({ t: "close" }); return true; }
    if (a === "next" || a === "previous") { send({ t: "key", dir: a }); return true; }
    if (a === "spin") { toggleSpin(); return true; }
    if (a === "vibration") { setVibOn(!state.vib.on); return true; }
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
  ui.on("open", async () => {
    if (!canOpenFile()) return;
    if (state.handle && !(await ui.confirm(MESSAGES.replace, { yes: "Replace" }))) return;
    ui.pickFile();
  });
  ui.on("file", ({ bytes } = {}) => { sendFile(bytes); });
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
  ui.on("spin-mode", ({ mode } = {}) => {
    if (!["turn", "rock"].includes(mode) || mode === state.spin.mode) return;
    state.spin = { ...state.spin, mode, phase: 0, off: 0 };
    controls();
  });
  ui.on("spin-span", ({ span } = {}) => {
    if (![15, 30, 45, 60].includes(span) || span === state.spin.span) return;
    const off = state.spin.mode === "rock" && state.spin.off ? state.spin.off * (span / state.spin.span) : 0;
    if (state.spin.mode === "rock" && state.handle && off !== (state.spin.off || 0)) { try { viewer.camera.rotateBy("y", off - state.spin.off); } catch (_) { /* no camera */ } }
    state.spin = { ...state.spin, span, off };
    controls();
  });
  ui.on("vibration", ({ on } = {}) => { setVibOn(on !== false); });
  ui.on("vibration-amp", ({ amp } = {}) => {
    if (![0.5, 1, 2].includes(amp) || amp === state.vib.amp) return;
    state.vib = { ...state.vib, amp };
    applyVib(); controls();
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
    state.spin = { ...state.spin, off: 0, phase: 0 };          // a rock swings about the reset view
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
  });
  ui.on("zoom", ({ step } = {}) => {
    if (!state.handle || (step !== 1 && step !== -1)) return;
    const k = deps.zoomStep > 0 ? deps.zoomStep : 0.87;
    viewer.camera.zoom(step > 0 ? k : 1 / k);
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    state.spin = S.spinRelease(S.spinHold(state.spin));
  });
  ui.on("vignette", ({ on } = {}) => { if (state.mode === "edit" && !upload) send({ t: "vignette", action: on === false ? "off" : "on" }); });
  ui.on("vignette-look", ({ look, bg, size, tone, sat, label } = {}) => {
    if (state.mode !== "edit" || upload) return;
    setVignetteState({ ...state.vignette, ...(look != null && { look }), ...(bg != null && { bg }), ...(size != null && { size }), ...(tone != null && { tone }), ...(sat != null && { sat }), ...(label != null && { label }) });
    send({ t: "vignette", action: "set", look, bg, size, tone, sat, ...(label != null && { label }) });
  });
  ui.on("label-place", () => { if (state.mode === "edit" && !upload) send({ t: "vignette", action: "place-text" }); });
  ui.on("resize", () => fitNow());
  ui.on("pointer-down", () => { state.spin = S.spinHold(state.spin); });
  ui.on("pointer-up", () => { if (state.spin.held) state.spin = S.spinRelease(state.spin); });
  ui.on("wheel", () => { state.spin = S.spinRelease(S.spinHold(state.spin)); });
  ui.on("shown", () => { state.spin = S.spinDelay(state.spin, S.SPIN_START_MS); vibDelay(S.SPIN_START_MS); });
  ui.on("hidden", () => { applyVib(); });        // not visible: at rest

  const ready = begin().catch((e) => { console.error("window start-up failed", e); setPhase("problem", MESSAGES.failed); });
  return { ready, state, tick, onMessage, sendFile };
}
