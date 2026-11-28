// Vignette test (slide box). Three questions for PowerPoint:
//  1. does the slide show through the transparent part of the box (minimised: only the vignette is drawn)?
//  2. can the add-in shrink and restore its own box (PowerPoint API), in the edit view and in the slide show?
//  3. can it open a window (Office dialog), in the slide show too?
// Plus the numbers behind the softer, less smooth slide show: box size, devicePixelRatio, frame times.
"use strict";

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem("t3." + k); return v == null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem("t3." + k, v); } catch (_) { /* no storage */ } },
};

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 8 240 240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#123552"/><stop offset="1" stop-color="#0a1a2b"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="56" fill="url(#g)"/><g fill="none" stroke="#f2d7a0" stroke-width="15"><circle cx="128" cy="128" r="58"/><circle cx="128" cy="128" r="94"/></g><g transform="translate(128 128)" stroke="#0f2a44" stroke-width="3"><circle cx="-9" cy="-7" r="11" fill="#ff9a4d"/><circle cx="10" cy="-8" r="11" fill="#e2603a"/><circle cx="-8" cy="10" r="11" fill="#e2603a"/><circle cx="10" cy="9" r="11" fill="#ff9a4d"/></g><g fill="#3fb8ff" stroke="#0f2a44" stroke-width="5" paint-order="stroke"><circle cx="169" cy="87" r="11"/><circle cx="61.5" cy="194.5" r="11"/></g></svg>`;

const st = {
  office: false, host: null, view: "?", sets: "?", expanded: false,
  look: store.get("look", "b"), bg: "clear",
  shape: null,          // {slideId, shapeId, width, height}: this box, found in the edit view
  shrunk: false, dlg: null,
};
const meter = t3FrameMeter();
const paint = t3Painter($("cv"));
let raf = 0;

function log(msg) {
  const t = new Date().toTimeString().slice(0, 8);
  const el = $("log");
  el.textContent = `${t} ${msg}\n` + el.textContent;
  try { console.log("[t3]", msg); } catch (_) { /* none */ }
}
const errText = (e) => (e && (e.code ? `${e.code}: ` : "") + (e.message || e.name || String(e))) || "unknown error";

// ------------------------------------------------------------------ vignette and panel
function drawVignette() {
  const v = $("vig");
  v.className = "vig look-" + st.look;
  v.innerHTML = st.look === "logo" ? LOGO : st.look === "b" ? "B" : st.look === "view" ? "View" : "xyz";
  for (const b of document.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", String(b.dataset.look === st.look));
}

function setBg(mode) {
  st.bg = mode;
  for (const n of [document.documentElement, document.body]) {
    n.classList.remove("bg-clear", "bg-white", "bg-check");
    n.classList.add("bg-" + mode);
  }
  $("bBg").textContent = mode;
}

async function expand() {
  if (st.shrunk) await resizeBox(false);
  st.expanded = true;
  $("vig").hidden = true;
  $("panel").hidden = false;
  if (!raf) raf = requestAnimationFrame(frame);
}

async function collapse() {
  st.expanded = false;
  $("panel").hidden = true;
  $("vig").hidden = false;
  if ($("cShrink").checked) await resizeBox(true);
}

function frame(t) {
  raf = 0;
  if (!st.expanded) return;
  meter.add(t);
  paint(t);
  raf = requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ PowerPoint API: this box's shape
function setsText() {
  if (!st.office) return "not in PowerPoint";
  const r = Office.context.requirements;
  let best = "none";
  for (let i = 1; i <= 10; i++) { if (r.isSetSupported("PowerPointApi", `1.${i}`)) best = `1.${i}`; }
  return best;
}

async function listShapes() {
  if (!st.office || typeof PowerPoint === "undefined") { log("shapes: the PowerPoint API is not available here"); return null; }
  try {
    return await PowerPoint.run(async (ctx) => {
      const sel = ctx.presentation.getSelectedSlides();
      sel.load("items/id");
      await ctx.sync();
      if (!sel.items.length) { log("shapes: no selected slide"); return null; }
      const slide = sel.items[0];
      const shapes = slide.shapes;
      shapes.load("items/id,items/name,items/type,items/width,items/height");
      await ctx.sync();
      log(`shapes on slide ${slide.id}: ` + (shapes.items.map((s) =>
        `[${s.type}] "${s.name}" ${Math.round(s.width)} x ${Math.round(s.height)} pt (id ${s.id})`).join("; ") || "none"));
      const apps = shapes.items.filter((s) => /app|addin|web/i.test(String(s.type)));
      if (apps.length !== 1) {
        log(`shapes: ${apps.length} add-in boxes found by type; cannot tell which one is this box`);
        return null;
      }
      const s = apps[0];
      return { slideId: slide.id, shapeId: s.id, width: s.width, height: s.height };
    });
  } catch (e) { log("shapes: failed, " + errText(e)); return null; }
}

async function resizeBox(small) {
  if (small && !st.shape) st.shape = await listShapes();
  if (!st.shape) { log("resize: this box was not found (list the shapes in the edit view first)"); return; }
  const { slideId, shapeId, width, height } = st.shape;
  const w = small ? 54 : width, h = small ? 54 : height;
  try {
    await PowerPoint.run(async (ctx) => {
      const s = ctx.presentation.slides.getItem(slideId).shapes.getItem(shapeId);
      s.width = w;
      s.height = h;
      await ctx.sync();
    });
    st.shrunk = small;
    log(`resize: box set to ${Math.round(w)} x ${Math.round(h)} pt (${st.view} view); now ${innerWidth} x ${innerHeight} CSS px`);
    setTimeout(() => log(`resize: 0.5 s later the page is ${innerWidth} x ${innerHeight} CSS px`), 500);
  } catch (e) { log(`resize to ${Math.round(w)} x ${Math.round(h)} pt failed (${st.view} view): ` + errText(e)); }
}

// ------------------------------------------------------------------ Office dialog
function openWindow() {
  if (!st.office) { log("window: not in PowerPoint"); return; }
  const url = location.origin + location.pathname.replace(/[^/]*$/, "dialog.html");
  Office.context.ui.displayDialogAsync(url, { width: 60, height: 60, displayInIframe: false }, (res) => {
    if (res.status !== Office.AsyncResultStatus.Succeeded) { log(`window: refused (${st.view} view), ` + errText(res.error)); return; }
    st.dlg = res.value;
    $("bDlgClose").disabled = false;
    log(`window: opened (${st.view} view)`);
    st.dlg.addEventHandler(Office.EventType.DialogMessageReceived, (a) => {
      log("window says: " + a.message);
      if (a.message === "closing") closeWindow();    // a window cannot close itself: the box closes it
    });
    st.dlg.addEventHandler(Office.EventType.DialogEventReceived, (a) => {
      log(`window: closed (code ${a.error})`);
      st.dlg = null;
      $("bDlgClose").disabled = true;
    });
  });
}

function closeWindow() {
  if (!st.dlg) return;
  try { st.dlg.close(); log("window: closed by the box"); } catch (e) { log("window: close failed, " + errText(e)); }
  st.dlg = null;
  $("bDlgClose").disabled = true;
}

// ------------------------------------------------------------------ report
function report() {
  if (st.expanded) {
    $("stats").textContent = [
      `version  ${T3_VERSION}; host ${st.host ?? "browser"}; PowerPointApi ${st.sets}`,
      ...t3SizeText(),
      t3FrameText(meter.stats()),
      `page     ${document.visibilityState}, background ${st.bg}` +
        (st.shape ? `; box ${Math.round(st.shape.width)} x ${Math.round(st.shape.height)} pt (shape ${st.shape.shapeId})` : ""),
    ].join("\n");
  }
  $("viewmode").textContent = st.view === "read" ? "slide show" : st.view === "edit" ? "edit view" : "view ?";
}

function watchView() {
  const d = Office.context.document;
  if (!d.getActiveViewAsync) { st.view = "unknown"; return; }
  d.getActiveViewAsync((r) => { if (r.status === Office.AsyncResultStatus.Succeeded) { st.view = r.value; log(`view: ${r.value}`); } });
  try {
    d.addHandlerAsync(Office.EventType.ActiveViewChanged, (e) => {
      st.view = e.activeView;
      log(`view changed: ${e.activeView}; box ${innerWidth} x ${innerHeight} CSS px, dpr ${devicePixelRatio}`);
    });
  } catch (e) { log("view handler: " + errText(e)); }
}

// ------------------------------------------------------------------ start
function start(info) {
  st.office = !!(info && info.host);
  st.host = info && info.host;
  st.sets = setsText();
  $("ver").textContent = T3_VERSION;
  drawVignette();
  setBg("clear");
  $("vig").addEventListener("click", () => { expand(); });
  $("mini").addEventListener("click", () => { collapse(); });
  for (const b of document.querySelectorAll("[data-look]")) {
    b.addEventListener("click", () => { st.look = b.dataset.look; store.set("look", st.look); drawVignette(); });
  }
  $("bBg").addEventListener("click", () => setBg(st.bg === "clear" ? "white" : st.bg === "white" ? "check" : "clear"));
  $("bShapes").addEventListener("click", async () => { const s = await listShapes(); if (s) { st.shape = s; log(`this box: shape ${s.shapeId}`); } });
  $("bDlg").addEventListener("click", openWindow);
  $("bDlgClose").addEventListener("click", closeWindow);
  window.addEventListener("resize", () => log(`page resized: ${innerWidth} x ${innerHeight} CSS px, dpr ${devicePixelRatio}`));
  if (st.office) watchView();
  log(`started in ${st.host ?? "a browser"}: ${innerWidth} x ${innerHeight} CSS px, dpr ${devicePixelRatio}`);
  setInterval(report, 500);
  report();
}

if (window.Office && Office.onReady) Office.onReady(start); else start(null);
