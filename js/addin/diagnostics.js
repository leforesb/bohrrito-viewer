const yesNo = (v) => (v === true ? "yes" : v === false ? "no" : "unknown");
const group = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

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
  return lines.join("\n");
}

export async function collectReport({ host = null, state = null, version = null, query = null, storageStats = null, viewer = null, offline = null, env = globalThis } = {}) {
  const d = {
    version: version?.VERSION ?? null, build: version?.BUILD ?? null, startedByOffice: !!query?.hostInfo,
    host: null, frame: null, stored: null, selectedFrame: null, hosts: [], offline: null, webgl: null,
    fileInput: state?.fileInput ?? null, picture: state?.picture ?? null, phase: state?.phase ?? null,
  };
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
