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
export const SPIN_ON_WAIT_MS = 400;   // Spin switched on: still this long first (gives the display's frame rate), then the ease-in
export const LIFECYCLE_MAX = 30;
export const VIB_WARM_MS = 800;       // a vibration started: its first frames are not watched (the clocks still rising)
const VIB_AMPS = [0.5, 1, 2], VIB_AMP = 1;
const LOOKS = ["b", "logo", "view", "xyz", "label"], BGS = ["dark", "white"], WINDOW_SIZES = [60, 80, 100];
const TEXT_SIZES = [2, 3, 4, 6, 8, 10, 12, 14, 18, 24], TEXT_SIZE = 4, TONES = ["grey", "blue", "orange"], TONE = "grey", SAT = 30;
const satOf = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : null);
const WORD_LOOKS = ["view", "xyz", "label"];
const boxOf = (b) => (b && Number.isFinite(b.width) && Number.isFinite(b.height) && b.width > 0 && b.height > 0 ? { width: b.width, height: b.height } : null);
const labelIn = (l) => (l && typeof l === "object" && !Array.isArray(l) ? l : null);
const withText = (v) => {
  const o = { ...v, size: TEXT_SIZES.includes(v?.size) ? v.size : TEXT_SIZE, tone: TONES.includes(v?.tone) ? v.tone : TONE, sat: satOf(v?.sat) ?? SAT, box: boxOf(v?.box) };
  if (!labelIn(o.label)) delete o.label;
  return o;
};
const SMALL_BOX_PX = [120, 90];       // a box smaller than this (CSS px) cannot show the structure usefully
export const REVEAL_MS = 1000;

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
  windowOpenRefused: "The slide cannot take a file now (only in the edit view, while it is not busy): try again.",
  remove: "Remove the structure from this slide?",
  removed: "Removed — save the presentation to keep the change.",
  noShrink: "The viewer could not change the size of its box",
  noGrow: "The viewer could not give its box its size back",
  dragCorner: "Drag a corner of the viewer's box to make it larger.",
  windowFailed: "The window could not be loaded: open it again.",
  saving: "Saving in the slide…",
  saved: "Saved in this slide — save the presentation to keep it.",
  notBohrview: "This is not a Bohrrito view file.",
  newer: "This file was made by a newer Bohrrito — the viewer updates itself when it is online; open the slide once with a connection.",
  damagedFile: "This file is damaged.",
  noExample: "The example could not be loaded.",
  slideHint: "Click outside the viewer to continue the slide show.",
  rendering: "Rendering the picture…",
  labelOnly: "Place as PowerPoint text works for the Text vignette only.",
  labelNoHost: "Place as PowerPoint text needs PowerPoint (PowerPointApi 1.4).",
  labelFailed: "The text box could not be placed",
  labelPlaced: "PowerPoint text placed over the vignette (“Bohrrito label”). For a PDF or print keep it; for the talk hide it in the Selection Pane (Home ▸ Arrange ▸ Selection Pane), so a click reaches the vignette.",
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
  if (key === "v" || key === "V") return "vibration";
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
    windowSize: 80, window: "closed", windowText: "not available", labelText: "not used yet",
    vignette: { on: false, look: "b", bg: "dark", full: null, size: TEXT_SIZE, tone: TONE, sat: SAT, box: null },
    vib: { on: true, amp: VIB_AMP, now: "none", index: null, freq: null },
    timing: { marks: {}, warm: [], starts: Number.isFinite(deps.starts) ? deps.starts : null, view: null, reveal: null },
  };
  let popout = null;
  let floor = { width: 0, height: 0 };
  let lastFound = null;      // the box the last search left the shape in
  let boxUnsure = false;     // state.vignette.box is the box as it was after every size was refused: drawn, not saved
  let sceneBytes = null;            // the file of the scene shown (or kept as a vignette): handed to the window
  let sceneTitle = "";
  let heldView = null;              // {camera, view} kept aside while the slide shows the vignette
  let heldScene = null;             // the unpacked scene kept aside (null after a start as a vignette)
  let vigBusy = false;
  let host = null;
  let busy = false;                 // an open / remove / picture is running
  let savedText = "";               // the bv1.view text in the slide
  let dirty = false, down = false, saving = false, slowSave = false, idleTimer = null;
  let saveAgain = null;             // a save asked for while one was being written: null | "any" | "own"
  let changes = 0;                  // counts the user's changes (a change during a save stays a change)
  let stopTicker = null;
  let swStarted = false;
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
  function markDirty() { dirty = true; changes++; }

  for (const [k, v] of Object.entries(deps.marks || {})) if (Number.isFinite(v)) state.timing.marks[k] = round(v, 10);
  function mark(name) {
    if (state.timing.marks[name] != null) return;
    state.timing.marks[name] = round(now(), 10);
    try { globalThis.performance?.mark?.(`bohrrito:${name}`); } catch (_) { /* no marks here */ }
  }
  let warmedStyle;                  // the JSON of the style warmed last (null: the renderer's own)
  function warmUp(what, style = null) {
    if (typeof viewer?.warmUp !== "function") return;
    const key = style ? JSON.stringify(style) : null;
    if (key === warmedStyle) return;
    warmedStyle = key;
    const from = now();
    const entry = { what, from: round(from, 10), to: null, programs: null, ms: null };
    state.timing.warm.push(entry);
    let p;
    try { p = viewer.warmUp(style ? { style } : undefined); } catch (e) { entry.to = round(now(), 10); entry.error = String(e?.message ?? e).slice(0, 80); return; }
    Promise.resolve(p).then((r) => {
      entry.to = round(now(), 10);
      const n = r?.programs ?? r?.compiled ?? r?.count;
      entry.programs = Number.isFinite(n) ? n : Array.isArray(n) ? n.length : null;
      entry.ms = Number.isFinite(r?.ms) ? round(r.ms, 10) : round(entry.to - from, 10);
      if (r?.skipped) entry.skipped = String(r.skipped).slice(0, 80);          // no WebGL, a lost context …
    }, () => { entry.to = round(now(), 10); });
  }
  let canvasShown = false;
  function revealCanvas(how) {
    if (canvasShown) return;
    canvasShown = true;
    try { ui.revealCanvas?.(); } catch (_) { /* nothing hidden */ }
    state.timing.reveal = how;
    mark("canvas");
  }
  function revealWithFrame() {
    if (canvasShown) return;
    let off = null, timer = null;
    try {
      off = viewer.onFrame?.(() => {
        try { off?.(); } catch (_) { /* gone */ }
        mark("frame");
        if (timer != null) { T.clearTimeout(timer); timer = null; }
        revealCanvas("with the first frame");
      });
    } catch (_) { off = null; }
    if (typeof off !== "function") { revealCanvas("at once (no frame callback)"); return; }
    timer = T.setTimeout(() => { timer = null; revealCanvas(`after ${REVEAL_MS} ms (no frame yet)`); }, REVEAL_MS);
  }
  const backgroundOf = (scene) => {
    const b = scene?.display?.style?.background;
    return typeof b === "string" && b ? b : "#ffffff";
  };

  const say = (text, opts) => { state.message = text; ui.message(text, opts); };
  const redraw = () => { try { viewer.overlay?.requestDraw?.(); } catch (_) { /* no overlay */ } };
  const canOpen = () => !!host && !host.problem && state.view === "edit" && state.phase !== "loading" && state.phase !== "waiting";
  const canSaveView = () => !!host && host.kind === "powerpoint" && !host.problem && state.view === "edit" && state.stored
    && !!state.sceneId && (!!state.handle || (state.vignette.on && !!heldView));
  const windowAvailable = () => !!popout && !!host?.dialog?.available;

  function controls() {
    ui.setControls({
      view: state.view, kind: state.kind, hasScene: !!state.handle, canOpen: canOpen(), labels: state.labels,
      spin: spinOut(), measureSize: state.measureSize, bar: state.bar, vib: vibCtl(),
    });
    state.window = popout?.isOpen() ? "open" : "closed";
    ui.setWindow({ available: windowAvailable() && state.phase === "scene" && !!sceneBytes, open: state.window === "open", size: state.windowSize });
    const canVignette = state.vignette.on || (!!state.handle && host?.kind === "powerpoint" && windowAvailable());
    ui.setVignette({ ...state.vignette, can: state.view === "edit" && state.phase === "scene" && canVignette });
  }
  let phaseText = "";
  function setPhase(phase, text = "", problem = null) {
    state.phase = phase;
    state.problem = problem;
    phaseText = text;
    ui.setPhase(phase, { text, canOpen: canOpen(), canExample: canOpen() && phase === "empty" });
    controls();
    if (phase === "empty" || phase === "problem") revealCanvas(phase);       // the card covers the frame
  }
  function info() {
    const h = state.handle;
    let counts = null;
    if (h) { try { counts = codec.sceneStats(h.scene); } catch (_) { counts = null; } }
    ui.setInfo({
      title: h?.scene?.title || sceneTitle || "", counts, version: deps.version || null,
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
    closeWindow();
    clearPicks();
    if (state.handle) { try { state.handle.dispose(); } catch (e) { console.error("dispose", e); } }
    state.handle = null; state.sceneId = null; state.stored = false; state.verified = null;
    savedText = ""; dirty = false; baseView = null;
    sceneBytes = null; sceneTitle = ""; heldView = null; heldScene = null;
    state.vignette = { ...state.vignette, on: false, full: null };
    setSpin(S.spinState({ ...spinChoice(), on: false }));
    vibWait = 0;
    applyVib();
  }
  function fitNow() {
    const [w, h] = ui.frameSize();
    if (state.handle && w > 0 && h > 0) state.handle.fit(w, h);
  }
  function show(scene, id, { stored = false } = {}) {
    disposeScene();
    try { ui.setBackground?.(backgroundOf(scene)); } catch (_) { /* the style sheet's */ }
    state.handle = deps.applyScene(viewer, scene, { id });
    state.sceneId = id;
    sceneTitle = scene.title || "";
    state.stored = stored;
    state.verified = stored ? true : null;       // read from the slide: its length and checksum were right
    state.labels = "off";
    state.vib = { ...state.vib, on: true, amp: VIB_AMP };      // a new file plays at its own amplitude
    vibStart(SPIN_ON_WAIT_MS);
    fitNow();
    baseView = copyView(state.handle.viewState());
    setPhase("scene");
    info();
    redraw();
    revealWithFrame();
  }
  function setEmpty() {
    disposeScene();
    setPhase("empty", MESSAGES.empty);
    info();
  }

  const spinChoice = () => ({ speed: state.spin.speed, mode: state.spin.mode, span: state.spin.span });
  const spinOut = () => ({
    on: state.spin.on, speed: state.spin.speed, ...(state.spin.mode === "rock" && { mode: "rock" }), ...(state.spin.span !== (S.ROCK_DEFAULT_SPAN ?? 30) && { span: state.spin.span }),
  });
  function unrock() {
    const off = state.spin.mode === "rock" ? state.spin.off || 0 : 0;
    if (off && state.handle) { try { viewer.camera.rotateBy("y", -off); viewer.requestRender?.(); } catch (_) { /* no camera */ } }
    state.spin = { ...state.spin, off: 0, phase: 0 };
  }
  function setSpin(next) {
    state.spin = next;
    syncTicker();
  }
  function syncTicker() {
    const run = state.spin.on || (!!vibData() && state.vib.on);
    if (run && !stopTicker) stopTicker = ui.startTicker((dt) => tick(dt));
    else if (!run && stopTicker) { stopTicker(); stopTicker = null; }
  }
  function tick(dtMs) {
    if (!state.handle) return 0;
    const visible = ui.visible();
    vibStep(dtMs, visible);
    if (!movingFrames) watchFrames(dtMs, visible);
    const r = S.spinStep(state.spin, dtMs, { visible });
    state.spin = r.state;
    if (movingFrames && (r.angle || vibPlaying())) { try { viewer.markMoving?.(); } catch (_) { /* an older renderer */ } }
    if (r.angle) viewer.camera.rotateBy("y", r.angle);
    return r.angle;
  }
  function watchFrames(dtMs, visible) {
    if (!(dtMs > 0) || dtMs >= STALL_MS || !visible || (!state.spin.on && !(vibData() && state.vib.on))) { intervals = []; return; }
    const turning = S.spinTurning(state.spin, { visible }), shaking = vibPlaying();
    if (!turning && !shaking) {
      intervals = [];
      if (!state.spin.held) {             // a drag draws its own frames: not the display's rate
        idleIntervals.push(dtMs);
        if (idleIntervals.length > FRAME_WINDOW / 2) idleIntervals.splice(0, idleIntervals.length - FRAME_WINDOW / 2);
      }
      return;
    }
    if ((turning && state.spin.ramp > 0) || (shaking && vibWarm > 0) || idleIntervals.length < BASE_SAMPLES) return;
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
    note("spin-quality", { frames: "moving", by: turning && shaking ? "rotation+vibration" : shaking ? "vibration" : "rotation", slow: list.filter((x) => x > slowMs).length, of: list.length, baseMs: round(baseMs, 10), slowMs, supersample: ss });
    intervals = [];
  }
  function toggleSpin() {
    if (!state.handle) return;
    if (state.spin.on) unrock();
    if (state.spin.on && state.view === "edit") markDirty();
    const next = S.spinState({ ...spinChoice(), on: !state.spin.on });
    setSpin(next.on ? S.spinDelay(next, SPIN_ON_WAIT_MS) : next);   // switched on: a short wait (the display's rate), then it eases in
    controls();
    touch();
  }

  let vibWait = 0;                  // ms still at rest before it plays (a restore, the slide show's next visit, Play)
  let vibWarm = 0;                  // ms of playing left whose frame intervals are not watched
  let vibPose = "";                 // what the handle was given last: "" (nothing yet / a new handle), "rest/1", "play/2"…
  let vibStill = false;             // a picture is being rendered: at rest
  const vibData = () => state.handle?.vibration ?? null;
  const vibChoice = () => ({ ...(state.vib.on === false && { on: false }), ...(state.vib.amp !== VIB_AMP && { amp: state.vib.amp }) });
  const vibPlaying = () => !!vibData() && state.vib.on && !(vibWait > 0) && !vibStill && ui.visible();
  function vibCtl() {
    const v = vibData();
    return v ? { on: state.vib.on, amp: state.vib.amp, freq: v.freq, index: v.index ?? null, irrep: v.irrep ?? null, ir: Number.isFinite(v.ir) ? v.ir : null } : null;
  }
  function applyVib() {
    const v = vibData(), playing = vibPlaying();
    const now = !v ? "none" : vibStill ? "picture" : !state.vib.on ? "paused" : !ui.visible() ? "hidden" : vibWait > 0 ? "waiting" : "playing";
    const index = v?.index ?? null, freq = Number.isFinite(v?.freq) ? v.freq : null;
    if (now !== state.vib.now || index !== state.vib.index || freq !== state.vib.freq) state.vib = { ...state.vib, now, index, freq };
    if (!v) { vibPose = ""; return; }
    const pose = `${playing ? "play" : "rest"}/${state.vib.amp}`;
    if (pose === vibPose) return;
    if (playing && !vibPose.startsWith("play")) vibWarm = VIB_WARM_MS;
    vibPose = pose;
    try { state.handle.vibrate({ amp: state.vib.amp, playing }); } catch (e) { console.error("vibration", e); }
  }
  function vibStart(waitMs) {
    vibPose = ""; vibWarm = 0;
    vibWait = state.vib.on ? waitMs : 0;
    syncTicker();
    applyVib();
  }
  function vibDelay(ms) {
    if (vibData() && state.vib.on) vibWait = Math.max(vibWait, ms);
    applyVib();
  }
  function vibStep(dtMs, visible) {
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 500) : 0;
    if (vibWait > 0) { if (visible && state.vib.on) vibWait = Math.max(0, vibWait - dt); } else if (vibWarm > 0 && vibPlaying()) vibWarm = Math.max(0, vibWarm - dt);
    applyVib();
  }
  function setVibOn(on) {
    if (!vibData() || !!on === state.vib.on) return;
    state.vib = { ...state.vib, on: !!on };
    vibWait = on ? SPIN_ON_WAIT_MS : 0;                // played: a short wait (the display's rate), then from rest
    if (state.view === "edit") markDirty();
    syncTicker();
    applyVib();
    controls();
    touch();
  }

  const copyView = (vs) => (vs ? JSON.parse(JSON.stringify({ camera: vs.camera, view: vs.view })) : null);
  const rotationOf = () => { try { return viewer.camera.getState().rotation.map((x) => round(x, 1e5)); } catch (_) { return null; } };
  function showBase() {
    if (!state.handle || !baseView) return false;
    state.handle.setView(baseView.camera, baseView.view);
    fitNow();
    state.spin = { ...state.spin, off: 0, phase: 0 };          // the camera is the centre of a rock again
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    redraw();
    return true;
  }
  function cameraNow() {
    if (!state.handle) return heldView;
    const off = state.spin.mode === "rock" ? state.spin.off || 0 : 0;
    if (off) { try { viewer.camera.rotateBy("y", -off); } catch (_) { /* no camera */ } }
    try { const vs = state.handle.viewState(); return { camera: vs.camera, view: vs.view }; } finally {
      if (off) { try { viewer.camera.rotateBy("y", off); } catch (_) { /* no camera */ } }
    }
  }
  function currentView() {
    const cv = cameraNow();
    return {
      scene: state.sceneId, camera: cv.camera, view: cv.view, labels: state.labels, spin: spinOut(),
      measureSize: state.measureSize, bar: state.bar, windowSize: state.windowSize, vib: vibChoice(),
      vignette: {
        on: state.vignette.on, look: state.vignette.look, bg: state.vignette.bg, full: state.vignette.full, size: state.vignette.size, tone: state.vignette.tone, sat: state.vignette.sat,
        ...(state.vignette.box && !boxUnsure && { box: state.vignette.box }),
        ...(state.vignette.label && { label: state.vignette.label }),
      },
    };
  }
  async function saveViewNow({ own = false } = {}) {
    if (idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
    if (saving) { if (saveAgain !== "own") saveAgain = own ? "own" : "any"; return false; }
    if (!canSaveView() || down || busy || (vigBusy && !own)) return false;
    const view = currentView();
    const text = deps.viewText(view);
    if (!text || text === savedText) { dirty = false; return false; }
    if (state.spin.on && !dirty && savedText && withoutRotation(text) === withoutRotation(savedText)) return false;
    saving = true;
    const gen = changes;
    let r;
    try { r = await storage.writeView(host.settings, view); } catch (e) { r = { ok: false, error: String(e?.message ?? e), ms: 0 }; }
    saving = false;
    let ok = false;
    if (r.ok) {
      savedText = text; slowSave = r.ms > SLOW_SAVE_MS; baseView = copyView(view);
      if (changes === gen) dirty = false;          // a change during the write stays one
      ok = true;
    } else say(`PowerPoint did not keep the view (${r.error}).`, { kind: "error" });
    if (saveAgain) {
      const again = saveAgain === "own";
      saveAgain = null;
      if (dirty) ok = (await saveViewNow({ own: again })) || ok;
    }
    return ok;
  }
  function touch() {
    if (idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
    if (!canSaveView() || slowSave) return;
    idleTimer = T.setTimeout(() => { idleTimer = null; saveViewNow(); }, IDLE_SAVE_MS);
  }
  function restoreView() {
    const v = canRead() ? storage.readView(host.settings, state.sceneId) : null;
    if (!v) return false;
    state.handle.setView(v.camera, v.view);
    state.labels = v.labels;
    state.measureSize = v.measureSize || "m";
    state.bar = v.bar !== false;
    state.windowSize = WINDOW_SIZES.includes(v.windowSize) ? v.windowSize : 80;
    if (v.vignette) state.vignette = withText({ ...v.vignette, on: false, full: null, box: null });
    state.vib = { ...state.vib, ...vibSaved(v.vib) };
    setSpin(S.spinState(v.spin));
    vibStart(S.SPIN_START_MS);
    fitNow();
    savedText = deps.viewText(currentView());
    baseView = copyView(state.handle.viewState());
    state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
    note("view-restored", { rotation: rotationOf() });
    let off = null;
    try { off = viewer.onFrame?.(() => { try { off?.(); } catch (_) { /* gone */ } note("first-frame", { rotation: rotationOf() }); }); } catch (_) { off = null; }
    return true;
  }
  const canRead = () => !!host && !host.problem && !!host.settings;
  const vibSaved = (o) => ({ on: o?.on !== false, amp: VIB_AMPS.includes(o?.amp) ? o.amp : VIB_AMP });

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
      sceneBytes = bytes;
      controls();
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

  async function openFromWindow(input) {
    if (busy || vigBusy || !canOpen() || state.phase !== "scene") return { ok: false, text: MESSAGES.windowOpenRefused };
    busy = true;
    let ok = false, text = "";
    try {
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      let scene;
      try { scene = await codec.unpackScene(bytes); } catch (e) { return { ok: false, text: openErrorText(e, bytes.length, codec.LIMITS?.maxFileBytes) }; }
      const id = storage.newId();
      const before = { id: state.sceneId, scene: state.handle?.scene ?? heldScene, view: cameraNow(), heldView, heldScene, baseView, vib: state.vib };
      clearPicks();
      if (state.handle) { try { state.handle.dispose(); } catch (e) { console.error("dispose", e); } }
      state.handle = null;
      setSpin(S.spinState({ ...spinChoice(), on: false }));
      state.vib = { ...state.vib, on: true, amp: VIB_AMP };      // a new file plays at its own amplitude
      const place = (sc, sid) => {
        if (state.vignette.on) {
          const h = deps.applyScene(viewer, sc, { id: sid });
          const v = copyView(h.viewState());
          try { h.dispose(); } catch (e) { console.error("dispose", e); }
          return v;
        }
        state.handle = deps.applyScene(viewer, sc, { id: sid });
        fitNow();
        return copyView(state.handle.viewState());
      };
      try {
        const v = place(scene, id);
        if (state.vignette.on) { heldView = v; heldScene = scene; } else { heldView = null; heldScene = null; }
        baseView = copyView(v);
        vibStart(SPIN_ON_WAIT_MS);
      } catch (e) {
        console.error("open from the window", e);
        if (state.handle) { try { state.handle.dispose(); } catch (_) { /* gone */ } state.handle = null; }
        if (!state.vignette.on && before.scene) {
          try {
            state.handle = deps.applyScene(viewer, before.scene, { id: before.id });
            if (before.view) state.handle.setView(before.view.camera, before.view.view);
            fitNow();
          } catch (e2) { console.error("restore", e2); state.handle = null; }
        }
        heldView = before.heldView; heldScene = before.heldScene; baseView = before.baseView;
        state.vib = before.vib;
        vibStart(SPIN_ON_WAIT_MS);
        redraw(); info(); controls();
        return { ok: false, text: `The structure could not be shown (${String(e?.message ?? e).slice(0, 160)}).` };
      }
      state.sceneId = id; state.stored = false; state.verified = null;
      savedText = ""; dirty = false;
      sceneBytes = bytes; sceneTitle = scene.title || "";
      state.labels = "off";
      note("window", { what: "file opened there" });
      redraw();
      info();
      controls();
      if (host.kind !== "powerpoint") { ok = true; return { ok, text: "" }; }
      let r;
      try { r = await storage.writeScene(host.settings, bytes, { title: scene.title || "", id }); } catch (e) { r = { ok: false, error: String(e?.message ?? e) }; }
      if (r.ok) {
        state.stored = true;
        state.verified = r.verified;
        ok = true; text = MESSAGES.saved;
      } else {
        text = `PowerPoint did not keep the data (${r.error}): the structure is shown but not saved in the slide`;
        say(text, { kind: "error", sticky: true });
        ok = true;
      }
      info();
      controls();
      return { ok, text, warn: !r.ok };
    } finally {
      busy = false;
      if (ok && state.stored && state.vignette.on) { markDirty(); saveViewNow({ own: true }).catch(() => { /* said */ }); }
    }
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
    if (busy || !state.handle) return false;      // a file from the window came meanwhile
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
    vibStill = true;                              // the structure at rest in the picture
    applyVib();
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
      vibStill = false;
      applyVib();
      busy = false;
    }
  }

  function windowMeta() {
    const cv = cameraNow();
    return {
      mode: state.view, title: sceneTitle, camera: cv?.camera ?? null, view: cv?.view ?? null, labels: state.labels,
      spin: spinOut(), measureSize: state.measureSize, picks: [...state.picks], cp: state.cp, bar: state.bar,
      vib: { on: state.vib.on, amp: state.vib.amp }, frames: movingFrames ? "moving" : "still",
      vignette: { on: state.vignette.on, look: state.vignette.look, bg: state.vignette.bg, size: state.vignette.size, tone: state.vignette.tone, sat: state.vignette.sat, ...(state.vignette.label && { label: state.vignette.label }) },
    };
  }
  async function openWindow() {
    if (!windowAvailable() || state.phase !== "scene" || !sceneBytes || !cameraNow()) return { ok: false };
    if (popout.isOpen()) return { ok: false, code: "open" };     // one window: a second click brings nothing new
    note("window", { what: "open" });
    const r = await popout.open({ bytes: sceneBytes, meta: windowMeta(), size: state.windowSize });
    if (!r.ok && r.code !== "open" && r.text) say(r.text, { kind: "error" });
    controls();
    return r;
  }
  function closeWindow() {
    if (popout?.isOpen()) { popout.close(); note("window", { what: "closed by the viewer" }); }
  }
  const windowEvents = {
    onLoaded: () => { note("window", { what: "shown" }); controls(); },
    onClosed: (why) => {
      note("window", { what: `closed (${why})` });
      controls();
      if (why === "failed") say(MESSAGES.windowFailed, { kind: "error" });
    },
    onKey: (dir) => { controls(); if (state.view === "read") goTo(dir); },
    onProblem: (text) => { note("window", { what: "problem" }); controls(); say(text, { kind: "error" }); },
    onFile: (bytes) => openFromWindow(bytes),
    onVignette: ({ action, look, bg, size, tone, sat, label } = {}) => {
      if (state.view !== "edit") return;
      if (action === "place-text") { placeLabelText(); return; }
      if ((busy || vigBusy) && action !== "set") return;      // a file from the window is being opened: the window stays
      if (action === "off") { closeWindow(); setVignette(false); } else if (action === "on") setVignette(true); else setVignetteLook({ look, bg, size, tone, sat, label });
    },
  };

  function hideScene() {
    clearPicks();
    if (stopTicker) { stopTicker(); stopTicker = null; }
    if (state.handle) { try { state.handle.dispose(); } catch (e) { console.error("dispose", e); } }
    state.handle = null;
    applyVib();
    redraw();
  }
  function showHeld(scene) {
    state.handle = deps.applyScene(viewer, scene, { id: state.sceneId });
    if (heldView) state.handle.setView(heldView.camera, heldView.view);
    fitNow();
    baseView = copyView(state.handle.viewState());
    heldView = null; heldScene = null;
    setSpin(S.spinState({ ...spinChoice(), on: state.spin.on }));
    state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
    vibStart(S.SPIN_START_MS);
    try { viewer.requestRender?.(); } catch (_) { /* no viewer */ }
    redraw();
  }
  const vignettePt = Number.isFinite(deps.vignettePt) && deps.vignettePt > 0 ? deps.vignettePt : 36;
  const vigSize = (look, size = state.vignette.size, label = state.vignette.label) => {
    const s = typeof deps.vignetteSize === "function" ? deps.vignetteSize(look, vignettePt, { size, ...(look === "label" && { label, title: sceneTitle }) }) : null;
    return s && s.width > 0 && s.height > 0 ? { width: s.width, height: s.height } : { width: vignettePt, height: vignettePt };
  };
  const vigSizes = () => {
    const words = typeof deps.vignetteWordSizes === "function" ? deps.vignetteWordSizes(vignettePt) : [];
    const label = state.vignette.label ? [vigSize("label")] : [];
    return [...LOOKS.filter((l) => l !== "label").map((l) => vigSize(l)), ...label, ...words, ...(state.vignette.box ? [state.vignette.box] : []), ...(lastFound ? [lastFound] : [])];
  };
  let resizeChain = Promise.resolve();
  const queued = (fn) => { const p = resizeChain.then(fn, fn); resizeChain = p.catch(() => {}); return p; };
  const MAX_PROBES = 16;
  async function shrinkWord(z, opts = {}) {
    const { live = () => true, ...hostOpts } = opts;
    const call = async (t, extra = {}) => {
      try { return await host.resizeOwnShape(t, { ...hostOpts, ...extra }); } catch (e) { return { ok: false, reason: String(e?.message ?? e) }; }
    };
    const word = WORD_LOOKS.includes(state.vignette.look);
    const first = word ? { width: Math.max(z.width, floor.width), height: Math.max(z.height, floor.height) } : z;
    let r = await call(first);
    if (r?.ok || !r?.refused || !r.before || !word || !live()) return r;
    const b = r.before, up = (x) => Math.ceil(x * 100) / 100;
    const known = [...(hostOpts.expect ?? vigSizes()), b];
    let best = null, probes = 0;
    const w = Math.max(b.width, z.width);
    let h = Math.max(b.height, z.height);
    search: for (const side of ["height", "width"]) {
      let lo = z[side], hi = side === "height" ? h : w, own = true;
      while (hi - lo > 0.5) {
        if (!live() || probes >= MAX_PROBES) break search;
        probes++;
        const m = own ? lo : up((lo + hi) / 2);
        own = false;
        const q = await call(side === "height" ? { width: w, height: m } : { width: m, height: h }, { quiet: true, expect: [...known, ...(best ? [best.after] : [])] });
        if (q?.ok) { best = q; hi = m; } else if (q?.refused) lo = m; else break search;      // not a refused size: stop
      }
      if (side === "height") h = hi;
    }
    const pt1 = (x) => Math.round(x * 10) / 10;
    host.noteOwnShape?.(best
      ? `PowerPoint refused ${pt1(z.width)} × ${pt1(z.height)} pt; its smallest box found: ${pt1(best.after.width)} × ${pt1(best.after.height)} pt (${probes} tries)`
      : `PowerPoint refused ${pt1(z.width)} × ${pt1(z.height)} pt and every smaller box tried (${probes} tries): kept ${pt1(b.width)} × ${pt1(b.height)} pt`);
    if (!best) return { ...r, unsure: true };
    const a = best.after;
    floor = { width: a.width - z.width > 0.5 ? Math.max(floor.width, a.width) : floor.width, height: a.height - z.height > 0.5 ? Math.max(floor.height, a.height) : floor.height };
    lastFound = { width: a.width, height: a.height };
    return { ...best, before: b };
  }
  function keepBox(z, r, { failed = true } = {}) {
    if (!r?.ok && !r?.refused) return false;                 // not resized and not refused: the shape is as it was
    const b = r?.ok ? r.after : (failed && r?.refused ? r.before : null);
    const kept = WORD_LOOKS.includes(state.vignette.look) && b && b.width > 0 && b.height > 0
      && b.width >= z.width - 0.05 && b.height >= z.height - 0.05 && (b.width - z.width > 0.3 || b.height - z.height > 0.3)
      ? { width: Math.round(b.width * 100) / 100, height: Math.round(b.height * 100) / 100 } : null;
    const was = state.vignette.box;
    const unsure = !!kept && !r?.ok && !!r?.unsure;
    const same = (x, y) => (x?.width ?? 0) === (y?.width ?? 0) && (x?.height ?? 0) === (y?.height ?? 0);
    const savedBefore = boxUnsure ? null : was, savedNow = unsure ? null : kept;
    if (same(was, kept) && unsure === boxUnsure) return false;
    boxUnsure = unsure;
    state.vignette = { ...state.vignette, box: kept };
    controls();
    popout?.sendVignette?.(state.vignette);
    if (state.view === "edit" && !same(savedBefore, savedNow)) { markDirty(); saveViewNow(); }
    return true;
  }
  async function setVignette(on) {
    if (vigBusy || busy || !host || state.view !== "edit" || state.phase !== "scene") return false;
    if (!!on === state.vignette.on) return false;
    vigBusy = true;
    try {
      closeWindow();
      if (on) {
        if (!state.handle) return false;
        heldView = state.spin.on && !dirty && baseView ? copyView(baseView) : cameraNow();
        heldScene = state.handle.scene;
        hideScene();
        state.vignette = { ...state.vignette, on: true, full: null };
        controls();
        let r = { ok: false, reason: "not in PowerPoint" };
        if (host.kind === "powerpoint") {
          const z = vigSize(state.vignette.look);
          const seq = ++lookSeq;
          r = await queued(() => shrinkWord(z, { live: () => seq === lookSeq && state.vignette.on }));
          if (!r.ok) say(`${MESSAGES.noShrink} (${r.reason}): the vignette fills the box as it is.`, { kind: "info" });
          if (r.ok && seq === lookSeq) keepBox(z, r, { failed: false });
        }
        const before = r.ok || r.before ? r.before : null;
        if (before && before.width > 0 && before.height > 0) state.vignette = { ...state.vignette, full: { width: before.width, height: before.height } };
        note("vignette", { on: true, resized: !!r.ok });
      } else {
        const full = state.vignette.full;
        let scene = heldScene;
        if (!scene) {
          try { scene = await codec.unpackScene(sceneBytes); } catch (e) { say(storedProblemText(e), { kind: "error", sticky: true }); return false; }
        }
        let resized = false;
        if (full && host.kind === "powerpoint") {
          let r;
          ++lookSeq;                                        // a search still running stops
          try { r = await queued(() => host.resizeOwnShape(full, { expect: vigSizes() })); } catch (e) { r = { ok: false, reason: String(e?.message ?? e) }; }
          resized = !!r.ok;
          if (!r.ok) say(`${MESSAGES.noGrow} (${r.reason}): drag its corner to make it larger.`, { kind: "info" });
        } else if (host.kind === "powerpoint") {
          const [w, h] = ui.frameSize();
          if (w < SMALL_BOX_PX[0] || h < SMALL_BOX_PX[1]) say(MESSAGES.dragCorner, { kind: "info" });
        }
        state.vignette = { ...state.vignette, on: false, full: null, box: null };
        boxUnsure = false;
        showHeld(scene);
        note("vignette", { on: false, resized });
      }
      controls();
      info();
      markDirty();
      await saveViewNow({ own: true });
      return true;
    } finally { vigBusy = false; }
  }
  let lookSeq = 0;
  function readyLabel(raw) {
    const L = deps.label?.clean ? deps.label.clean(raw) : labelIn(raw);
    if (!L) return null;
    if (!L.box && deps.label?.measure) {
      let box = null;
      try { box = deps.label.measure(L, { title: sceneTitle }); } catch (e) { console.error("label measure", e); box = null; }
      if (box) return deps.label.clean ? deps.label.clean({ ...L, box }) || L : { ...L, box };
    }
    return L;
  }
  function setVignetteLook({ look, bg, size, tone, sat, label } = {}) {
    const next = {
      ...state.vignette, look: LOOKS.includes(look) ? look : state.vignette.look, bg: BGS.includes(bg) ? bg : state.vignette.bg,
      size: TEXT_SIZES.includes(size) ? size : state.vignette.size, tone: TONES.includes(tone) ? tone : state.vignette.tone,
      sat: satOf(sat) ?? state.vignette.sat,
    };
    if (labelIn(label)) next.label = readyLabel(label) ?? state.vignette.label;
    else if (next.look === "label" && !next.label) next.label = readyLabel({ text: sceneTitle || "View" });
    if (next.label == null) delete next.label;
    if (!WORD_LOOKS.includes(next.look)) next.box = null;          // B and the logo fill their square
    const sameLabel = JSON.stringify(next.label ?? null) === JSON.stringify(state.vignette.label ?? null);
    if (sameLabel && ["look", "bg", "size", "tone", "sat"].every((k) => next[k] === state.vignette[k])) return;
    const was = vigSize(state.vignette.look, state.vignette.size, state.vignette.label);
    const expect = vigSizes();
    state.vignette = next;
    controls();
    popout?.sendVignette?.(state.vignette);
    if (state.view === "edit") { markDirty(); saveViewNow(); }
    const a = was, z = vigSize(next.look, next.size, next.label);
    if (state.view === "edit" && next.on && host?.kind === "powerpoint" && (a.width !== z.width || a.height !== z.height)) {
      const seq = ++lookSeq;
      const live = () => seq === lookSeq && state.vignette.on;
      queued(() => (live() ? shrinkWord(z, { expect: [...expect, ...vigSizes()], live }) : null)).then((r) => {
        if (!r || !live()) return;                                    // a later choice is on its way
        keepBox(z, r);
        if (r && !r.ok && !(r.refused && WORD_LOOKS.includes(state.vignette.look))) say(`${MESSAGES.noShrink} (${r.reason}): the vignette fills the box as it is.`, { kind: "info" });
      }).catch(() => { /* a message is enough */ });
    }
  }
  function startAsVignette(r, v) {
    state.sceneId = r.id; state.stored = true; state.verified = true;
    sceneBytes = r.bytes; sceneTitle = r.title || "";
    heldView = { camera: v.camera, view: v.view }; heldScene = null;
    state.labels = v.labels; state.measureSize = v.measureSize || "m"; state.bar = v.bar !== false;
    state.windowSize = WINDOW_SIZES.includes(v.windowSize) ? v.windowSize : 80;
    state.spin = S.spinState(v.spin);
    state.vib = { ...state.vib, ...vibSaved(v.vib) };
    state.vignette = withText({ ...v.vignette, on: true });
    savedText = deps.viewText(currentView());
    note("view-restored", { vignette: true });
    setPhase("scene");
    revealCanvas("vignette");                  // the vignette covers the frame
    info();
    fitWordBox();
  }
  function fitWordBox() {
    if (state.view !== "edit" || !state.vignette.on || !WORD_LOOKS.includes(state.vignette.look) || host?.kind !== "powerpoint") return;
    if (state.vignette.box && !boxUnsure) { note("vignette", { fit: "kept (PowerPoint's smallest box)" }); return; }
    const z = vigSize(state.vignette.look);
    const seq = ++lookSeq;
    const live = () => seq === lookSeq && state.vignette.on;
    queued(() => (live() ? shrinkWord(z, { expect: vigSizes(), strict: true, live }) : null))
      .then((r) => {
        if (!r) return;
        note("vignette", { fit: r?.ok ? (r.unchanged ? "kept" : "resized") : `not resized (${r?.reason ?? "?"})` });
        if (live()) keepBox(z, r);
      })
      .catch(() => { /* the box stays */ });
  }

  async function placeLabelText() {
    const done = (ok, text, kind = ok ? "info" : "error") => { state.labelText = text; say(text, { kind }); return { ok, text }; };
    if (state.view !== "edit" || state.vignette.look !== "label" || !state.vignette.label) return done(false, MESSAGES.labelOnly);
    if (host?.kind !== "powerpoint" || typeof host.placeLabelText !== "function" || typeof deps.label?.native !== "function") return done(false, MESSAGES.labelNoHost);
    const spec = deps.label.native(state.vignette.label, { title: sceneTitle, bg: state.vignette.bg });
    let r;
    try { r = await queued(() => host.placeLabelText(spec)); } catch (e) { r = { ok: false, reason: String(e?.message ?? e) }; }
    note("vignette", { placeText: r?.ok ? "placed" : `failed (${r?.reason ?? "?"})` });
    if (!r?.ok) return done(false, `${MESSAGES.labelFailed} (${r?.reason ?? "no answer"}).`);
    const lacks = r.missing?.length ? ` This PowerPoint cannot set ${r.missing.join(", ")} by the add-in: set ${r.missing.length > 1 ? "them" : "it"} in PowerPoint.` : "";
    return done(true, `${MESSAGES.labelPlaced}${lacks}`, "info");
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
    const pos = state.handle.vibration ? state.handle.scene.structure.pos : viewer.getDisplayedPositions();
    state.measure = deps.measureLabel(list, pos, state.handle.names);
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
    if (a === "vibration") { if (vibData()) setVibOn(!state.vib.on); return state.view === "read" || !!vibData(); }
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
  ui.on("spin-mode", ({ mode } = {}) => {
    if (!["turn", "rock"].includes(mode) || mode === state.spin.mode) return;
    state.spin = { ...state.spin, mode, phase: 0, off: 0 };
    if (state.view === "edit") markDirty();
    controls(); touch();
  });
  ui.on("spin-span", ({ span } = {}) => {
    if (![15, 30, 45, 60].includes(span) || span === state.spin.span) return;
    const off = state.spin.mode === "rock" && state.spin.off ? state.spin.off * (span / state.spin.span) : 0;
    if (state.spin.mode === "rock" && state.handle && off !== (state.spin.off || 0)) { try { viewer.camera.rotateBy("y", off - state.spin.off); } catch (_) { /* no camera */ } }
    state.spin = { ...state.spin, span, off };
    if (state.view === "edit") markDirty();
    controls(); touch();
  });
  ui.on("vibration", ({ on } = {}) => { setVibOn(on !== false); });
  ui.on("vibration-amp", ({ amp } = {}) => {
    if (!VIB_AMPS.includes(amp) || amp === state.vib.amp) return;
    state.vib = { ...state.vib, amp };
    if (state.view === "edit") markDirty();
    applyVib();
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
    state.spin = { ...state.spin, off: 0, phase: 0 };          // a rock swings about the reset view
    markDirty(); touch();
  });
  ui.on("remove", () => { remove(); });
  ui.on("copy-xyz", async () => {
    const st = state.handle?.scene?.structure;
    if (!st || typeof deps.xyzText !== "function") return;
    const text = deps.xyzText(st, { comment: sceneTitle });
    let ok = false;
    try { ok = (await deps.copyText?.(text)) === true; } catch (_) { ok = false; }
    if (ok) say(`XYZ coordinates copied (${st.n} atom${st.n === 1 ? "" : "s"}).`, { kind: "info" });
    else ui.showReport("XYZ coordinates", text);       // no clipboard here: the text to copy (Copy, or Ctrl+C)
  });
  ui.on("diagnostics", async () => {
    state.windowText = popout ? popout.info() : `not available (${host?.dialog?.reason ?? "no dialog API"})`;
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
  ui.on("window", () => { openWindow(); });
  ui.on("window-size", ({ size } = {}) => {
    if (!WINDOW_SIZES.includes(size) || size === state.windowSize) return;
    state.windowSize = size;
    controls(); touch();
  });
  ui.on("vignette", ({ on } = {}) => { setVignette(on !== false); });
  ui.on("vignette-look", ({ look, bg, size, tone, sat, label } = {}) => { setVignetteLook({ look, bg, size, tone, sat, label }); });
  ui.on("label-place", () => { placeLabelText(); });
  ui.on("vignette-click", () => {
    if (!windowAvailable() && state.view === "edit" && state.vignette.on) { setVignette(false); return; }
    openWindow();
  });
  ui.on("resize", ({ w, h, dpr } = {}) => { note("resize", { w, h, dpr }); fitNow(); });
  ui.on("lifecycle", ({ type, ...detail } = {}) => { if (type) note(type, detail); });
  ui.on("pointer-down", () => { down = true; state.spin = S.spinHold(state.spin); });
  ui.on("pointer-up", ({ dragged = false, inside = true } = {}) => {
    down = false;
    state.spin = S.spinRelease(state.spin);
    if (dragged) markDirty();
    if (inside) touch(); else saveViewNow();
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
  ui.on("leave", () => { saveViewNow(); });
  ui.on("blur", () => { saveViewNow(); });
  ui.on("hidden", () => {
    applyVib();                               // not visible: the vibration at rest
    if (state.view === "read" && state.handle) showBase();
  });
  ui.on("shown", () => {
    if (state.view === "read" && state.handle) state.spin = S.spinDelay(state.spin, S.SPIN_START_MS);
    vibDelay(state.view === "read" ? S.SPIN_START_MS : SPIN_ON_WAIT_MS);
  });

  function startOffline() {
    if (swStarted || !deps.offline) return;
    swStarted = true;
    Promise.resolve().then(() => deps.offline.register()).then(() => info(), () => info());
  }

  setPhase("loading", MESSAGES.loading);
  const ready = (async () => {
    const asked = deps.detectHost({
      hostInfo: !!deps.query?.hostInfo, timeoutMs: 5000,
      onWaiting: () => { if (state.phase === "loading") setPhase("waiting", MESSAGES.waiting); },
    });
    warmUp("start");
    host = await asked;
    mark("office");
    state.kind = host.kind;
    state.view = host.view === "read" ? "read" : "edit";
    try { popout = deps.popout && !host.problem ? deps.popout(host, windowEvents) : null; } catch (e) { console.error("popout", e); popout = null; }
    state.windowText = popout ? "not opened yet" : `not available (${host.dialog?.reason ?? "no dialog API"})`;
    note("start", { view: state.view, kind: host.kind });
    ui.setView(state.view, host.kind);
    try {
      host.viewKnown?.then?.((k) => {
        mark("view");
        state.timing.view = `${k?.view ?? "?"} (${k?.source ?? "?"})`;
        if (host.kind === "powerpoint") note("view-known", { view: k?.view, from: k?.source });
      }, () => {});
    } catch (_) { /* display only */ }
    host.onViewChanged?.((v) => {
      state.view = v === "read" ? "read" : "edit";
      note("view", { view: state.view });
      if (state.view === "read" && idleTimer != null) { T.clearTimeout(idleTimer); idleTimer = null; }
      if (state.view === "read") { state.spin = S.spinDelay(state.spin, S.SPIN_START_MS); vibDelay(S.SPIN_START_MS); }
      closeWindow();
      ui.setView(state.view, host.kind);
      setPhase(state.phase, phaseText, state.problem);
      fitWordBox();
    });
    if (host.problem) {
      setPhase("problem", host.problem === "office-missing" ? MESSAGES.officeMissing : MESSAGES.officeFailed, "office");
      return;
    }
    const r = storage.readScene(host.settings);
    mark("settings");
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
      const saved = canRead() ? storage.readView(host.settings, r.id) : null;
      if (saved?.vignette?.on) startAsVignette(r, saved);
      else {
        let scene = null;
        try { scene = await codec.unpackScene(r.bytes); } catch (e) { setPhase("problem", storedProblemText(e), "unreadable"); info(); }
        if (scene) {
          mark("unpacked");
          const style = scene.display?.style;
          if (style && typeof style === "object") warmUp("scene", style);
          show(scene, r.id, { stored: true });
          sceneBytes = r.bytes;
          restoreView();
          controls();
          mark("applied");
        }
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
    openWindow, closeWindow, setVignette, setVignetteLook, placeLabelText,
  };
}
