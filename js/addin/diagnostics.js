const yesNo = (v) => (v === true ? "yes" : v === false ? "no" : "unknown");
const seconds = (ms) => (Number.isFinite(ms) ? (ms / 1000).toFixed(3) : "?");
const group = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const ms = (x) => (Number.isFinite(x) ? String(Math.round(x)) : "–");

const OFFICE_TIMES = ["officeExecuteStart", "officeExecuteEnd", "hostInitializationStart", "hostInitializationEnd", "getAppContextStart", "getAppContextEnd", "createOMEnd", "officeOnReady"];
const MARKS = [["main", "main.js"], ["viewer", "viewer made"], ["office", "Office.onReady"], ["view", "view known"], ["settings", "settings read"],
  ["unpacked", "unpacked"], ["applied", "scene applied"], ["frame", "first scene frame"], ["canvas", "canvas shown"]];

export function startupLines(t) {
  if (!t) return ["Start-up times: –"];
  const lines = [];
  const kept = t.persisted ? ", a kept page shown again" : "";
  lines.push(`Start-up times (ms since the page started; start ${t.starts ?? "?"} in this web view${t.nav?.type ? `, ${t.nav.type}` : ""}${kept}):`);
  const n = t.nav;
  lines.push(`  page: ${n ? `service worker ${ms(n.workerStart)}, response ${ms(n.responseStart)}, DOM ready ${ms(n.domContentLoadedEventEnd)}` : "–"}`);
  const o = t.office && Object.entries(t.office);
  lines.push(`  office.js: ${o && o.length ? o.map(([k, v]) => `${k} ${ms(v)}`).join(", ") : "–"}${t.officeFile ? ` (${t.officeFile})` : ""}`);
  const m = t.marks || {};
  const parts = [];
  for (const [k, name] of MARKS) {
    if (!Number.isFinite(m[k])) continue;
    let extra = "";
    if (k === "view" && t.view) extra = ` (${t.view})`;
    if (k === "canvas" && t.reveal) extra = ` (${t.reveal})`;
    parts.push({ at: m[k], text: `${name} ${ms(m[k])}${extra}` });
  }
  for (const w of t.warm || []) {
    const what = w.skipped ? `skipped: ${w.skipped}` : `${w.programs != null ? `${w.programs} programs, ` : ""}${Number.isFinite(w.ms) ? `${ms(w.ms)} ms` : w.error ? `failed: ${w.error}` : "not done"}`;
    parts.push({ at: w.from, text: `warm-up ${w.what} ${ms(w.from)}–${ms(w.to)} (${what})` });
  }
  parts.sort((a, b) => a.at - b.at);
  lines.push(`  viewer: ${parts.length ? parts.map((x) => x.text).join(", ") : "–"}`);
  return lines;
}

export function startupTimes(timing, env = globalThis, lifecycle = []) {
  const t = { ...(timing || {}), marks: { ...(timing?.marks || {}) }, warm: (timing?.warm || []).map((w) => ({ ...w })), nav: null, office: null, officeFile: null };
  try {
    const e = env.performance?.getEntriesByType?.("navigation")?.[0];
    if (e) t.nav = { type: typeof e.type === "string" ? e.type : null, workerStart: e.workerStart, responseStart: e.responseStart, domContentLoadedEventEnd: e.domContentLoadedEventEnd };
  } catch (_) { t.nav = null; }
  try {
    const P = env.OSFPerformance;
    if (P && typeof P === "object") {
      const origin = Number(env.performance?.timeOrigin);
      const o = {};
      const names = new Set(OFFICE_TIMES);
      for (const k of Object.keys(P)) if (/(Start|End|Ready)$/.test(k)) names.add(k);
      for (const k of names) {
        let v = P[k];
        if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
        if (v > 1e11) { if (!Number.isFinite(origin)) continue; v -= origin; }
        o[k] = v;
      }
      t.office = Object.keys(o).length ? o : null;
      if (typeof P.hostSpecificFileName === "string" && /^[\w.-]{1,80}$/.test(P.hostSpecificFileName)) t.officeFile = P.hostSpecificFileName;
    }
  } catch (_) { t.office = null; }
  t.persisted = Array.isArray(lifecycle) && lifecycle.some((e) => e?.type === "pageshow" && e.persisted === true);
  return t;
}

export function reportText(d) {
  const h = d.host || {};
  const c = h.calls || {};
  const lines = [];
  const add = (label, value) => lines.push(`${label}: ${value}`);
  lines.push("Bohrrito viewer — diagnostics");
  lines.push("");
  add("Viewer", `${d.version ?? "?"} (build ${d.build ?? "?"})`);
  add("Host", h.kind === "powerpoint"
    ? `PowerPoint add-in${h.problem ? ` — not available (${h.problem})` : ""}`
    : "browser (not started by PowerPoint)");
  add("Started by Office", `${yesNo(!!d.startedByOffice)}${Number.isFinite(h.readyMs) ? ` (Office.onReady() after ${Math.round(h.readyMs)} ms)` : ""}`);
  add("Office host / platform / version", `${h.officeHost ?? "–"} / ${h.platform ?? "–"} / ${h.version ?? "–"}`);
  const sets = Object.entries(h.sets || {});
  add("Requirement sets", sets.length ? sets.map(([k, v]) => `${k} ${yesNo(v)}`).join(", ") : "–");
  add("Active view", `${h.view ?? "–"} (from: ${h.viewSource ?? "–"}; getActiveViewAsync: ${c.activeView ?? "–"}; view-change event: ${c.viewEvent ?? "–"})`);
  add("Window", `${d.frame?.w ?? "?"} × ${d.frame?.h ?? "?"} px, devicePixelRatio ${d.frame?.dpr ?? "?"}`);
  lines.push("");
  const s = d.stored || {};
  add("Stored in the slide", `${group(s.pieces)} pieces, ${group(s.chars)} characters (index: ${yesNo(s.index)}, saved view: ${yesNo(s.view)})`);
  add("Structure shown", `${d.phase ?? "–"}${s.shown ? (s.verified === true ? "; saved and read back from PowerPoint" : s.verified === null ? "; saved (PowerPoint's copy is checked at the next start)" : "; saved") : ""}`);
  add("Last save()", `${Number.isFinite(h.saveMs) ? `${Math.round(h.saveMs)} ms` : "–"} — ${c.save ?? "–"}`);
  add("refresh()", `${h.refreshAvailable === true ? "available" : h.refreshAvailable === false ? "not available (refreshAsync is missing)" : "–"} — last: ${c.refresh ?? "–"}`);
  lines.push("");
  add("Picture: frame of the viewer (getSelectedShapes)", d.selectedFrame ?? c.selectedFrame ?? "–");
  add("Picture: on the slide (setSelectedDataAsync)", c.insertImage ?? "–");
  add("Picture: clipboard API", `${yesNo(h.clipboard)} — last copy: ${c.copyImage ?? "–"}`);
  add("Picture: last result", d.picture ?? "–");
  add("Slide show keys (goToByIdAsync)", c.goToSlide ?? "–");
  const dl = h.dialog;
  add("Window (Open in a window)", `${dl ? (dl.available ? "available" : "not available") + ` — ${dl.reason ?? "–"}` : "–"}; ${d.window ?? "–"}; last dialog call: ${c.dialog ?? "–"}`);
  const vg = d.vignette;
  const full = vg?.full ? `, the box was ${Math.round(vg.full.width * 10) / 10} × ${Math.round(vg.full.height * 10) / 10} pt` : "";
  add("Vignette", `${vg ? (vg.on ? `on (${vg.look}${vg.look === "view" || vg.look === "xyz" ? ` ${vg.size ?? "?"} pt ${vg.tone ?? "?"} ${vg.sat ?? "?"}` : ""}, ${vg.bg}${full})` : `off (look ${vg.look}, ${vg.bg})`) : "–"}; own shape: ${c.ownShape ?? "–"}`);
  const lb = vg?.label;
  if (lb) {
    const bx = lb.box ? `box ${Math.round(lb.box.width * 10) / 10} × ${Math.round(lb.box.height * 10) / 10} pt, ${lb.box.lines?.length ?? "?"} line(s)` : "box not measured";
    add("Vignette label", `${lb.font ?? "Segoe UI"} ${lb.size ?? 12} pt${lb.b ? " bold" : ""}${lb.i ? " italic" : ""}${lb.u ? " underline" : ""}${lb.s ? " strikethrough" : ""}, ${lb.align ?? "center"}, ${bx}`);
  }
  add("Place as PowerPoint text", `${c.placeText ?? "–"}${d.labelText && d.labelText !== "not used yet" ? `; ${d.labelText}` : ""}`);
  const vb = d.vibration;
  const cm = (f) => `${Math.round(Math.abs(f))}${f < 0 ? "i" : ""} cm⁻¹`;
  add("Vibration", !vb ? "–" : vb.now === "none" || vb.now == null ? "none in this scene"
    : `${Number.isInteger(vb.index) ? `mode ${vb.index}, ` : ""}${Number.isFinite(vb.freq) ? cm(vb.freq) : "?"}; ${vb.now}; amplitude ${vb.amp ?? 1}×${d.spinQuality?.frames === "moving" ? "; moving frames" : ""}`);
  add("File input", d.fileInput ?? "–");
  lines.push("");
  add("Cross-origin hosts", d.hosts?.length ? d.hosts.join(", ") : "none");
  const o = d.offline;
  if (o && o.state !== "not-available") {
    if (o.officeHosts?.length) add("Hosts kept for offline use", o.officeHosts.join(", "));
    if (o.otherHosts?.length) add("Hosts not kept for offline use", `${o.otherHosts.join(", ")} (not counted in the offline status)`);
  }
  add("Service worker", o
    ? `${o.worker} — offline copy: ${o.text} (site cache: ${o.site?.files ?? 0} files; Office cache: ${o.office?.stored ?? 0} of ${o.office?.wanted ?? 0} files${o.error ? `; ${o.error}` : ""})`
    : "not available here");
  const w = o?.reply;
  if (w && typeof w === "object") {
    add("Service worker's own count", `build ${w.build ?? "?"}: ${w.siteCached ?? "?"} of ${w.siteFiles ?? "?"} site files, office.js ${yesNo(w.officeJs)}, ${w.officeEntries ?? "?"} Office files stored`);
  }
  add("WebGL", d.webgl ? `${d.webgl.webgl2 ? "WebGL2" : "no WebGL2 (2-D drawing)"} — ${d.webgl.renderer || "unknown renderer"}${d.webgl.software ? " (software rendering: reduced quality)" : ""}` : "–");
  const cv = d.canvas;
  add("Canvas", cv ? `${cv.w ?? "?"} × ${cv.h ?? "?"} device px; supersampling of the last frame: ${Number.isFinite(cv.supersample) ? cv.supersample : "–"}` : "–");
  const q = d.spinQuality;
  const slowMs = Number.isFinite(q?.slowMs) ? q.slowMs : 25;
  const slow = (q?.intervals || []).filter((x) => x > slowMs);
  const base = Number.isFinite(q?.baseMs) ? `; the display's own frame interval ${q.baseMs} ms` : "";
  const ss = Number.isFinite(q?.supersample) ? `; supersampling before the switch: ${q.supersample}` : "";
  add("Slow rotation frames", q?.frames === "moving"
    ? `moving frames since ${seconds(q.at)} s (${slow.length} of the last ${(q.intervals || []).length} frame intervals over ${slowMs} ms: ${slow.map((x) => Math.round(x)).join(", ")} ms${base}${ss})`
    : q ? "still quality (the frame rate kept up)" : "–");
  lines.push("");
  lines.push(...startupLines(d.startup));
  const life = Array.isArray(d.lifecycle) ? d.lifecycle : [];
  lines.push("");
  lines.push(`Page events (last ${life.length}, seconds since the page started):`);
  if (!life.length) lines.push("  none");
  for (const e of life) {
    const rest = Object.entries(e).filter(([k]) => k !== "t" && k !== "type")
      .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(",") : v}`).join(" ");
    lines.push(`  ${seconds(e.t).padStart(8)} s  ${e.type}${rest ? ` ${rest}` : ""}`);
  }
  return lines.join("\n");
}

export async function collectReport({ host = null, state = null, version = null, query = null, storageStats = null, viewer = null, offline = null, env = globalThis } = {}) {
  const d = {
    version: version?.VERSION ?? null, build: version?.BUILD ?? null, startedByOffice: !!query?.hostInfo,
    host: null, frame: null, stored: null, selectedFrame: null, hosts: [], offline: null, webgl: null,
    fileInput: state?.fileInput ?? null, picture: state?.picture ?? null, phase: state?.phase ?? null,
    canvas: null, spinQuality: state?.spinQuality ?? null, window: state?.windowText ?? null,
    vignette: state?.vignette ? { ...state.vignette } : null, vibration: state?.vib ? { ...state.vib } : null,
    labelText: state?.labelText ?? null,
    lifecycle: Array.isArray(state?.lifecycle) ? state.lifecycle.map((e) => ({ ...e })) : [],
    startup: null,
  };
  try { d.startup = startupTimes(state?.timing ?? null, env, d.lifecycle); } catch (_) { d.startup = null; }
  try {
    const cv = viewer?.canvas;
    const ss = viewer?.info?.supersample;
    d.canvas = cv ? { w: cv.width, h: cv.height, supersample: Number.isFinite(ss) ? ss : null } : null;
  } catch (_) { d.canvas = null; }
  try { d.frame = { w: env.innerWidth, h: env.innerHeight, dpr: env.devicePixelRatio }; } catch (_) { d.frame = null; }
  if (host && !host.problem && host.kind === "powerpoint") {
    try {
      const w = env.innerWidth, h = env.innerHeight;
      await host.selectedFrame({ aspect: w > 0 && h > 0 ? w / h : null });
    } catch (_) { /* reported by info() */ }
  }
  try { d.host = host ? host.info() : null; } catch (_) { d.host = null; }
  d.selectedFrame = d.host?.calls?.selectedFrame ?? null;
  try {
    const st = host?.settings && storageStats ? storageStats(host.settings) : null;
    d.stored = st ? { ...st, shown: !!state?.stored, verified: state?.verified ?? null } : null;
  } catch (_) { d.stored = null; }
  try { d.offline = offline ? await offline.status() : null; } catch (_) { d.offline = null; }
  d.hosts = d.offline?.hosts ?? [];
  try { d.webgl = viewer?.info ? { webgl2: !!viewer.info.webgl2, renderer: String(viewer.info.renderer || ""), software: !!viewer.info.software } : null; } catch (_) { d.webgl = null; }
  return d;
}
