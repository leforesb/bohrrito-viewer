export const REQUIREMENT_SETS = Object.freeze([
  ["PowerPointApi", "1.1"], ["PowerPointApi", "1.2"], ["PowerPointApi", "1.3"], ["PowerPointApi", "1.4"],
  ["PowerPointApi", "1.5"], ["PowerPointApi", "1.6"], ["PowerPointApi", "1.7"], ["PowerPointApi", "1.8"],
  ["ImageCoercion", "1.1"], ["ActiveView", "1.1"], ["DialogApi", "1.1"], ["DialogApi", "1.2"], ["DialogOrigin", "1.1"],
]);
export const DIALOG_ANSWER_MS = 60_000;

const errText = (e) => String(e?.message ?? e ?? "unknown error").slice(0, 200);
const pt = (v) => (Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "?");

export function memorySettings(initial = null) {
  const bag = new Map(Object.entries(initial || {}));
  return {
    get: (k) => (bag.has(k) ? bag.get(k) : null),
    set: (k, v) => { bag.set(k, v); },
    remove: (k) => { bag.delete(k); },
    save: () => Promise.resolve(),
    refresh: () => Promise.resolve(false),
  };
}

function limited(env, promise, ms, what) {
  return new Promise((resolve, reject) => {
    const t = env.setTimeout(() => reject(new Error(what)), ms);
    Promise.resolve(promise).then((v) => { env.clearTimeout(t); resolve(v); }, (e) => { env.clearTimeout(t); reject(e); });
  });
}

function plainCall(start) {
  return new Promise((resolve, reject) => {
    try {
      start((r) => {
        if (r && (r.status === "succeeded" || r.status === 0)) resolve(r.value);
        else reject(new Error(errText(r?.error ?? "failed")));
      });
    } catch (e) { reject(e); }
  });
}
function asyncCall(env, ms, what, start) {
  return limited(env, plainCall(start), ms, `${what}: no answer from PowerPoint in ${Math.round(ms / 1000)} s`);
}

function clipboardOf(env) {
  const nav = env.navigator;
  const ok = !!(nav && nav.clipboard && typeof nav.clipboard.write === "function" && typeof env.ClipboardItem === "function");
  return {
    ok,
    async write(blob) {
      if (!ok) throw new Error("the clipboard cannot be written here");
      await nav.clipboard.write([new env.ClipboardItem({ "image/png": blob })]);
    },
  };
}

const emptyCalls = () => ({
  activeView: "not asked", viewEvent: "not registered", save: "not used yet", refresh: "not used yet",
  selectedFrame: "not asked", insertImage: "not used yet", copyImage: "not used yet", goToSlide: "not used yet",
  dialog: "not used yet", ownShape: "not used yet", placeText: "not used yet",
});

function browserDialog(env, calls) {
  const canOpen = typeof env.open === "function";
  return {
    info: { available: canOpen, messages: canOpen, reason: canOpen ? "a browser window (window.open)" : "window.open is missing" },
    open(url, { size = 80 } = {}) {
      if (!canOpen) return Promise.reject(Object.assign(new Error("window.open is missing"), { code: "missing" }));
      const scr = env.screen || {};
      const w = Math.round(((scr.availWidth || 1280) * size) / 100), h = Math.round(((scr.availHeight || 800) * size) / 100);
      let win = null;
      try { win = env.open(url, "_blank", `popup=yes,width=${w},height=${h}`); } catch (_) { win = null; }
      if (!win) { calls.dialog = "window.open refused"; return Promise.reject(Object.assign(new Error("The browser blocked the window."), { code: "blocked" })); }
      calls.dialog = `opened (browser window, ${size} %)`;
      const origin = env.location?.origin;
      const onMsg = new Set(), onEnd = new Set();
      let closedByUs = false, poll = null;
      const listen = (e) => {
        if (e.source !== win || (origin && e.origin !== origin) || typeof e.data !== "string") return;
        for (const fn of [...onMsg]) { try { fn(e.data); } catch (err) { console.error("window message", err); } }
      };
      env.addEventListener?.("message", listen);
      const stop = () => { env.removeEventListener?.("message", listen); if (poll != null) env.clearInterval?.(poll); poll = null; };
      poll = env.setInterval?.(() => {
        if (!win.closed) return;
        stop();
        if (!closedByUs) for (const fn of [...onEnd]) { try { fn(12006); } catch (_) { /* display only */ } }
      }, 500) ?? null;
      return Promise.resolve({
        send(text) { try { win.postMessage(text, origin || "*"); return true; } catch (_) { return false; } },
        close() { closedByUs = true; stop(); try { win.close(); } catch (_) { /* gone */ } },
        onMessage(fn) { onMsg.add(fn); },
        onClosed(fn) { onEnd.add(fn); },
      });
    },
  };
}

function browserHost(env) {
  const calls = emptyCalls();
  const clip = clipboardOf(env);
  const dlg = browserDialog(env, calls);
  return {
    kind: "browser", problem: null, settings: memorySettings(), view: "edit",
    viewKnown: Promise.resolve({ view: "edit", source: "browser" }),
    dialog: dlg.info,
    openDialog: (url, opts) => dlg.open(url, opts),
    resizeOwnShape: async () => ({ ok: false, reason: "not in PowerPoint" }),
    placeLabelText: async () => ({ ok: false, reason: "not in PowerPoint" }),
    onViewChanged: () => () => {},
    selectedFrame: async () => null,
    insertImage: async () => { throw new Error("not in PowerPoint"); },
    async copyImage(blob) {
      try { await clip.write(blob); calls.copyImage = "succeeded"; } catch (e) { calls.copyImage = `failed: ${errText(e)}`; throw e; }
    },
    goToSlide: async () => false,
    info: () => ({ kind: "browser", problem: null, officeHost: null, platform: null, version: null, view: "edit", viewSource: "browser", sets: {}, calls: { ...calls }, saveMs: null, clipboard: clip.ok, dialog: dlg.info }),
  };
}

function unavailableHost(problem, detail = "") {
  const calls = emptyCalls();
  return {
    kind: "powerpoint", problem, detail, settings: null, view: "read",
    viewKnown: Promise.resolve({ view: "read", source: "unknown" }),
    dialog: { available: false, messages: false, reason: "PowerPoint is not available" },
    openDialog: async () => { throw Object.assign(new Error("PowerPoint is not available"), { code: "missing" }); },
    resizeOwnShape: async () => ({ ok: false, reason: "PowerPoint is not available" }),
    placeLabelText: async () => ({ ok: false, reason: "PowerPoint is not available" }),
    onViewChanged: () => () => {},
    selectedFrame: async () => null,
    insertImage: async () => { throw new Error("PowerPoint is not available"); },
    copyImage: async () => { throw new Error("PowerPoint is not available"); },
    goToSlide: async () => false,
    info: () => ({ kind: "powerpoint", problem, officeHost: null, platform: null, version: null, view: "read", viewSource: "unknown", sets: {}, calls: { ...calls }, saveMs: null, clipboard: false, dialog: { available: false, messages: false, reason: "PowerPoint is not available" } }),
  };
}

const clockOf = (env) => () => (env.performance?.now ? env.performance.now() : Date.now());

async function officeHost(env, O, ready, viewTimeoutMs, readyMs = null) {
  const doc = O.context.document;
  const raw = doc.settings;
  const calls = emptyCalls();
  const clip = clipboardOf(env);
  const listeners = new Set();
  const now = clockOf(env);
  const host = { kind: "powerpoint", problem: null, view: "read" };
  let viewSource = "unknown", saveMs = null, viewMs = null;
  let known = null;
  host.viewKnown = new Promise((resolve) => { known = resolve; });
  const t0 = now();

  const setView = (v, source) => {
    const view = v === "read" ? "read" : "edit";
    viewSource = source;
    if (known) { const k = known; known = null; viewMs = now() - t0; k({ view, source }); }
    if (view === host.view) return;
    host.view = view;
    for (const fn of [...listeners]) { try { fn(view); } catch (e) { console.error("view listener failed", e); } }
  };

  host.settings = {
    get(k) { try { const v = raw.get(k); return v === undefined ? null : v; } catch (_) { return null; } },
    set(k, v) { raw.set(k, v); },
    remove(k) { try { raw.remove(k); } catch (_) { /* not there */ } },
    async save() {
      const t0 = now();
      try {
        await asyncCall(env, 60000, "saveAsync", (cb) => raw.saveAsync(cb));
        saveMs = now() - t0;
        calls.save = "succeeded";
      } catch (e) {
        saveMs = now() - t0;
        calls.save = `failed: ${errText(e)}`;
        throw e;
      }
    },
    async refresh() {
      if (typeof raw.refreshAsync !== "function") { calls.refresh = "refreshAsync is missing"; return false; }
      try {
        await asyncCall(env, 20000, "refreshAsync", (cb) => raw.refreshAsync(cb));
        calls.refresh = "succeeded";
        return true;
      } catch (e) {
        calls.refresh = `failed: ${errText(e)}`;
        return false;
      }
    },
  };

  host.onViewChanged = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  const supported = (name, version) => {
    try {
      const f = O.context.requirements?.isSetSupported;
      return typeof f === "function" ? !!f.call(O.context.requirements, name, version) : null;
    } catch (_) { return null; }
  };

  host.selectedFrame = async ({ aspect = null } = {}) => {
    const run = env.PowerPoint?.run;
    if (typeof run !== "function") { calls.selectedFrame = "PowerPoint.run is missing"; return null; }
    if (supported("PowerPointApi", "1.5") === false) { calls.selectedFrame = "PowerPointApi 1.5 is not supported"; return null; }
    try {
      const shapes = await limited(env, run.call(env.PowerPoint, async (ctx) => {
        const sel = ctx.presentation.getSelectedShapes();
        sel.load("items/left,items/top,items/width,items/height");
        await ctx.sync();
        return sel.items.map((s) => ({ left: +s.left, top: +s.top, width: +s.width, height: +s.height }));
      }), 5000, "getSelectedShapes: no answer from PowerPoint in 5 s");
      if (!Array.isArray(shapes) || shapes.length !== 1) {
        calls.selectedFrame = `${Array.isArray(shapes) ? shapes.length : 0} shapes selected`;
        return null;
      }
      const s = shapes[0];
      if (![s.left, s.top, s.width, s.height].every(Number.isFinite) || !(s.width > 0 && s.height > 0)) {
        calls.selectedFrame = "1 shape selected, without a size";
        return null;
      }
      if (aspect > 0 && Math.abs(s.width / s.height / aspect - 1) > 0.02) {
        calls.selectedFrame = `1 shape selected, of another shape (${pt(s.width)} × ${pt(s.height)} pt)`;
        return null;
      }
      calls.selectedFrame = `1 shape, ${pt(s.width)} × ${pt(s.height)} pt at (${pt(s.left)}, ${pt(s.top)})`;
      return s;
    } catch (e) {
      calls.selectedFrame = `failed: ${errText(e)}`;
      return null;
    }
  };

  host.insertImage = async (base64, { left = null, top = null, width, height } = {}) => {
    if (typeof doc.setSelectedDataAsync !== "function") {
      calls.insertImage = "setSelectedDataAsync is missing";
      throw new Error("setSelectedDataAsync is missing");
    }
    const opts = { coercionType: O.CoercionType?.Image ?? "image", imageWidth: width, imageHeight: height };
    if (Number.isFinite(left) && Number.isFinite(top)) { opts.imageLeft = left; opts.imageTop = top; }
    try {
      await asyncCall(env, 30000, "setSelectedDataAsync", (cb) => doc.setSelectedDataAsync(base64, opts, cb));
      calls.insertImage = `succeeded (${pt(width)} × ${pt(height)} pt${opts.imageLeft != null ? `, at (${pt(left)}, ${pt(top)})` : ""}, ${base64.length} characters)`;
    } catch (e) {
      calls.insertImage = `failed with ${base64.length} characters: ${errText(e)}`;
      throw e;
    }
  };

  host.copyImage = async (blob) => {
    try { await clip.write(blob); calls.copyImage = "succeeded"; } catch (e) { calls.copyImage = `failed: ${errText(e)}`; throw e; }
  };

  host.goToSlide = async (dir) => {
    if (typeof doc.goToByIdAsync !== "function") { calls.goToSlide = "goToByIdAsync is missing"; return false; }
    const next = dir !== "previous";
    const id = next ? O.Index?.Next ?? "next" : O.Index?.Previous ?? "previous";
    try {
      await asyncCall(env, 5000, "goToByIdAsync", (cb) => doc.goToByIdAsync(id, O.GoToType?.Index ?? "index", cb));
      calls.goToSlide = `succeeded (${next ? "next" : "previous"})`;
      return true;
    } catch (e) {
      calls.goToSlide = `failed: ${errText(e)}`;
      return false;
    }
  };

  const ui = O.context.ui;
  const hasDialog = !!ui && typeof ui.displayDialogAsync === "function";
  const set11 = supported("DialogApi", "1.1"), set12 = supported("DialogApi", "1.2");
  host.dialog = !hasDialog ? { available: false, messages: false, reason: "Office.context.ui.displayDialogAsync is missing" }
    : set11 === false ? { available: false, messages: false, reason: "DialogApi 1.1 is not supported" }
      : { available: true, messages: set12 !== false, reason: set12 === false ? "DialogApi 1.2 is not supported: no messages to the window (shared storage only)" : "Office dialog (DialogApi 1.1, messages: DialogApi 1.2)" };
  host.openDialog = (url, { size = 80 } = {}) => new Promise((resolve, reject) => {
    if (!host.dialog.available) { reject(Object.assign(new Error(host.dialog.reason), { code: "missing" })); return; }
    let abs = url;
    try { abs = new URL(url, env.location?.href).href; } catch (_) { abs = url; }
    const pct = Math.max(10, Math.min(100, Number(size) || 80));
    const opts = { width: pct, height: pct, displayInIframe: true };
    const ET = O.EventType || {};
    let answered = false, late = false;
    const limit = env.setTimeout(() => {
      if (answered) return;
      late = true;
      calls.dialog = "failed (timeout): no answer from Office";
      reject(Object.assign(new Error(`no answer from Office in ${Math.round(DIALOG_ANSWER_MS / 1000)} s`), { code: "timeout" }));
    }, DIALOG_ANSWER_MS);
    try {
      ui.displayDialogAsync(abs, opts, (r) => {
        answered = true;
        env.clearTimeout(limit);
        if (late) { try { r?.value?.close?.(); } catch (_) { /* gone */ } return; }
        if (!r || !(r.status === "succeeded" || r.status === 0) || !r.value) {
          const code = r?.error?.code ?? "failed";
          calls.dialog = `failed (${code}): ${errText(r?.error ?? "failed")}`;
          reject(Object.assign(new Error(errText(r?.error ?? "failed")), { code }));
          return;
        }
        const d = r.value;
        calls.dialog = `opened (${pct} %)`;
        const onMsg = new Set(), onEnd = new Set();
        let closed = false;
        try {
          d.addEventHandler(ET.DialogMessageReceived ?? "dialogMessageReceived", (arg) => {
            const m = arg?.message;
            if (typeof m !== "string") return;
            for (const fn of [...onMsg]) { try { fn(m); } catch (e) { console.error("dialog message", e); } }
          });
          d.addEventHandler(ET.DialogEventReceived ?? "dialogEventReceived", (arg) => {
            if (closed) return;
            closed = true;
            calls.dialog = `closed (${arg?.error ?? "?"})`;
            for (const fn of [...onEnd]) { try { fn(arg?.error ?? null); } catch (_) { /* display only */ } }
          });
        } catch (e) { calls.dialog = `opened; events failed: ${errText(e)}`; }
        resolve({
          send(text) {
            if (!host.dialog.messages || typeof d.messageChild !== "function") return false;
            try { d.messageChild(text); return true; } catch (e) { calls.dialog = `messageChild failed: ${errText(e)}`; return false; }
          },
          close() { closed = true; try { d.close(); } catch (_) { /* gone */ } calls.dialog = "closed by the viewer"; },
          onMessage(fn) { onMsg.add(fn); },
          onClosed(fn) { onEnd.add(fn); },
        });
      });
    } catch (e) {
      answered = true;
      env.clearTimeout(limit);
      calls.dialog = `failed: ${errText(e)}`;
      reject(Object.assign(e instanceof Error ? e : new Error(errText(e)), { code: e?.code ?? "failed" }));
    }
  });

  let ownId = null;
  host.noteOwnShape = (text) => { calls.ownShape = String(text); };
  host.resizeOwnShape = async ({ width, height } = {}, { expect = null, strict = false, quiet = false } = {}) => {
    const fail = (reason, before = null) => { if (!quiet) calls.ownShape = `failed: ${reason}`; return before ? { ok: false, reason, before } : { ok: false, reason }; };
    const run = env.PowerPoint?.run;
    if (typeof run !== "function") return fail("PowerPoint.run is missing");
    if (supported("PowerPointApi", "1.5") === false) return fail("PowerPointApi 1.5 is not supported");
    if (!(width > 0 && height > 0)) return fail("no size");
    const appType = env.PowerPoint?.ShapeType?.contentApp ?? "ContentApp";
    const holderType = env.PowerPoint?.ShapeType?.placeholder ?? "Placeholder";
    const aspect = env.innerWidth > 0 && env.innerHeight > 0 ? env.innerWidth / env.innerHeight : null;
    const sameAspect = (s) => !!aspect && s.width > 0 && s.height > 0 && Math.abs(s.width / s.height / aspect - 1) <= 0.02;
    const expects = expect ? (Array.isArray(expect) ? expect : [expect]) : null;
    const ofSize = (s) => !!expects && expects.some((e) => Math.abs(s.width - e.width) <= 1 && Math.abs(s.height - e.height) <= 1);
    const iw = env.innerWidth, ih = env.innerHeight;
    const frameLike = (s) => {
      if (!aspect || !(s.width > 0 && s.height > 0)) return false;
      const a = s.width / s.height, lo = ((iw - 1) / (ih + 1)) * 0.95, hi = ((iw + 1) / Math.max(ih - 1, 0.5)) * 1.05;
      return a >= lo && a <= hi;
    };
    const expected = strict ? (s) => ofSize(s) && frameLike(s) : (s) => !expects || ofSize(s) || sameAspect(s);
    let found = null;              // the size before, once the shape is chosen (kept for a late answer)
    try {
      const r = await limited(env, run.call(env.PowerPoint, async (ctx) => {
        const slides = ctx.presentation.getSelectedSlides();
        slides.load("items");
        const sel = ctx.presentation.getSelectedShapes();
        sel.load("items/id");
        await ctx.sync();
        if (!slides.items.length) return { reason: "no slide is selected" };
        const lists = slides.items.map((sl) => { const sh = sl.shapes; sh.load("items/id,items/type,items/left,items/top,items/width,items/height"); return sh; });
        await ctx.sync();
        const all = lists.flatMap((sh) => sh.items);
        let apps = all.filter((s) => s.type === appType);
        if (!apps.length && supported("PowerPointApi", "1.8") === true) {
          const holders = all.filter((s) => s.type === holderType);
          if (holders.length) {
            try {
              const fmts = holders.map((s) => { const f = s.placeholderFormat; f.load("containedType"); return f; });
              await ctx.sync();
              apps = holders.filter((s, i) => fmts[i].containedType === appType);
            } catch (_) { apps = []; }
          }
        }
        if (ownId) {
          const mine = apps.find((s) => s.id === ownId);
          if (!mine) return { reason: "the slide of this viewer is not selected" };
          if (strict && !ofSize(mine)) return { reason: "its box is not of a vignette's size: left as it is" };
          return resize(mine, "found before", apps.length);
        }
        if (!apps.length) return { reason: slides.items.length > 1 ? "no add-in shape on the selected slides" : "no add-in shape on this slide" };
        const selected = new Set(sel.items.map((s) => s.id));
        let mine = null, how = "";
        if (apps.length === 1) { mine = apps[0]; how = "the only add-in shape"; }
        if (!mine) { const chosen = apps.filter((s) => selected.has(s.id)); if (chosen.length === 1) { mine = chosen[0]; how = "the selected one"; } }
        if (!mine && strict) return { reason: `${apps.length} add-in shapes and none selected: left as it is` };
        if (!mine) {
          const same = apps.filter(sameAspect);
          if (same.length === 1) { mine = same[0]; how = "of the page's shape"; }
        }
        if (!mine) return { reason: `${apps.length} add-in shapes on ${slides.items.length > 1 ? "the selected slides" : "this slide"}; select this one first` };
        if (!expected(mine)) return { reason: "the add-in shape on this slide is not this viewer (another slide selected?)" };
        return resize(mine, how, apps.length);

        async function resize(shape, why, count) {
          const before = { left: +shape.left, top: +shape.top, width: +shape.width, height: +shape.height };
          found = before;
          if (Math.abs(before.width - width) < 0.05 && Math.abs(before.height - height) < 0.05) return { id: shape.id, before, how: why, count, unchanged: true };
          shape.width = width;
          shape.height = height;
          try { await ctx.sync(); } catch (e) {
            let now = null;
            try {
              shape.load("width,height");
              await ctx.sync();
              if (+shape.width > 0 && +shape.height > 0) now = { left: before.left, top: before.top, width: +shape.width, height: +shape.height };
            } catch (_) { now = null; }
            if (!now) return { reason: `PowerPoint refused ${pt(width)} × ${pt(height)} pt: ${errText(e)} (its box now: unknown)` };
            found = now;
            return { reason: `PowerPoint refused ${pt(width)} × ${pt(height)} pt: ${errText(e)}`, refused: true, before: now };
          }
          let after = { width, height };
          try {
            shape.load("width,height");
            await ctx.sync();
            if (+shape.width > 0 && +shape.height > 0) after = { width: +shape.width, height: +shape.height };
          } catch (_) { /* the size asked */ }
          return { id: shape.id, before, how: why, count, after };
        }
      }), 8000, "no answer from PowerPoint in 8 s");
      if (r?.refused) return { ...fail(r.reason, r.before), refused: true };
      if (!r || r.reason) return fail(r?.reason ?? "no answer");
      ownId = r.id;
      const after = r.after ?? { width, height };
      const kept = Math.abs(after.width - width) >= 0.05 || Math.abs(after.height - height) >= 0.05;
      if (!quiet) calls.ownShape = `${r.unchanged ? "kept" : "resized"} ${pt(r.before.width)} × ${pt(r.before.height)} → ${pt(after.width)} × ${pt(after.height)} pt${kept ? ` (asked ${pt(width)} × ${pt(height)})` : ""} (${r.how}; ${r.count} add-in shape${r.count === 1 ? "" : "s"})`;
      return { ok: true, before: r.before, after, unchanged: !!r.unchanged };
    } catch (e) {
      return fail(errText(e), found);
    }
  };

  host.placeLabelText = async (spec) => {
    const fail = (reason) => { calls.placeText = `failed: ${reason}`; return { ok: false, reason }; };
    const run = env.PowerPoint?.run;
    if (typeof run !== "function") return fail("PowerPoint.run is missing");
    if (supported("PowerPointApi", "1.5") === false) return fail("PowerPointApi 1.5 is not supported");
    if (!spec || typeof spec.text !== "string" || !spec.text) return fail("no text");
    const has18 = supported("PowerPointApi", "1.8") === true;
    const scripts = spec.runs?.some((r) => r.v) ?? false;
    const missing = has18 ? [] : [...(spec.strike ? ["strikethrough"] : []), ...(scripts ? ["subscript / superscript"] : [])];
    const appType = env.PowerPoint?.ShapeType?.contentApp ?? "ContentApp";
    try {
      const r = await limited(env, run.call(env.PowerPoint, async (ctx) => {
        const slides = ctx.presentation.getSelectedSlides();
        slides.load("items");
        const sel = ctx.presentation.getSelectedShapes();
        sel.load("items/id");
        await ctx.sync();
        if (!slides.items.length) return { reason: "no slide is selected" };
        const lists = slides.items.map((sl) => { const sh = sl.shapes; sh.load("items/id,items/type,items/left,items/top,items/width,items/height"); return sh; });
        await ctx.sync();
        const apps = lists.flatMap((sh) => sh.items.filter((x) => x.type === appType).map((x) => [x, sh]));
        const selected = new Set(sel.items.map((x) => x.id));
        let mine = ownId ? apps.find(([x]) => x.id === ownId) : null;
        if (ownId && !mine) return { reason: "the slide of this viewer is not selected" };
        if (!mine && apps.length === 1) mine = apps[0];
        if (!mine) { const chosen = apps.filter(([x]) => selected.has(x.id)); if (chosen.length === 1) mine = chosen[0]; }
        if (!mine) return { reason: apps.length ? `${apps.length} add-in shapes on this slide; select this one first` : "no add-in shape on this slide" };
        const [shape, shapes] = mine;
        const where = { left: +shape.left, top: +shape.top, width: Math.max(+shape.width, 4), height: Math.max(+shape.height, 4) };
        const tb = shapes.addTextBox(spec.text, where);
        try { tb.name = "Bohrrito label"; } catch (_) { /* a name is a nicety */ }
        const tf = tb.textFrame;
        try {
          tf.autoSizeSetting = "AutoSizeNone";
          tf.wordWrap = false;
          tf.verticalAlignment = "Middle";
          for (const side of ["leftMargin", "rightMargin", "topMargin", "bottomMargin"]) tf[side] = Math.max(0, +spec.pad || 0);
        } catch (_) { /* the text box's defaults */ }
        const font = tf.textRange.font;
        font.name = spec.font;
        font.size = spec.size;
        font.color = spec.color;
        font.bold = !!spec.bold;
        font.italic = !!spec.italic;
        font.underline = spec.underline ? "Single" : "None";
        try { tf.textRange.paragraphFormat.horizontalAlignment = spec.align; } catch (_) { /* left */ }
        try { if (spec.fill) tb.fill.setSolidColor(spec.fill); } catch (_) { /* no fill */ }
        await ctx.sync();
        let n = 0;
        for (const x of spec.runs || []) {
          const own = x.b !== !!spec.bold || x.i !== !!spec.italic || (has18 && x.v);
          if (!own || !(x.length > 0)) continue;
          const f = tf.textRange.getSubstring(x.start, x.length).font;
          if (x.b !== !!spec.bold) f.bold = x.b;
          if (x.i !== !!spec.italic) f.italic = x.i;
          if (has18 && x.v === "sub") f.subscript = true;
          if (has18 && x.v === "sup") f.superscript = true;
          n++;
        }
        if (has18 && spec.strike) tf.textRange.font.strikethrough = true;
        if (n || (has18 && spec.strike)) await ctx.sync();
        return { where, runs: n };
      }), 8000, "no answer from PowerPoint in 8 s");
      if (!r || r.reason) return fail(r?.reason ?? "no answer");
      calls.placeText = `placed (${pt(r.where.width)} × ${pt(r.where.height)} pt at (${pt(r.where.left)}, ${pt(r.where.top)}), ${r.runs} run${r.runs === 1 ? "" : "s"} styled${missing.length ? `; not supported: ${missing.join(", ")}` : ""})`;
      return { ok: true, where: r.where, missing };
    } catch (e) {
      return fail(errText(e));
    }
  };

  host.info = () => {
    const d = O.context.diagnostics || {};
    const sets = {};
    for (const [name, v] of REQUIREMENT_SETS) sets[`${name} ${v}`] = supported(name, v);
    return {
      kind: "powerpoint", problem: null,
      officeHost: String(d.host ?? ready?.host ?? O.context.host ?? "") || null,
      platform: String(d.platform ?? ready?.platform ?? O.context.platform ?? "") || null,
      version: String(d.version ?? "") || null,
      view: host.view, viewSource, sets, calls: { ...calls }, saveMs, clipboard: clip.ok,
      readyMs, refreshAvailable: typeof raw.refreshAsync === "function", dialog: { ...host.dialog }, viewMs,
    };
  };

  if (typeof doc.addHandlerAsync === "function") {
    try {
      doc.addHandlerAsync(O.EventType?.ActiveViewChanged ?? "activeViewChanged", (args) => setView(args?.activeView, "event"), (r) => {
        calls.viewEvent = r && (r.status === "succeeded" || r.status === 0) ? "registered" : `failed: ${errText(r?.error ?? "failed")}`;
      });
      if (calls.viewEvent === "not registered") calls.viewEvent = "asked";
    } catch (e) { calls.viewEvent = `failed: ${errText(e)}`; }
  } else calls.viewEvent = "addHandlerAsync is missing";

  if (typeof doc.getActiveViewAsync !== "function") {
    calls.activeView = "getActiveViewAsync is missing: edit view assumed";
    setView("edit", "assumed");
  } else {
    const asked = plainCall((cb) => doc.getActiveViewAsync(cb));
    calls.activeView = "asked (no answer yet)";
    const answer = (v, late) => {
      calls.activeView = `"${v}"${late ? " (late)" : ""}`;
      if (late || viewSource !== "event") setView(v, "getActiveViewAsync");
    };
    limited(env, asked, viewTimeoutMs, "no answer").then((v) => answer(v, false), (e) => {
      if (viewSource === "event") return;                  // the view is known from the event already
      if (errText(e) === "no answer") {
        calls.activeView = `no answer in ${Math.round(viewTimeoutMs / 1000)} s: edit view assumed`;
        asked.then((v) => answer(v, true), () => {});
      } else calls.activeView = `failed (${errText(e)}): edit view assumed`;
      setView("edit", "assumed");
    });
  }
  return host;
}

export async function detectHost({ hostInfo = false, timeoutMs = 5000, viewTimeoutMs = 4000, onWaiting = null, env = globalThis } = {}) {
  let O = null;
  try { O = env.Office; } catch (_) { O = null; }
  if (!O || typeof O.onReady !== "function") return hostInfo ? unavailableHost("office-missing") : browserHost(env);
  let ready = null;
  const now = clockOf(env);
  const t0 = now();
  if (hostInfo) {
    const t = env.setTimeout(() => { try { onWaiting?.(); } catch (_) { /* display only */ } }, timeoutMs);
    try { ready = await O.onReady(); } catch (e) { env.clearTimeout(t); return unavailableHost("office-failed", errText(e)); }
    env.clearTimeout(t);
  } else {
    try { ready = await limited(env, O.onReady(), timeoutMs, "no answer"); } catch (_) { ready = null; }
    if (!ready || !ready.host) return browserHost(env);
  }
  let doc = null;
  try { doc = O.context?.document; } catch (_) { doc = null; }
  if (!doc || !doc.settings || typeof doc.settings.get !== "function") return hostInfo ? unavailableHost("no-document") : browserHost(env);
  try {
    return await officeHost(env, O, ready, viewTimeoutMs, now() - t0);
  } catch (e) {
    return hostInfo ? unavailableHost("office-failed", errText(e)) : browserHost(env);
  }
}
