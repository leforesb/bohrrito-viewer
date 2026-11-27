export const REQUIREMENT_SETS = Object.freeze([
  ["PowerPointApi", "1.1"], ["PowerPointApi", "1.2"], ["PowerPointApi", "1.3"], ["PowerPointApi", "1.4"],
  ["PowerPointApi", "1.5"], ["PowerPointApi", "1.6"], ["PowerPointApi", "1.7"], ["PowerPointApi", "1.8"],
  ["ImageCoercion", "1.1"], ["ActiveView", "1.1"],
]);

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
});

function browserHost(env) {
  const calls = emptyCalls();
  const clip = clipboardOf(env);
  return {
    kind: "browser", problem: null, settings: memorySettings(), view: "edit",
    onViewChanged: () => () => {},
    selectedFrame: async () => null,
    insertImage: async () => { throw new Error("not in PowerPoint"); },
    async copyImage(blob) {
      try { await clip.write(blob); calls.copyImage = "succeeded"; } catch (e) { calls.copyImage = `failed: ${errText(e)}`; throw e; }
    },
    goToSlide: async () => false,
    info: () => ({ kind: "browser", problem: null, officeHost: null, platform: null, version: null, view: "edit", viewSource: "browser", sets: {}, calls: { ...calls }, saveMs: null, clipboard: clip.ok }),
  };
}

function unavailableHost(problem, detail = "") {
  const calls = emptyCalls();
  return {
    kind: "powerpoint", problem, detail, settings: null, view: "read",
    onViewChanged: () => () => {},
    selectedFrame: async () => null,
    insertImage: async () => { throw new Error("PowerPoint is not available"); },
    copyImage: async () => { throw new Error("PowerPoint is not available"); },
    goToSlide: async () => false,
    info: () => ({ kind: "powerpoint", problem, officeHost: null, platform: null, version: null, view: "read", viewSource: "unknown", sets: {}, calls: { ...calls }, saveMs: null, clipboard: false }),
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
  let viewSource = "unknown", saveMs = null;

  const setView = (v, source) => {
    const view = v === "read" ? "read" : "edit";
    viewSource = source;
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
      readyMs, refreshAvailable: typeof raw.refreshAsync === "function",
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
    try {
      const v = await limited(env, asked, viewTimeoutMs, "no answer");
      calls.activeView = `"${v}"`;
      setView(v, "getActiveViewAsync");
    } catch (e) {
      if (errText(e) === "no answer") {
        calls.activeView = `no answer in ${Math.round(viewTimeoutMs / 1000)} s: edit view assumed`;
        asked.then((v) => { calls.activeView = `"${v}" (late)`; setView(v, "getActiveViewAsync"); }, () => {});
      } else calls.activeView = `failed (${errText(e)}): edit view assumed`;
      setView("edit", "assumed");
    }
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
