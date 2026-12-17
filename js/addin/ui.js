export const SPIN_RESUME_MS = 1500;
export const SPIN_START_MS = 1000;
export const SPIN_RAMP_MS = 800;
export const SPIN_SPEEDS = Object.freeze([5, 10, 20]);
export const SPIN_DEFAULT_SPEED = 10;
export const SPIN_MODES = Object.freeze(["turn", "rock"]);
export const ROCK_SPANS = Object.freeze([15, 30, 45, 60]);
export const ROCK_DEFAULT_SPAN = 30;
export const SPIN_MAX_STEP_MS = 500;
export const VIB_AMPS = Object.freeze([0.5, 1, 2]);
export const VIB_DEFAULT_AMP = 1;
export const FADE_NEAR_PX = 40;      // closer than this: fully visible
export const FADE_FAR_PX = 160;      // farther than this: invisible
export const ZOOM_REPEAT_DELAY_MS = 400;   // a + / − button held down: the first repeat after this
export const ZOOM_REPEAT_MS = 90;          // then one step every
export const POPOUT_HIT_PX = Object.freeze([44, 40]);
export const VIGNETTE_MENU_PX = Object.freeze([120, 90]);
export const LOADING_CARD_MS = 1500;

export function colourOrNull(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(t)) return t;
  if (/^(?:rgba?|hsla?)\([0-9.,%\s/+-]{1,80}\)$/.test(t)) return t;
  if (/^[a-zA-Z]{3,30}$/.test(t)) return t;
  return null;
}

export function fadeOpacity(d) {
  if (!Number.isFinite(d)) return 0;
  if (d <= FADE_NEAR_PX) return 1;
  if (d >= FADE_FAR_PX) return 0;
  return 1 - (d - FADE_NEAR_PX) / (FADE_FAR_PX - FADE_NEAR_PX);
}

export function spinState({ on = false, speed = SPIN_DEFAULT_SPEED, mode = "turn", span = ROCK_DEFAULT_SPAN } = {}) {
  return {
    on: on === true, speed: SPIN_SPEEDS.includes(speed) ? speed : SPIN_DEFAULT_SPEED, mode: SPIN_MODES.includes(mode) ? mode : "turn",
    span: ROCK_SPANS.includes(span) ? span : ROCK_DEFAULT_SPAN, held: false, wait: 0, ramp: 0, phase: 0, off: 0,
  };
}

export function spinTurning(state, { visible = true } = {}) {
  return !!state && state.on === true && !!visible && !state.held && !(state.wait > 0);
}

export function spinStep(state, dtMs, { visible = true } = {}) {
  const s = state || spinState();
  let dt = Number.isFinite(dtMs) ? Math.min(dtMs, SPIN_MAX_STEP_MS) : 0;
  if (!s.on || !visible || s.held || !(dt > 0)) return { angle: 0, state: s };
  let next = s;
  if (s.wait > 0) {
    const left = s.wait - dt;
    if (left > 0) return { angle: 0, state: { ...s, wait: left } };
    dt = -left;
    next = { ...s, wait: 0 };
  }
  let angle = 0;
  if (next.ramp > 0 && dt > 0) {
    const r = Math.min(dt, next.ramp);
    const e0 = SPIN_RAMP_MS - next.ramp, e1 = e0 + r;
    angle += (next.speed * (e1 * e1 - e0 * e0)) / (2 * SPIN_RAMP_MS * 1000);
    next = { ...next, ramp: next.ramp - r };
    dt -= r;
  }
  const d = angle + (next.speed * dt) / 1000;          // degrees at the mean speed
  if (next.mode !== "rock") return { angle: d, state: next };
  const span = next.span > 0 ? next.span : ROCK_DEFAULT_SPAN;
  const phase = ((next.phase || 0) + d / (4 * span)) % 1;
  const off = span * Math.sin(2 * Math.PI * phase);
  return { angle: off - (next.off || 0), state: { ...next, phase, off } };
}

export function spinHold(state) { return { ...state, held: true }; }
export function spinRelease(state) { return { ...state, held: false, wait: SPIN_RESUME_MS, ramp: SPIN_RAMP_MS }; }
export function spinDelay(state, ms) {
  const w = Number.isFinite(ms) && ms > 0 ? ms : 0;
  return { ...state, wait: Math.max(w, state?.wait > 0 ? state.wait : 0), ramp: SPIN_RAMP_MS };
}

export function freqText(freq) {
  if (!Number.isFinite(freq)) return "";
  const f = Math.round(Math.abs(freq));
  return `${f}${freq < 0 && f > 0 ? "i" : ""} cm⁻¹`;
}

const group = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const plural = (n, one, many) => `${group(n)} ${n === 1 ? one : many}`;

export function countsText(stats) {
  if (!stats) return "";
  const parts = [plural(stats.atoms ?? 0, "atom", "atoms"), plural(stats.bonds ?? 0, "bond", "bonds")];
  if (stats.cps) parts.push(plural(stats.cps, "critical point", "critical points"));
  if (stats.paths) parts.push(plural(stats.paths, "bond path", "bond paths"));
  if (stats.triangles) parts.push(plural(stats.triangles, "triangle", "triangles"));
  return parts.join(" · ");
}

const LABEL_TEXT = { off: "Labels", heavy: "Labels: heavy", all: "Labels: all" };
const LABEL_TITLE = { off: "Atom labels: off (click: heavy atoms)", heavy: "Atom labels: heavy atoms (click: all atoms)", all: "Atom labels: all atoms (click: off)" };

export function createUi(root, { canvas, createSheet = null, win = window, vignette: vigDraw = null, role = "slide" } = {}) {
  const doc = root.ownerDocument;
  const inWindow = role === "window";
  const listeners = new Map();
  const emit = (type, detail = {}) => {
    for (const fn of [...(listeners.get(type) || [])]) { try { fn(detail); } catch (e) { console.error(`ui "${type}" handler failed`, e); } }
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
    if (act) b.addEventListener("click", (e) => { e.stopPropagation(); act(e); });
    return b;
  };

  let phase = "loading", view = "read", kind = null, hasScene = false, canOpen = false;
  let pictureOpts = { longSide: 3000, transparent: false };
  let barEdit = true, barRead = false;      // toolbar shown: the edit view's saved choice, the slide show's (starts hidden)
  let keyHandler = null;
  let winAvailable = false, winOpen = false, winSize = 80;
  let vig = { on: false, look: "b", bg: "dark", size: 4, tone: "grey", sat: 30, box: null, can: false, label: null };
  let infoTitle = "";            // the structure's title (setInfo): the Text look's default text
  let spinMode = "turn";
  let vibInfo = null;            // the scene's vibration (setControls vib) | null
  let barVignette = false;       // the toolbar over a vignette: hidden until the round button shows it (never saved)
  let pageBg = "";               // 1.5.2: the page's colour outside a vignette (setBackground; "": the style sheet's)
  let loadingLong = inWindow;    // 1.5.2: the start took LOADING_CARD_MS already (the window keeps its card at once)

  const bar = el("div", "bv-bar");
  bar.setAttribute("role", "toolbar");
  const bOpen = button("bv-btn", "Open…", "Open a .bohrview file", () => emit("open"));
  const bLabels = button("bv-btn", "Labels", LABEL_TITLE.off, () => emit("labels"));
  const bSpin = button("bv-btn", "Spin", "Slow rotation (R)", () => emit("spin"));
  bSpin.setAttribute("aria-pressed", "false");
  const split = el("span", "bv-split");
  const bPicture = button("bv-btn", "Picture", "A sharp picture of this view", () => { closeMenus(); emit("picture", { ...pictureOpts }); });
  const bPicMenu = button("bv-btn bv-narrow", "▾", "Picture size", () => toggleMenu(picMenu));
  split.append(bPicture, bPicMenu);
  const bReset = button("bv-btn", "Reset view", "The view of the file", () => emit("reset"));
  const bMenu = button("bv-btn bv-narrow", "⋯", "More", () => { emit("menu"); toggleMenu(menu); });
  bar.append(bOpen, bLabels, bSpin, split, bReset, bMenu);
  for (const [b, act] of [[bOpen, "open"], [bLabels, "labels"], [bSpin, "spin"], [bPicture, "picture"], [bPicMenu, "picture-menu"], [bReset, "reset"], [bMenu, "menu"]]) b.dataset.act = act;

  const menu = el("div", "bv-menu");
  menu.hidden = true;
  const mTitle = el("div", "bv-menu-title");
  const mCounts = el("div", "bv-menu-line");
  const mVersion = el("div", "bv-menu-line");
  const mOffline = el("div", "bv-menu-line");
  const mSpeed = el("div", "bv-menu-row");
  mSpeed.append(el("span", null, "Spin speed"));
  const speedButtons = SPIN_SPEEDS.map((sp) => {
    const b = button("bv-chip", `${sp}°/s`, `${sp} degrees per second`, () => emit("spin-speed", { speed: sp }));
    b.dataset.speed = String(sp);
    mSpeed.append(b);
    return b;
  });
  const mMotion = el("div", "bv-menu-row");
  mMotion.append(el("span", null, "Motion"));
  const motionButtons = [["turn", "Turn", "Turn all the way round"], ["rock", "Rock", "Rock back and forth"]].map(([m, text, title]) => {
    const b = button("bv-chip", text, title, () => emit("spin-mode", { mode: m }));
    b.dataset.mode = m;
    mMotion.append(b);
    return b;
  });
  const mSpan = el("div", "bv-menu-row");
  mSpan.append(el("span", null, "Rock angle"));
  const spanButtons = ROCK_SPANS.map((a) => {
    const b = button("bv-chip", `±${a}°`, `${a} degrees each way`, () => emit("spin-span", { span: a }));
    b.dataset.span = String(a);
    mSpan.append(b);
    return b;
  });
  const mVib = el("div", "bv-menu-row");
  mVib.append(el("span", null, "Vibration"));
  const vibFreq = el("span", "bv-menu-value");
  mVib.append(vibFreq);
  const vibButtons = [[true, "Play", "Play the vibration (V)"], [false, "Pause", "Pause: the structure at rest (V)"]].map(([on, text, title]) => {
    const b = button("bv-chip", text, title, () => emit("vibration", { on }));
    b.dataset.vib = on ? "play" : "pause";
    mVib.append(b);
    return b;
  });
  const mAmp = el("div", "bv-menu-row");
  mAmp.append(el("span", null, "Amplitude"));
  const ampButtons = VIB_AMPS.map((a) => {
    const b = button("bv-chip", `${a}×`, `${a} × the amplitude of the file`, () => emit("vibration-amp", { amp: a }));
    b.dataset.amp = String(a);
    mAmp.append(b);
    return b;
  });
  const mMeasure = el("div", "bv-menu-row");
  mMeasure.append(el("span", null, "Measurement"));
  const measureButtons = [["s", "Small"], ["m", "Medium"], ["l", "Large"]].map(([sz, text]) => {
    const b = button("bv-chip", text, `${text} measurement bubble`, () => emit("measure-size", { size: sz }));
    b.dataset.size = sz;
    mMeasure.append(b);
    return b;
  });
  const mWindow = button("bv-menu-item", "Open in a window", "The structure in a large window", () => { closeMenus(); emit("window"); });
  mWindow.dataset.act = "window";
  const mWinSize = el("div", "bv-menu-row");
  mWinSize.append(el("span", null, "Window"));
  const winButtons = [60, 80, 100].map((pc) => {
    const b = button("bv-chip", `${pc} %`, `${pc} % of the screen`, () => emit("window-size", { size: pc }));
    b.dataset.winsize = String(pc);
    mWinSize.append(b);
    return b;
  });
  const mVignette = button("bv-menu-item", "Show as a vignette", "A small icon on the slide; a click opens the window", () => { closeMenus(); emit("vignette", { on: !vig.on }); });
  mVignette.dataset.act = "vignette";
  const chipRow = (label, list, key, act) => {
    const row = el("div", "bv-menu-row");
    row.append(el("span", null, label));
    const buttons = list.map(([id, name]) => {
      const b = button("bv-chip", name, null, () => act(id));
      b.dataset[key] = id;
      row.append(b);
      return b;
    });
    return { row, buttons };
  };
  const lookOf = (o) => ({ look: vig.look, bg: vig.bg, size: vig.size, tone: vig.tone, sat: vig.sat, ...o });
  const looks = chipRow("Vignette", vigDraw?.looks || [], "look", (id) => emit("vignette-look", lookOf({ look: id })));
  const bgs = chipRow("Background", vigDraw?.bgs || [], "bg", (id) => emit("vignette-look", lookOf({ bg: id })));
  const sizes = chipRow("Text size", vigDraw?.sizes || [], "size", (id) => emit("vignette-look", lookOf({ size: id })));
  const tones = chipRow("Colour", vigDraw?.tones || [], "tone", (id) => emit("vignette-look", lookOf({ tone: id })));
  const satRow = el("div", "bv-menu-row bv-sat-row");
  const satInput = el("input", "bv-sat");
  satInput.type = "range"; satInput.min = "0"; satInput.max = "100"; satInput.step = "5";
  satInput.setAttribute("aria-label", "Saturation");
  const satValue = el("span", "bv-sat-value");
  satRow.append(el("span", null, "Saturation"), satInput, satValue);
  let satHeld = false;              // being dragged: the slide's answers do not move it under the pointer
  satInput.addEventListener("input", () => { satValue.textContent = satInput.value; });
  satInput.addEventListener("pointerdown", () => { satHeld = true; });
  satInput.addEventListener("change", () => { satHeld = false; emit("vignette-look", lookOf({ sat: +satInput.value })); });
  satInput.addEventListener("pointerup", () => { satHeld = false; });
  satInput.addEventListener("blur", () => { satHeld = false; });
  for (const t of ["pointerdown", "click", "keydown"]) satInput.addEventListener(t, (e) => e.stopPropagation());
  const mLabelEdit = button("bv-menu-item", "Edit label…", "The text of the Text vignette, its font, size, colour and background", () => { closeMenus(); openEditor(); });
  mLabelEdit.dataset.act = "label-edit";
  const mLabelPlace = button("bv-menu-item", "Place as PowerPoint text", "A PowerPoint text box like the label, over the vignette: sharp in a PDF or print", () => { closeMenus(); emit("label-place"); });
  mLabelPlace.dataset.act = "label-place";
  let editor = null;
  function openEditor() {
    if (!vigDraw?.editor) return;
    if (!editor) {
      editor = vigDraw.editor(root, {
        win,
        onApply: (label, bg) => emit("vignette-look", lookOf({ look: "label", bg, label })),
      });
    }
    editor.open({ label: vig.label, bg: vig.bg, title: infoTitle });
  }
  const mXyz = button("bv-menu-item", "Copy XYZ coordinates", "The structure as XYZ text, to paste into another program", () => { closeMenus(); emit("copy-xyz"); });
  mXyz.dataset.act = "copy-xyz";
  const mUpdate = button("bv-menu-item", "Check for update", null, () => { closeMenus(); emit("update"); });
  const mDiag = button("bv-menu-item", "Diagnostics", null, () => { closeMenus(); emit("diagnostics"); });
  const mRemove = button("bv-menu-item bv-danger", "Remove the structure from this slide", null, () => { closeMenus(); emit("remove"); });
  menu.append(mTitle, mCounts, mVersion, mOffline, mMotion, mSpeed, mSpan, mVib, mAmp, mMeasure, mXyz, mWindow, mWinSize, mVignette, looks.row, bgs.row, sizes.row, tones.row, satRow, mLabelEdit, mLabelPlace, mUpdate, mDiag, mRemove);

  const picMenu = el("div", "bv-menu bv-picmenu");
  picMenu.hidden = true;
  picMenu.append(el("div", "bv-menu-line", "Long side"));
  const sizeRow = el("div", "bv-menu-row");
  const sizeButtons = [2000, 3000, 5000].map((px) => {
    const b = button("bv-chip", `${px} px`, null, () => { pictureOpts = { ...pictureOpts, longSide: px }; paintPicMenu(); });
    b.dataset.px = String(px);
    sizeRow.append(b);
    return b;
  });
  const transLabel = el("label", "bv-check");
  const transBox = el("input");
  transBox.type = "checkbox";
  transBox.addEventListener("change", () => { pictureOpts = { ...pictureOpts, transparent: transBox.checked }; });
  transLabel.append(transBox, el("span", null, "Transparent background"));
  picMenu.append(sizeRow, transLabel);
  function paintPicMenu() {
    for (const b of sizeButtons) b.setAttribute("aria-pressed", String(+b.dataset.px === pictureOpts.longSide));
    transBox.checked = pictureOpts.transparent;
  }
  paintPicMenu();
  function closeMenus() { menu.hidden = true; picMenu.hidden = true; }
  function toggleMenu(m) {
    const open = m.hidden;
    closeMenus();
    m.hidden = !open;
  }

  const corner = button("bv-corner", "⟳", "Slow rotation (R)", () => emit("spin"));
  corner.setAttribute("aria-pressed", "false");
  corner.setAttribute("aria-label", "Spin");
  const toggle = button("bv-toggle", "☰", "Show the toolbar", () => {
    const shown = !barShown();
    if (vig.on) barVignette = shown;
    else if (view === "read") barRead = shown; else barEdit = shown;
    if (view !== "read" && !vig.on) emit("bar", { shown });
    paint();
  });
  toggle.setAttribute("aria-label", "Toolbar");
  let zoomHold = null;
  const stopZoom = () => { if (zoomHold) { win.clearTimeout(zoomHold); win.clearInterval(zoomHold); zoomHold = null; } };
  const zoomButton = (cls, text, title, step) => {
    const b = button(`bv-corner bv-zoom ${cls}`, text, title, (e) => { if (e.detail === 0) emit("zoom", { step }); });
    b.setAttribute("aria-label", title);
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      stopZoom();
      emit("zoom", { step });
      zoomHold = win.setTimeout(() => { zoomHold = win.setInterval(() => emit("zoom", { step }), ZOOM_REPEAT_MS); }, ZOOM_REPEAT_DELAY_MS);
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, stopZoom);
    return b;
  };
  const POP_TITLE = inWindow ? "Close the window (Esc)" : "Open in a window";
  const popoutBtn = button("bv-popout", "", POP_TITLE, () => emit(inWindow ? "close" : "window"));
  popoutBtn.setAttribute("aria-label", POP_TITLE);
  const popoutFace = el("span", "bv-popout-face");
  const NS = "http://www.w3.org/2000/svg";
  const icon = doc.createElementNS(NS, "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("width", "12");
  icon.setAttribute("height", "12");
  icon.setAttribute("aria-hidden", "true");
  for (const d of inWindow ? ["M7.5 4v4.5H12", "M13.5 2.5 7.5 8.5", "M11.5 9.5v4h-9v-9h4"] : ["M9 2.5h4.5V7", "M13.5 2.5 7.5 8.5", "M11.5 9.5v4h-9v-9h4"]) {
    const path = doc.createElementNS(NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    icon.append(path);
  }
  popoutFace.append(icon);
  popoutBtn.append(popoutFace);
  const vignetteEl = el("div", "bv-vignette");
  vignetteEl.hidden = true;
  vignetteEl.setAttribute("role", "button");
  vignetteEl.tabIndex = 0;
  vignetteEl.title = "Open in a window";
  vignetteEl.addEventListener("click", (e) => { e.stopPropagation(); emit("vignette-click"); });
  vignetteEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    e.preventDefault(); e.stopPropagation();
    emit("vignette-click");
  });
  let vigPainted = "";
  const zoomIn = zoomButton("bv-zoom-in", "+", "Zoom in", 1);
  const zoomOut = zoomButton("bv-zoom-out", "−", "Zoom out", -1);
  const barShown = () => (vig.on ? barVignette : view === "read" ? barRead : barEdit);

  const card = el("div", "bv-card");
  const mark = el("div", "bv-mark", "Bohrrito");
  const cardText = el("p", "bv-card-text", "Loading…");
  const cardActions = el("div", "bv-card-actions");
  const cOpen = button("bv-btn bv-primary", "Open a .bohrview file…", null, () => emit("open"));
  const cExample = button("bv-btn", "Show the example", null, () => emit("example"));
  cardActions.append(cOpen, cExample);
  const cardHint = el("p", "bv-hint", "In Bohrrito: File ▸ Export ▸ Live 3D view for PowerPoint…");
  const cardSmall = el("p", "bv-small", "");
  card.append(mark, cardText, cardActions, cardHint, cardSmall);

  const status = el("div", "bv-status");
  status.setAttribute("role", "status");
  status.hidden = true;
  status.addEventListener("click", () => { status.hidden = true; });
  let statusTimer = 0;

  const confirmBar = el("div", "bv-confirm");
  confirmBar.hidden = true;
  const confirmText = el("span", "bv-confirm-text");
  const confirmYes = button("bv-btn bv-primary", "OK");
  const confirmNo = button("bv-btn", "Cancel");
  confirmBar.append(confirmText, confirmYes, confirmNo);
  let confirmDone = null;
  const endConfirm = (v) => { confirmBar.hidden = true; const f = confirmDone; confirmDone = null; f?.(v); };
  confirmYes.addEventListener("click", () => endConfirm(true));
  confirmNo.addEventListener("click", () => endConfirm(false));

  const panel = el("div", "bv-panel");
  panel.hidden = true;
  const panelHead = el("div", "bv-panel-head");
  const panelTitle = el("span", "bv-panel-title");
  const panelCopy = button("bv-btn", "Copy", "Copy the text");
  const panelClose = button("bv-btn", "Close");
  panelHead.append(panelTitle, panelCopy, panelClose);
  const panelText = el("pre", "bv-panel-text");
  panelText.tabIndex = 0;
  const panelNote = el("p", "bv-panel-note");
  const panelImg = el("img", "bv-panel-img");
  panelImg.alt = "Picture of the view";
  panel.append(panelHead, panelNote, panelText, panelImg);
  let panelUrl = null;
  function closePanel() {
    panel.hidden = true;
    if (panelUrl) { try { win.URL.revokeObjectURL(panelUrl); } catch (_) { /* gone */ } panelUrl = null; }
    panelImg.removeAttribute("src");
  }
  panelClose.addEventListener("click", closePanel);
  panelCopy.addEventListener("click", async () => {
    const text = panelText.textContent || "";
    let ok = false;
    try { await win.navigator.clipboard.writeText(text); ok = true; } catch (_) { ok = false; }
    if (!ok) {
      try { const r = doc.createRange(); r.selectNodeContents(panelText); const s = win.getSelection(); s.removeAllRanges(); s.addRange(r); } catch (_) { /* no selection */ }
    }
    panelCopy.textContent = ok ? "Copied" : "Selected: Ctrl+C";
    win.setTimeout(() => { panelCopy.textContent = "Copy"; }, 2500);
  });

  const input = el("input", "bv-file");
  input.type = "file";
  input.accept = ".bohrview";
  input.hidden = true;
  input.tabIndex = -1;
  const takeFile = async (file) => {
    if (!file) return;
    let bytes = null;
    try { bytes = await file.arrayBuffer(); } catch (_) { bytes = null; }
    if (bytes) emit("file", { bytes });
    else api.message("The file could not be read.", { kind: "error" });
  };
  input.addEventListener("change", () => { const f = input.files?.[0]; input.value = ""; takeFile(f); });

  root.append(vignetteEl, bar, menu, picMenu, corner, zoomIn, zoomOut, popoutBtn, toggle, card, status, confirmBar, panel, input);
  const sheet = createSheet ? createSheet(root, { onClose: () => emit("sheet-closed") }) : null;

  function paint() {
    root.dataset.phase = phase;
    root.dataset.view = view;
    root.dataset.kind = kind || "";
    const read = view === "read";
    const waiting = phase === "loading" || phase === "waiting";
    card.hidden = phase === "scene" || (phase === "loading" && read && !loadingLong);
    cardActions.hidden = !(canOpen && (phase === "empty" || phase === "problem"));
    cOpen.disabled = !canOpen;
    cExample.hidden = phase !== "empty";
    cExample.disabled = !canOpen;
    cardHint.hidden = phase !== "empty";
    cardSmall.hidden = phase !== "empty";
    const vOn = vig.on && phase === "scene" && !inWindow;      // the window never draws the vignette
    root.dataset.vignette = vOn ? "on" : "";
    vignetteEl.hidden = !vOn;
    if (vOn && vigDraw) {
      const frame = { w: root.clientWidth, h: root.clientHeight };
      const box = vig.box && vig.box.width > 0 && vig.box.height > 0 ? vig.box : null;
      const legacy = !box && !!vigDraw.legacyBox?.(vig.look, frame);
      const label = vig.look === "label" ? vig.label : null;
      const key = `${vig.look}/${vig.bg}/${vig.size}/${vig.tone}/${vig.sat}/${legacy}/${box ? `${box.width}x${box.height}` : ""}/${label ? JSON.stringify(label) : ""}/${label ? infoTitle : ""}`;
      if (key !== vigPainted) {
        vigPainted = key;
        vignetteEl.innerHTML = vigDraw.svg(vig.look, vig.bg, { size: vig.size, tone: vig.tone, sat: vig.sat, frame, box, ...(vig.look === "label" && { label: vig.label || {}, title: infoTitle }) });
        vignetteEl.dataset.look = vig.look;
        vignetteEl.dataset.bg = vig.bg;
        const words = vig.look === "label" && vigDraw.plain ? vigDraw.plain(vig.label?.text ?? infoTitle).join(" ").trim() : "";
        if (words) vignetteEl.setAttribute("aria-label", `${words} (open in a window)`); else vignetteEl.removeAttribute("aria-label");
      }
      const bgc = vigDraw.background(vig.bg, label);
      vignetteEl.style.background = bgc;
      root.style.background = bgc;
      doc.body.style.background = label?.bgc && /^#[0-9a-fA-F]{6}$/.test(label.bgc) ? label.bgc : vig.bg === "white" ? "#ffffff" : "#0e2439";
      doc.documentElement.style.background = doc.body.style.background;
    } else if (vigPainted !== `off/${pageBg}`) {
      vigPainted = `off/${pageBg}`;
      root.style.background = pageBg;
      doc.body.style.background = pageBg;
      doc.documentElement.style.background = pageBg;
    }
    const big = root.clientWidth >= VIGNETTE_MENU_PX[0] && root.clientHeight >= VIGNETTE_MENU_PX[1];
    bar.hidden = waiting || (phase !== "scene" && read) || (vOn && (read || !big));
    bOpen.hidden = read;
    bOpen.disabled = !canOpen;
    split.hidden = read && kind === "powerpoint";
    for (const b of [bLabels, bSpin, bPicture, bPicMenu, bReset]) b.disabled = !hasScene;
    for (const b of [bOpen, bLabels, bSpin, split, bReset]) if (vOn) b.hidden = true;
    if (!vOn) for (const b of [bLabels, bSpin, bReset]) b.hidden = false;
    mRemove.hidden = read || !hasScene || kind !== "powerpoint" || vOn || inWindow;
    mMotion.hidden = mSpeed.hidden = mMeasure.hidden = vOn;
    mSpan.hidden = vOn || spinMode !== "rock";
    mVib.hidden = mAmp.hidden = vOn || !vibInfo || !hasScene;
    mXyz.hidden = !hasScene || vOn || phase !== "scene";
    mWindow.hidden = mWinSize.hidden = !winAvailable || inWindow;
    for (const b of winButtons) b.setAttribute("aria-pressed", String(+b.dataset.winsize === winSize));
    mVignette.hidden = !(vig.can && vigDraw);
    mVignette.textContent = vig.on ? "Show the structure on the slide" : "Show as a vignette";
    looks.row.hidden = bgs.row.hidden = !((vOn || (inWindow && vig.on)) && vig.can && vigDraw);
    for (const b of looks.buttons) b.setAttribute("aria-pressed", String(b.dataset.look === vig.look));
    for (const b of bgs.buttons) b.setAttribute("aria-pressed", String(b.dataset.bg === vig.bg));
    sizes.row.hidden = tones.row.hidden = satRow.hidden = looks.row.hidden || !(vig.look === "view" || vig.look === "xyz");
    mLabelEdit.hidden = looks.row.hidden || !vigDraw?.editor;
    mLabelPlace.hidden = looks.row.hidden || vig.look !== "label" || (!inWindow && kind !== "powerpoint");
    if (!satHeld) { satInput.value = String(vig.sat); satValue.textContent = String(vig.sat); }
    for (const b of sizes.buttons) b.setAttribute("aria-pressed", String(+b.dataset.size === vig.size));
    for (const b of tones.buttons) b.setAttribute("aria-pressed", String(b.dataset.tone === vig.tone));
    mUpdate.hidden = (kind !== "powerpoint" && kind !== "browser") || inWindow;
    if (inWindow) { split.hidden = true; mDiag.hidden = true; mOffline.hidden = true; }   // Open… stays (1.1.4): edit view
    corner.hidden = !(hasScene && phase === "scene") || vOn;
    zoomIn.hidden = zoomOut.hidden = corner.hidden;
    if (corner.hidden) stopZoom();
    toggle.hidden = bar.hidden;
    const shown = !bar.hidden && barShown();
    popoutBtn.hidden = inWindow ? !(hasScene && phase === "scene") : !(winAvailable && hasScene && phase === "scene") || vOn;
    root.dataset.popout = popoutBtn.hidden ? "" : "on";
    popoutBtn.dataset.open = winOpen ? "on" : "";       // not a toggle: a second click does not close the window
    root.dataset.bar = shown ? "shown" : "";
    toggle.setAttribute("aria-pressed", String(shown));
    toggle.title = shown ? "Hide the toolbar" : "Show the toolbar";
    if (bar.hidden || !shown) closeMenus();
    fade();
  }

  let pointer = null;
  function distanceTo(b) {
    if (!pointer || b.hidden) return Infinity;
    const r = b.getBoundingClientRect();
    const dx = Math.max(r.left - pointer[0], 0, pointer[0] - r.right);
    const dy = Math.max(r.top - pointer[1], 0, pointer[1] - r.bottom);
    return Math.hypot(dx, dy);
  }
  function fade() {
    const focused = (b) => doc.activeElement === b && b.matches?.(":focus-visible");
    const group = [corner, zoomIn, zoomOut];
    const op = group.some(focused) ? 1 : fadeOpacity(Math.min(...group.map(distanceTo)));
    for (const b of group) b.style.opacity = String(op);
    const keep = root.dataset.bar === "shown" || focused(toggle);
    toggle.style.opacity = String(keep ? 1 : fadeOpacity(distanceTo(toggle)));
    popoutBtn.style.opacity = String(focused(popoutBtn) ? 1 : fadeOpacity(popoutBtn.hidden ? Infinity : distanceTo(popoutFace)));
  }
  for (const b of [corner, zoomIn, zoomOut, toggle, popoutBtn]) { b.addEventListener("focus", fade); b.addEventListener("blur", fade); }

  let downAt = null, downId = null, moved = false;
  let lost = null;                    // {id, moved}: a press let go at a blur whose capture was kept
  const inside = (e) => {
    const r = root.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  if (canvas) {
    canvas.addEventListener("pointerdown", (e) => {
      closeMenus();
      lost = null;
      downAt = [e.clientX, e.clientY]; downId = e.pointerId; moved = false;
      emit("pointer-down");
    });
    canvas.addEventListener("wheel", () => emit("wheel"), { passive: true });
    for (const type of ["webglcontextlost", "webglcontextrestored"]) canvas.addEventListener(type, () => emit("lifecycle", { type }));
  }
  win.addEventListener("pointermove", (e) => {
    if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) moved = true;
    if (lost && e.pointerId === lost.id) {
      if (e.buttons === 0) { release(lost.id); lost = null; } else lost.moved = true;
    }
    pointer = [e.clientX, e.clientY];
    fade();
  }, true);
  const release = (id) => {
    try { if (canvas && id != null && canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id); } catch (_) { /* no capture */ }
  };
  const endPointer = (e) => {
    const isIn = inside(e);
    if (!downAt) {
      if (lost && e.pointerId === lost.id) { const m = lost.moved; lost = null; emit("pointer-up", { dragged: m, inside: isIn }); }
      return;
    }
    downAt = null; downId = null;
    emit("pointer-up", { dragged: moved, inside: isIn });
  };
  win.addEventListener("pointerup", endPointer, true);
  win.addEventListener("pointercancel", endPointer, true);
  const letGo = ({ capture = false } = {}) => {
    if (capture && lost) { release(lost.id); lost = null; }
    if (!downAt) return;
    const id = downId;
    downAt = null; downId = null;
    if (capture) release(id); else lost = { id, moved };
    emit("pointer-up", { dragged: moved, inside: false });
  };
  root.addEventListener("pointerleave", () => { stopZoom(); pointer = null; fade(); if (!downAt) emit("leave"); });
  win.addEventListener("blur", () => { stopZoom(); letGo(); pointer = null; fade(); emit("blur"); });
  doc.addEventListener("visibilitychange", () => {
    const st = doc.visibilityState;
    emit("lifecycle", { type: "visibilitychange", state: st });
    if (st !== "visible") { stopZoom(); letGo({ capture: true }); emit("blur"); emit("hidden"); } else emit("shown");
  });
  win.addEventListener("pagehide", (e) => {
    emit("lifecycle", { type: "pagehide", persisted: !!e?.persisted });
    stopZoom(); letGo({ capture: true }); emit("blur"); emit("hidden");
  });
  win.addEventListener("pageshow", (e) => {
    emit("lifecycle", { type: "pageshow", persisted: !!e?.persisted });
    if (e?.persisted) emit("shown");
  });
  doc.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !picMenu.contains(e.target) && !bar.contains(e.target)) closeMenus();
  }, true);
  doc.addEventListener("keydown", (e) => {
    if (inWindow && (e.key === "Escape" || e.key === "Esc") && (!menu.hidden || !picMenu.hidden)) { e.preventDefault(); e.stopPropagation(); closeMenus(); return; }
    if (confirmDone && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endConfirm(false); return; }
    if (!panel.hidden) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePanel(); } return; }
    if (editor?.isOpen()) return;              // the label editor keeps its keys (its own Escape, Ctrl+Enter)
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    if (!keyHandler) return;
    let used = false;
    try { used = keyHandler({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey, onButton: !!t && t.tagName === "BUTTON" }) === true; } catch (err) { console.error("key handler failed", err); }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  let lastSize = "";
  const sized = () => {
    const dpr = win.devicePixelRatio || 1;
    const key = `${root.clientWidth}x${root.clientHeight}@${dpr}`;
    if (key === lastSize) return;
    lastSize = key;
    emit("resize", { w: root.clientWidth, h: root.clientHeight, dpr });
    if (vig.on) paint();            // a vignette box resized: the toolbar button may come or go
  };
  if (typeof win.ResizeObserver === "function") new win.ResizeObserver(sized).observe(root);
  win.addEventListener("resize", sized);

  root.addEventListener("dragover", (e) => { if (kind === "browser") e.preventDefault(); });
  root.addEventListener("drop", (e) => {
    if (kind !== "browser") return;
    e.preventDefault();
    if (canOpen) takeFile(e.dataTransfer?.files?.[0]);
  });

  const api = {
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type)?.delete(fn);
    },
    setKeyHandler(fn) { keyHandler = fn; },
    focus() {
      if (canvas && !canvas.hasAttribute("tabindex")) canvas.tabIndex = -1;      // focusable by script
      try { win.focus(); } catch (_) { /* not allowed */ }
      try { (canvas || root).focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
    },
    setPhase(p, { text = "", canOpen: open = false } = {}) {
      phase = p;
      canOpen = !!open;
      cardText.textContent = text;
      paint();
    },
    setBackground(colour) {
      const c = colourOrNull(colour) ?? "";
      if (c === pageBg) return;
      pageBg = c;
      paint();
    },
    revealCanvas() {
      if (root.dataset.canvas !== "wait") return false;
      delete root.dataset.canvas;
      return true;
    },
    setView(v, k = kind) {
      const next = v === "read" ? "read" : "edit";
      if (next === "read" && view !== "read") barRead = false;    // every slide show starts clean
      view = next; kind = k; paint();
    },
    setControls(c = {}) {
      if (c.view) {
        if (c.view === "read" && view !== "read") barRead = false;
        view = c.view;
      }
      if (c.kind !== undefined) kind = c.kind;
      hasScene = !!c.hasScene;
      canOpen = !!c.canOpen;
      const labels = LABEL_TEXT[c.labels] ? c.labels : "off";
      bLabels.textContent = LABEL_TEXT[labels];
      bLabels.title = LABEL_TITLE[labels];
      bLabels.setAttribute("aria-pressed", String(labels !== "off"));
      const on = !!c.spin?.on;
      bSpin.setAttribute("aria-pressed", String(on));
      corner.setAttribute("aria-pressed", String(on));
      for (const b of speedButtons) b.setAttribute("aria-pressed", String(+b.dataset.speed === c.spin?.speed));
      spinMode = c.spin?.mode === "rock" ? "rock" : "turn";
      for (const b of motionButtons) b.setAttribute("aria-pressed", String(b.dataset.mode === spinMode));
      for (const b of spanButtons) b.setAttribute("aria-pressed", String(+b.dataset.span === (c.spin?.span ?? ROCK_DEFAULT_SPAN)));
      const what = spinMode === "rock" ? "Rocking (R)" : "Slow rotation (R)";
      bSpin.title = what; corner.title = what;
      corner.setAttribute("aria-label", spinMode === "rock" ? "Rock" : "Spin");
      bSpin.textContent = spinMode === "rock" ? "Rock" : "Spin";
      const vb = c.vib && typeof c.vib === "object" ? c.vib : null;
      vibInfo = vb;
      if (vb) {
        vibFreq.textContent = freqText(vb.freq);
        const more = [Number.isInteger(vb.index) ? `mode ${vb.index}` : "", vb.irrep || "", Number.isFinite(vb.ir) ? `IR ${Math.round(vb.ir * 10) / 10} km/mol` : ""].filter(Boolean);
        mVib.title = more.length ? `Vibration: ${more.join(" · ")}` : "Vibration";
        for (const b of vibButtons) b.setAttribute("aria-pressed", String((b.dataset.vib === "play") === (vb.on !== false)));
        for (const b of ampButtons) b.setAttribute("aria-pressed", String(+b.dataset.amp === (VIB_AMPS.includes(vb.amp) ? vb.amp : VIB_DEFAULT_AMP)));
      }
      const size = ["s", "m", "l"].includes(c.measureSize) ? c.measureSize : "m";
      for (const b of measureButtons) b.setAttribute("aria-pressed", String(b.dataset.size === size));
      if (c.bar !== undefined) barEdit = c.bar !== false;
      paint();
    },
    setWindow({ available = false, open = false, size = 80 } = {}) {
      winAvailable = !!available; winOpen = !!open; winSize = [60, 80, 100].includes(size) ? size : 80;
      paint();
    },
    setVignette({ on = false, look = "b", bg = "dark", size = 4, tone = "grey", sat = 30, box = null, can = false, label = null } = {}) {
      if (!!on !== vig.on) barVignette = false;       // a vignette starts with the toolbar hidden (PowerPoint's picture)
      vig = { on: !!on, look, bg, size, tone, sat, box: box ?? null, can: !!can, label: label && typeof label === "object" ? label : null };
      if (!vig.can || !vig.on) editor?.close();
      paint();
    },
    setInfo({ title = "", counts = null, version = null, offline = "", stored = false, kind: k = kind } = {}) {
      infoTitle = typeof title === "string" ? title : "";
      mTitle.textContent = title || (counts ? "Untitled view" : "No structure");
      mCounts.textContent = countsText(counts);
      mCounts.hidden = !counts;
      const v = version ? `Viewer ${version.VERSION}${version.BUILD ? ` (${version.BUILD})` : ""}` : "Viewer";
      mVersion.textContent = v + (counts && k === "powerpoint" ? (stored ? " · saved in this slide" : " · not saved in the slide") : "");
      mOffline.textContent = `Offline copy: ${offline || "not available here"}`;
      cardSmall.textContent = `${v} · offline copy: ${offline || "not available here"}`;
    },
    message(text, { kind: k = "info", sticky = false } = {}) {
      win.clearTimeout(statusTimer);
      if (!text) { status.hidden = true; return; }
      status.textContent = text;
      status.dataset.kind = k === "error" ? "error" : "info";
      status.hidden = false;
      if (!sticky) statusTimer = win.setTimeout(() => { status.hidden = true; }, 7000);
    },
    confirm(text, { yes = "OK", no = "Cancel" } = {}) {
      if (confirmDone) endConfirm(false);
      closeMenus();
      confirmText.textContent = text;
      confirmYes.textContent = yes;
      confirmNo.textContent = no;
      confirmBar.hidden = false;
      try { confirmNo.focus(); } catch (_) { /* not focusable */ }
      return new Promise((resolve) => { confirmDone = resolve; });
    },
    pickFile() { input.value = ""; input.click(); },
    showSheet(s) { if (!sheet) return; if (s) sheet.show(s); else sheet.hide(); },
    showReport(title, text) {
      closeMenus();
      panelTitle.textContent = title;
      panelNote.hidden = true;
      panelImg.hidden = true;
      panelText.hidden = false;
      panelCopy.hidden = false;
      panelText.textContent = text;
      panel.hidden = false;
    },
    showPicture(blob, text) {
      closeMenus();
      closePanel();
      panelTitle.textContent = "Picture";
      panelNote.textContent = text;
      panelNote.hidden = false;
      panelText.hidden = true;
      panelCopy.hidden = true;
      try { panelUrl = win.URL.createObjectURL(blob); panelImg.src = panelUrl; } catch (_) { panelUrl = null; }
      panelImg.hidden = false;
      panel.hidden = false;
    },
    download(blob, name) {
      const url = win.URL.createObjectURL(blob);
      const a = el("a");
      a.href = url;
      a.download = name;
      a.hidden = true;
      root.append(a);
      a.click();
      a.remove();
      win.setTimeout(() => { try { win.URL.revokeObjectURL(url); } catch (_) { /* gone */ } }, 30000);
    },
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
    openLabelEditor: () => openEditor(),
    labelEditor: () => editor,
    elements: { vibration: mVib, amplitude: mAmp, bar, menu, card, status, confirmBar, panel, input, corner, zoomIn, zoomOut, toggle, popout: popoutBtn, vignette: vignetteEl, labelEdit: mLabelEdit, labelPlace: mLabelPlace },
  };
  if (!loadingLong) {
    win.setTimeout(() => { loadingLong = true; if (phase === "loading") paint(); }, LOADING_CARD_MS);
  }
  paint();
  return api;
}
