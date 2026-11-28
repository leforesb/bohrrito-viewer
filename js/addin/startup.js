export const EXAMPLE_PATH = "sample/example.bohrview";
const IDLE_SAVE_MS = 3000;
const SLOW_SAVE_MS = 300;
export const ZOOM_STEP = 0.87;     // one press of + (halfHeight x 0.87); − divides by it
export const SLOW_FRAME_MS = 25;
export const SLOW_FRAME_COUNT = 4;
export const FRAME_WINDOW = 60;
export const SLOW_FACTOR = 1.6;
export const STALL_MS = 250;
export const BASE_SAMPLES = 10;
export const LIFECYCLE_MAX = 30;

export function slowFrameMs(baseMs) {
  return Number.isFinite(baseMs) && baseMs > 0 ? Math.max(SLOW_FRAME_MS, SLOW_FACTOR * baseMs) : SLOW_FRAME_MS;
}
export function needsMovingFrames(intervals, { baseMs = null } = {}) {
  if (!intervals || !intervals.length) return false;
  const limit = slowFrameMs(baseMs);
  let slow = 0;
  const from = Math.max(0, intervals.length - FRAME_WINDOW);
  for (let i = from; i < intervals.length; i++) if (intervals[i] > limit) slow++;
  return slow >= SLOW_FRAME_COUNT;
}
export function medianOf(list) {
  if (!list || !list.length) return null;
  const a = [...list].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export const MESSAGES = Object.freeze({
  loading: "Loading…",
  waiting: "Waiting for PowerPoint…",
  empty: "No structure in this slide yet.",
  officeMissing: "The structure saved in this slide cannot be read: Office's script could not be loaded. Open this slide once while online; afterwards it works offline.",
  officeFailed: "The structure saved in this slide cannot be read: PowerPoint did not give access to the slide's data. Close and reopen the presentation.",
  replace: "Replace the structure in this viewer?",
  remove: "Remove the structure from this slide?",
  removed: "Removed — save the presentation to keep the change.",
  saving: "Saving in the slide…",
  saved: "Saved in this slide — save the presentation to keep it.",
  notBohrview: "This is not a Bohrrito view file.",
  newer: "This file was made by a newer Bohrrito — the viewer updates itself when it is online; open the slide once with a connection.",
  damagedFile: "This file is damaged.",
  noExample: "The example could not be loaded.",
  slideHint: "Click outside the viewer to continue the slide show.",
  rendering: "Rendering the picture…",
});

export function safeFilePath(value) {
  if (typeof value !== "string" || !value || value.length > 200) return null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.\/-]*$/.test(value)) return null;       // no scheme (":"), no "\", no leading "/" or "."
  if (value.includes("..") || value.includes("//")) return null;
  return value;
}

export function parseQuery(search, { hash = "", stored = null } = {}) {
  const out = { hostInfo: false, file: null };
  const read = (text) => {
    const s = String(text || "").replace(/^[?#]/, "");
    for (const part of s.split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const key = eq < 0 ? part : part.slice(0, eq);
      if (key === "_host_Info") { out.hostInfo = true; continue; }
      if (key !== "file" || text !== search) continue;
      let val = eq < 0 ? "" : part.slice(eq + 1);
      try { val = decodeURIComponent(val.replace(/\+/g, " ")); } catch (_) { continue; }
      out.file = safeFilePath(val);
    }
  };
  read(search);
  read(hash);
  if (stored) out.hostInfo = true;
  return out;
}

export function keyAction(e, view) {
  if (!e || e.ctrl || e.alt || e.meta) return null;
  const key = String(e.key ?? "");
  if (key === "r" || key === "R") return "spin";
  if (key === "Escape" || key === "Esc") return "escape";
  if (view !== "read") return null;
  if (["PageDown", "ArrowRight", "ArrowDown", " ", "Spacebar", "Enter", "n", "N"].includes(key)) return "next";
  if (["PageUp", "ArrowLeft", "ArrowUp", "Backspace", "p", "P"].includes(key)) return "previous";
  if (String(e.code ?? "").startsWith("Numpad") || key === "+" || key === "-") return "consume";
  return null;
}

const mb = (n) => (n / 1e6).toFixed(1);

export function openErrorText(err, bytes = 0, limit = 9_000_000) {
  const code = err?.code;
  if (code === "not-bohrview") return MESSAGES.notBohrview;
  if (code === "newer") return MESSAGES.newer;
  if (code === "too-large") {
    const n = Number.isFinite(err?.bytes) ? err.bytes : bytes;
    return n > limit ? `This file is too large for one slide (${mb(n)} MB; limit ${Math.round(limit / 1e6)} MB).`
      : "This file holds more atoms or triangles than the viewer accepts.";
  }
  if (code === "damaged") return MESSAGES.damagedFile;
  return `This file could not be opened (${String(err?.message ?? err).slice(0, 160)}).`;
}

export function storedProblemText(r) {
  if (r?.error === "index") return "The structure saved in this slide cannot be read (its index is damaged). Open the .bohrview file again.";
  if (r?.error === "damaged") {
    const where = r.missing?.length ? ` (piece ${r.missing[0] + 1} of ${r.pieces})` : "";
    return `The structure saved in this slide is incomplete${where}. Open the .bohrview file again.`;
  }
  if (r?.code === "newer") return "The structure saved in this slide was made by a newer Bohrrito — the viewer updates itself when it is online; open the slide once with a connection.";
  return "The structure saved in this slide cannot be read. Open the .bohrview file again.";
}

const withoutRotation = (text) => {
  try { const v = JSON.parse(text); if (v?.camera) delete v.camera.rotation; return JSON.stringify(v); } catch (_) { return text; }
};

export function start(deps) {
  const { ui, viewer, storage, codec, G } = deps;
  const T = deps.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
  const S = deps.spin;
  const state = {
    phase: "loading", problem: null, kind: null, view: "read", handle: null, sceneId: null, stored: false, verified: null,
    labels: "off", spin: S.spinState(), picks: [], cp: null, measure: null, message: "", measureSize: "m", bar: true,
    fileInput: "not used yet", picture: "not used yet",
    spinQuality: { frames: "still", at: null, intervals: null, baseMs: null, slowMs: SLOW_FRAME_MS, supersample: null }, lifecycle: [],
  };
  let host = null;
  let busy = false;                 // an open / remove / picture is running
  let savedText = "";               // the bv1.view text in the slide
  let dirty = false, down = false, saving = false, slowSave = false, idleTimer = null;
  let changes = 0;                  // counts the user's changes (a change during a save stays a change)
  let spun = 0;                     // degrees the slow rotation turned since the shown camera was the user's / saved one
  let settlePending = false;        // a settle came while a save was being written
  let stopTicker = null;
  let swStarted = false;
  let over = false;                 // the pointer is over the frame (the edit view's preview of the rotation)
  let baseView = null;              // {camera, view}: the view of the last save or restore (the file's after show)
  let intervals = [];               // the ticker's frame intervals in the current stretch of turning at full speed
  let idleIntervals = [];           // the ticker's last intervals while it did not turn (the display's own rate)
  let movingFrames = false;
  const now = deps.now || (() => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()));
  const round = (x, k = 1000) => Math.round(x * k) / k;
  function note(type, detail = {}) {
    const log = state.lifecycle;
    log.push({ t: Math.round(now()), type, ...detail });
    if (log.length > LIFECYCLE_MAX) log.splice(0, log.length - LIFECYCLE_MAX);
  }
  const preview = () => state.kind === "powerpoint" && state.view === "edit";
  function markDirty() { dirty = true; changes++; spun = 0; }

  const say = (text, opts) => { state.message = text; ui.message(text, opts); };
  const redraw = () => { try { viewer.overlay?.requestDraw?.(); } catch (_) { /* no overlay */ } };
  const canOpen = () => !!host && !host.problem && state.view === "edit" && state.phase !== "loading" && state.phase !== "waiting";
  const canSaveView = () => !!host && host.kind === "powerpoint" && !host.problem && state.view === "edit" && !!state.handle && state.stored;

  function controls() {
    ui.setControls({
      view: state.view, kind: state.kind, hasScene: !!state.handle, canOpen: canOpen(), labels: state.labels,
      spin: { on: state.spin.on, speed: state.spin.speed }, measureSize: state.measureSize, bar: state.bar,
    });
  }
  let phaseText = "";
  function setPhase(phase, text = "", problem = null) {
    state.phase = phase;
    state.problem = problem;
    phaseText = text;
    ui.setPhase(phase, { text, canOpen: canOpen(), canExample: canOpen() && phase === "empty" });
    controls();
  }
  function info() {
    const h = state.handle;
    let counts = null;
    if (h) { try { counts = codec.sceneStats(h.scene); } catch (_) { counts = null; } }
    ui.setInfo({
      title: h?.scene?.title || "", counts, version: deps.version || null,
      offline: deps.offline ? deps.offline.statusText() : "not available here",
      stored: state.stored, kind: state.kind,
    });
  }

  function clearPicks() {
    state.picks = []; state.cp = null; state.measure = null;
    try { viewer.setSelection(null); } catch (_) { /* no structure */ }
    ui.showSheet(null);
    redraw();
  }
  function disposeScene() {
    clearPicks();
    if (state.handle) { try { state.handle.dispose(); } catch (e) { console.error("dispose", e); } }
    state.handle = null; state.sceneId = null; state.stored = false; state.verified = null;
    savedText = ""; dirty = false; baseView = null; spun = 0;
    setSpin(S.spinState({ on: false, speed: state.spin.speed }));
  }
  function fitNow() {
    const [w, h] = ui.frameSize();
    if (state.handle && w > 0 && h > 0) state.handle.fit(w, h);
  }
  function show(scene, id, { stored = false } = {}) {
    disposeScene();
    state.handle = deps.applyScene(viewer, scene, { id });
    state.sceneId = id;
    state.stored = stored;
    state.verified = stored ? true : null;       // read from the slide: its length and checksum were right
    state.labels = "off";
    fitNow();
    baseView = copyView(state.handle.viewState());
    spun = 0;
    setPhase("scene");
    info();
    redraw();
  }
  function setEmpty() {
    disposeScene();
    setPhase("empty", MESSAGES.empty);
    info();
  }

  function setSpin(next) {
    state.spin = next;
    if (next.on && !stopTicker) stopTicker = ui.startTicker((dt) => tick(dt));
    else if (!next.on && stopTicker) { stopTicker(); stopTicker = null; }
  }
  function tick(dtMs) {
    if (!state.handle) return 0;
    const shown = ui.visible();
    const visible = shown && (!preview() || over);
    if (!movingFrames) watchFrames(dtMs, shown, visible);
    const r = S.spinStep(state.spin, dtMs, { visible });
    state.spin = r.state;
    if (r.angle) {
      if (movingFrames) { try { viewer.markMoving?.(); } catch (_) { /* an older renderer */ } }
      viewer.camera.rotateBy("y", r.angle);
      spun += r.angle;
    }
    return r.angle;
  }
  function watchFrames(dtMs, shown, visible) {
    if (!(dtMs > 0) || dtMs >= STALL_MS || !shown || !state.spin.on) { intervals = []; return; }
    if (!S.spinTurning(state.spin, { visible })) {
      intervals = [];
      if (!state.spin.held) {             // a drag draws its own frames: not the display's rate
        idleIntervals.push(dtMs);
        if (idleIntervals.length > FRAME_WINDOW / 2) idleIntervals.splice(0, idleIntervals.length - FRAME_WINDOW / 2);
      }
      return;
    }
    if (state.spin.ramp > 0 || idleIntervals.length < BASE_SAMPLES) return;   // the ramp: clocks still rising
    intervals.push(dtMs);
    if (intervals.length > FRAME_WINDOW) intervals.splice(0, intervals.length - FRAME_WINDOW);
    const baseMs = medianOf(idleIntervals);
    if (!needsMovingFrames(intervals, { baseMs })) return;
    movingFrames = true;
    const list = intervals.map((x) => round(x, 10));
    const slowMs = round(slowFrameMs(baseMs), 10);
    let ss = null;
    try { ss = Number.isFinite(viewer.info?.supersample) ? viewer.info.supersample : null; } catch (_) { ss = null; }
    state.spinQuality = { frames: "moving", at: Math.round(now()), intervals: list, baseMs: round(baseMs, 10), slowMs, supersample: ss };
    note("spin-quality", { frames: "moving", slow: list.filter((x) => x > slowMs).length, of: list.length, baseMs: round(baseMs, 10), slowMs, supersample: ss });
    intervals = [];
  }
  function toggleSpin() {
    if (!state.handle) return;
    if (state.spin.on && state.view === "edit") markDirty();
    const next = S.spinState({ on: !state.spin.on, speed: state.spin.speed });
    setSpin(next.on ? S.spinDelay(next, 0) : next);          // switched on: it eases in
    controls();
    touch();
  }

  const copyView = (vs) => (vs ? JSON.parse(JSON.stringify({ camera: vs.camera, view: vs.view })) : null);
  const rotationOf = () => { try { return viewer.camera.getState().rotation.map((x) => round(x, 1e5)); } catch (_) { return null; } };
  function showBase() {
    if (!state.handle || !baseView) return false;
    state.handle.setView(baseView.camera, baseView.view);
    spun = 0;
    fitNow();
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    redraw();
    return true;
  }
  function settleView() {
    if (!state.handle || state.view !== "edit" || busy || down) return;      // never during a press
    if (saving) { settlePending = true; return; }                            // again when the save is done
    if (!dirty) showBase();
    saveViewNow({ asShown: true });
  }
  function userViewState() {
    if (!dirty && baseView) return { camera: baseView.camera, view: baseView.view };
    if (!spun) return state.handle.viewState();
    const cam = viewer.camera, keep = cam.getState();
    cam.rotateBy("y", -spun);
    try { return state.handle.viewState(); } finally { cam.setState(keep); }
  }
  function currentView({ asShown = true } = {}) {
    const vs = asShown || !preview() ? state.handle.viewState() : userViewState();
    return {
      scene: state.sceneId, camera: vs.camera, view: vs.view, labels: state.labels, spin: { on: state.spin.on, speed: state.spin.speed },
      measureSize: state.measureSize, bar: state.bar,
    };
  }
  async function saveViewNow({ asShown = true } = {}) {
    if (idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
    if (!canSaveView() || down || saving || busy) return false;
    const view = currentView({ asShown });
    const text = deps.viewText(view);
    if (!text || text === savedText) { dirty = false; return false; }
    if (state.spin.on && !dirty && savedText && withoutRotation(text) === withoutRotation(savedText)) return false;
    saving = true;
    const gen = changes, spunAt = spun;
    let r;
    try { r = await storage.writeView(host.settings, view); } catch (e) { r = { ok: false, error: String(e?.message ?? e), ms: 0 }; }
    saving = false;
    let ok = false;
    if (r.ok) {
      savedText = text; slowSave = r.ms > SLOW_SAVE_MS; baseView = copyView(view);
      if (changes === gen) { dirty = false; if (asShown) spun -= spunAt; }    // a change during the write stays one
      ok = true;
    } else say(`PowerPoint did not keep the view (${r.error}).`, { kind: "error" });
    if (settlePending) { settlePending = false; if (preview() && !over) settleView(); }
    return ok;
  }
  function touch() {
    if (idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
    if (!canSaveView() || slowSave) return;
    idleTimer = T.setTimeout(() => { idleTimer = null; saveViewNow({ asShown: false }); }, IDLE_SAVE_MS);
  }
  function restoreView() {
    const v = canRead() ? storage.readView(host.settings, state.sceneId) : null;
    if (!v) return false;
    state.handle.setView(v.camera, v.view);
    state.labels = v.labels;
    state.measureSize = v.measureSize || "m";
    state.bar = v.bar !== false;
    setSpin(S.spinState(v.spin));
    fitNow();
    savedText = deps.viewText(currentView());
    baseView = copyView(state.handle.viewState());
    spun = 0;
    state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
    note("view-restored", { rotation: rotationOf() });
    let off = null;
    try { off = viewer.onFrame?.(() => { try { off?.(); } catch (_) { /* gone */ } note("first-frame", { rotation: rotationOf() }); }); } catch (_) { off = null; }
    return true;
  }
  const canRead = () => !!host && !host.problem && !!host.settings;

  async function openBytes(input) {
    if (busy || !canOpen()) return { ok: false };
    busy = true;
    try {
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      let scene;
      try {
        scene = await codec.unpackScene(bytes);
      } catch (e) {
        say(openErrorText(e, bytes.length, codec.LIMITS?.maxFileBytes), { kind: "error", sticky: true });
        return { ok: false, error: e };
      }
      const id = storage.newId();
      show(scene, id, { stored: false });
      if (host.kind !== "powerpoint") { say("", {}); return { ok: true, stored: false }; }
      say(MESSAGES.saving, { kind: "info", sticky: true });
      let r;
      try { r = await storage.writeScene(host.settings, bytes, { title: scene.title || "", id }); } catch (e) { r = { ok: false, error: String(e?.message ?? e) }; }
      if (r.ok) {
        state.stored = true;
        state.verified = r.verified;
        savedText = "";
        say(MESSAGES.saved, { kind: "info" });
      } else {
        say(`PowerPoint did not keep the data (${r.error}): the structure is shown but not saved in the slide`, { kind: "error", sticky: true });
      }
      info();
      controls();
      return { ok: true, stored: !!r.ok };
    } finally { busy = false; }
  }

  async function requestOpen() {
    if (!canOpen() || busy) return;
    if (state.handle && !(await ui.confirm(MESSAGES.replace, { yes: "Replace" }))) return;
    ui.pickFile();
  }

  async function showExample() {
    if (!canOpen() || busy) return { ok: false };
    let bytes;
    try { bytes = await deps.fetchBytes(EXAMPLE_PATH); } catch (_) { say(MESSAGES.noExample, { kind: "error" }); return { ok: false }; }
    return openBytes(bytes);
  }

  async function remove() {
    if (!canOpen() || busy || !state.handle) return false;
    if (!(await ui.confirm(MESSAGES.remove, { yes: "Remove" }))) return false;
    busy = true;
    try {
      if (host.kind === "powerpoint") {
        const r = await storage.removeScene(host.settings);
        if (!r.ok) { say(`PowerPoint did not remove the data (${r.error}).`, { kind: "error", sticky: true }); return false; }
      }
      setEmpty();
      say(host.kind === "powerpoint" ? MESSAGES.removed : "", { kind: "info" });
      return true;
    } finally { busy = false; }
  }

  async function takePicture({ longSide = 3000, transparent = false } = {}) {
    if (busy || !state.handle || !host) return null;
    if (state.view === "read" && host.kind === "powerpoint") return null;
    busy = true;
    state.spin = S.spinHold(state.spin);          // paused for the capture
    say(MESSAGES.rendering, { kind: "info", sticky: true });
    try {
      const [cssW, cssH] = ui.frameSize();
      let pic;
      try {
        pic = await deps.renderPicture(viewer, { longSide, transparent });
      } catch (e) {
        state.picture = `rendering failed: ${String(e?.message ?? e).slice(0, 160)}`;
        say(`The picture could not be rendered (${String(e?.message ?? e).slice(0, 160)}).`, { kind: "error", sticky: true });
        return null;
      }
      if (host.kind !== "powerpoint") {
        ui.download(pic.blob, "bohrrito-view.png");
        state.picture = `downloaded (${pic.width} × ${pic.height} px)`;
        say(`Picture saved (${pic.width} × ${pic.height} px).`, { kind: "info" });
        return { how: "downloaded", pic };
      }
      const r = await deps.placePicture(host, pic, {
        cssW, cssH,
        smaller: () => deps.renderPicture(viewer, { longSide: Math.round(longSide / 2), transparent }),
      });
      state.picture = `${r.how} (${r.pic.width} × ${r.pic.height} px)${r.errors.length ? `; errors: ${r.errors.join("; ")}` : ""}`;
      if (r.how === "failed") { say("", {}); ui.showPicture(r.pic.blob, r.text); } else say(r.text, { kind: "info" });
      return r;
    } finally {
      state.spin = S.spinRelease(state.spin);
      busy = false;
      if (preview() && !over) settleView();       // the pointer left during the picture
    }
  }

  function selectCp(index) {
    state.picks = []; state.measure = null; state.cp = index;
    try { viewer.setSelection(null); } catch (_) { /* nothing selected */ }
    ui.showSheet(deps.sheetOf(state.handle.scene, index));
    redraw();
  }
  function setPicks(list) {
    state.picks = list; state.cp = null;
    ui.showSheet(null);
    try { viewer.setSelection(list.length ? list : null); } catch (_) { /* no structure */ }
    state.measure = deps.measureLabel(list, viewer.getDisplayedPositions(), state.handle.names);
    redraw();
  }
  function onClick(ev) {
    const h = state.handle;
    if (!h) return;
    let hit = null;
    if (h.look && (h.plan.cps.length || h.plan.paths.length)) {
      try {
        const { radii, projected } = deps.pick.projectPlan(h.plan, (p) => viewer.project(p), G);
        const atomHit = h.look.showAtoms === false ? null : () => {
          const p = ev.pick();
          if (!p || p.kind !== "atom" || !(p.index >= 0)) return null;
          const pos = viewer.getDisplayedPositions();
          const R = viewer.atomRadii()[p.index];
          return Number.isFinite(R) ? { a: [pos[3 * p.index], pos[3 * p.index + 1], pos[3 * p.index + 2]], R, index: p.index } : null;
        };
        hit = deps.pick.hitCp(h.plan, radii, projected, ev.x, ev.y, { atomHit, viewDir: G.viewDir(viewer.camera), G });
      } catch (e) { console.error("critical point pick", e); hit = null; }
    }
    if (hit) { selectCp(hit.index); return; }
    let p = null;
    try { p = ev.pick(); } catch (_) { p = null; }
    if (p && p.kind === "atom" && p.index >= 0) { setPicks(deps.pick.nextPicks(state.picks, p.index)); return; }
    clearPicks();
  }

  async function goTo(dir) {
    let ok = false;
    try { ok = await host.goToSlide(dir); } catch (_) { ok = false; }
    if (!ok) say(MESSAGES.slideHint, { kind: "info" });
    return ok;
  }
  function onKey(e) {
    if (!host || host.problem) return false;
    const a = keyAction(e, state.view);
    if (a === "spin") { if (state.handle) toggleSpin(); return state.view === "read" || !!state.handle; }
    if (a === "escape") {
      const open = state.cp != null || state.picks.length > 0;
      if (open) clearPicks();
      return open;
    }
    if (a === "next" || a === "previous") { goTo(a); return true; }
    if (a === "consume") return true;
    if (state.view === "edit" && state.handle) { markDirty(); touch(); }   // a view key of the renderer may follow
    return false;
  }

  viewer.interaction?.onPointer?.((ev) => {
    if (ev.type === "click" && ev.button === 0 && !ev.shift && !ev.ctrl && !ev.alt && !ev.meta) onClick(ev);
    return false;
  });
  deps.installOverlays?.(viewer, () => ({ handle: state.handle, labels: state.labels, picks: state.picks, measure: state.measure, cp: state.cp, measureSize: state.measureSize }), G);
  ui.setKeyHandler((e) => onKey(e));
  ui.on("open", () => { requestOpen(); });
  ui.on("example", () => { showExample(); });
  ui.on("file", ({ bytes }) => { state.fileInput = "a file was received"; openBytes(bytes); });
  ui.on("labels", () => {
    if (!state.handle) return;
    state.labels = state.labels === "off" ? "heavy" : state.labels === "heavy" ? "all" : "off";
    controls(); redraw(); touch();
  });
  ui.on("spin", () => toggleSpin());
  ui.on("spin-speed", ({ speed }) => {
    if (![5, 10, 20].includes(speed)) return;
    state.spin = { ...state.spin, speed };
    controls(); touch();
  });
  ui.on("measure-size", ({ size }) => {
    if (!["s", "m", "l"].includes(size)) return;
    state.measureSize = size;
    controls(); redraw(); touch();
  });
  ui.on("bar", ({ shown }) => {
    if (state.view !== "edit") return;          // the slide show always starts without the bar
    state.bar = shown !== false;
    controls(); touch();
  });
  ui.on("picture", (opts) => { takePicture(opts || {}); });
  ui.on("reset", () => {
    if (!state.handle) return;
    state.handle.resetView();
    fitNow();
    markDirty(); touch();
  });
  ui.on("remove", () => { remove(); });
  ui.on("diagnostics", async () => {
    let text;
    try { text = await deps.report({ host, state, version: deps.version, query: deps.query }); } catch (e) { text = `The report could not be made (${String(e?.message ?? e)}).`; }
    ui.showReport("Diagnostics", text);
  });
  ui.on("update", async () => {
    if (!deps.offline) { say("Updates are not available here.", { kind: "info" }); return; }
    say(await deps.offline.checkForUpdate(), { kind: "info" });
    info();
  });
  ui.on("menu", () => {
    info();
    try { deps.offline?.status?.().then(() => info(), () => {}); } catch (_) { /* no status */ }
  });
  ui.on("sheet-closed", () => { state.cp = null; redraw(); });
  ui.on("resize", ({ w, h, dpr } = {}) => { note("resize", { w, h, dpr }); fitNow(); });
  ui.on("lifecycle", ({ type, ...detail } = {}) => { if (type) note(type, detail); });
  ui.on("pointer-down", () => { down = true; state.spin = S.spinHold(state.spin); });
  ui.on("pointer-up", ({ dragged = false, inside = true } = {}) => {
    down = false;
    state.spin = S.spinRelease(state.spin);
    if (dragged) markDirty();
    if (inside) { touch(); return; }
    over = false;
    if (preview()) settleView(); else saveViewNow({ asShown: true });
  });
  ui.on("wheel", () => { state.spin = S.spinRelease(S.spinHold(state.spin)); markDirty(); touch(); });
  ui.on("zoom", ({ step } = {}) => {
    if (!state.handle || (step !== 1 && step !== -1)) return;
    viewer.camera.zoom(step > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    state.spin = S.spinRelease(S.spinHold(state.spin));
    markDirty();
    touch();
  });
  ui.on("enter", () => {
    if (over) return;
    over = true;
    if (preview() && !down && !busy) state.spin = S.spinRelease(state.spin);
  });
  ui.on("leave", () => { over = false; if (preview()) settleView(); else saveViewNow({ asShown: true }); });
  ui.on("blur", () => { over = false; if (preview()) settleView(); else saveViewNow({ asShown: true }); });
  ui.on("hidden", () => {
    if (state.view === "read" && state.handle) showBase();
  });
  ui.on("shown", () => {
    if (state.view === "read" && state.handle) state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
  });

  function startOffline() {
    if (swStarted || !deps.offline) return;
    swStarted = true;
    Promise.resolve().then(() => deps.offline.register()).then(() => info(), () => info());
  }

  setPhase("loading", MESSAGES.loading);
  const ready = (async () => {
    host = await deps.detectHost({
      hostInfo: !!deps.query?.hostInfo, timeoutMs: 5000,
      onWaiting: () => { if (state.phase === "loading") setPhase("waiting", MESSAGES.waiting); },
    });
    state.kind = host.kind;
    state.view = host.view === "read" ? "read" : "edit";
    note("start", { view: state.view, kind: host.kind });
    ui.setView(state.view, host.kind);
    host.onViewChanged?.((v) => {
      state.view = v === "read" ? "read" : "edit";
      note("view", { view: state.view });
      if (state.view === "read" && idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
      if (state.view === "read") state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
      ui.setView(state.view, host.kind);
      setPhase(state.phase, phaseText, state.problem);
      if (preview() && !over) settleView();
    });
    if (host.problem) {
      setPhase("problem", host.problem === "office-missing" ? MESSAGES.officeMissing : MESSAGES.officeFailed, "office");
      return;
    }
    const r = storage.readScene(host.settings);
    if (r.empty) {
      setEmpty();
      const path = host.kind === "browser" ? deps.query?.file : null;
      if (path) {
        try { await openBytes(await deps.fetchBytes(path)); } catch (_) { say("The file could not be loaded.", { kind: "error" }); }
      }
    } else if (r.error) {
      setPhase("problem", storedProblemText(r), r.error);
      info();
    } else {
      let scene = null;
      try { scene = await codec.unpackScene(r.bytes); } catch (e) { setPhase("problem", storedProblemText(e), "unreadable"); info(); }
      if (scene) {
        show(scene, r.id, { stored: true });
        restoreView();
        controls();
      }
    }
  })().catch((e) => {
    console.error("start-up failed", e);
    setPhase("problem", `The viewer could not start (${String(e?.message ?? e).slice(0, 160)}).`, "start");
  }).then(() => {
    let off = null;
    try { off = viewer.onFrame?.(() => { off?.(); startOffline(); }); } catch (_) { off = null; }
    T.setTimeout(() => { try { off?.(); } catch (_) { /* gone */ } startOffline(); }, 1500);
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
  });

  return {
    ready, state, host: () => host,
    openBytes, showExample, remove, takePicture, saveViewNow, tick, requestOpen,
  };
}
