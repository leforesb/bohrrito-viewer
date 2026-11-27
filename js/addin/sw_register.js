export const OFFICE_JS = "https://appsforoffice.microsoft.com/lib/1/hosted/office.js";
export const SITE_CACHE_RE = /^bohrrito-viewer-[0-9a-f]{12}$/;
export const OFFICE_CACHE = "bohrrito-viewer-office";

const LABELS = {
  ready: "ready",
  "office-missing": "viewer ready, Office files missing",
  installing: "installing",
  "not-available": "not available here",
};
export const statusLabel = (state) => LABELS[state] || LABELS["not-available"];

export function crossOriginUrls(entries, origin) {
  const out = [];
  for (const e of entries || []) {
    const name = typeof e === "string" ? e : e?.name;
    if (typeof name !== "string" || !name.startsWith("https://")) continue;
    let u = null;
    try { u = new URL(name); } catch (_) { continue; }
    if (u.origin === origin) continue;
    u.hash = "";
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out;
}

export function hostNames(urls) {
  const set = new Set();
  for (const u of urls || []) { try { set.add(new URL(u).host); } catch (_) { /* not an address */ } }
  return [...set].sort();
}

export function onHosts(urls, hosts) {
  const names = new Set(hosts || []);
  const out = [];
  for (const u of urls || []) {
    let url = null;
    try { url = new URL(u); } catch (_) { continue; }
    if (url.protocol === "https:" && names.has(url.hostname)) out.push(u);
  }
  return out;
}

function hostList(value) {
  if (!Array.isArray(value)) return null;
  const out = value.filter((h) => typeof h === "string" && /^[A-Za-z0-9.-]{1,253}$/.test(h));
  return out.length ? [...new Set(out)].sort() : null;
}

export function createOfflineCopy({ env = globalThis, swUrl = "sw.js", officeHosts = null } = {}) {
  let reg = null, error = null, reply = null, sentTo = null;
  let hosts = hostList(officeHosts) || [new URL(OFFICE_JS).hostname];
  const answered = (data) => {
    reply = data ?? null;
    hosts = hostList(reply?.officeHosts) || hosts;
  };
  let last = { state: "not-available", text: LABELS["not-available"] };
  const sw = () => { try { return env.navigator?.serviceWorker || null; } catch (_) { return null; } };
  const origin = () => { try { return env.location?.origin || ""; } catch (_) { return ""; } };

  function resourceUrls() {
    let entries = [];
    try { entries = env.performance?.getEntriesByType?.("resource") || []; } catch (_) { entries = []; }
    return crossOriginUrls(entries, origin());
  }

  function ask(message, waitMs = 0) {
    const c = sw()?.controller;
    if (!c) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const end = (v) => { if (!done) { done = true; resolve(v); } };
      try {
        if (typeof env.MessageChannel === "function") {
          const ch = new env.MessageChannel();
          ch.port1.onmessage = (e) => { answered(e.data); end(true); };
          c.postMessage(message, [ch.port2]);
        } else c.postMessage(message);
      } catch (_) { end(false); return; }
      if (waitMs > 0 && typeof env.setTimeout === "function") env.setTimeout(() => end(false), waitMs);
      else end(false);
    });
  }

  function send() {
    const c = sw()?.controller;
    if (!c || c === sentTo) return;
    sentTo = c;
    ask({ type: "office-urls", urls: resourceUrls() });
  }

  async function status() {
    const s = sw();
    const loaded = resourceUrls();
    const out = { state: "not-available", text: "", worker: "none", site: { caches: 0, files: 0 }, office: { stored: 0, wanted: 0 }, hosts: hostNames(loaded), officeHosts: [...hosts], otherHosts: [], reply, error };
    const others = () => { const kept = new Set(onHosts(loaded, hosts)); return hostNames(loaded.filter((u) => !kept.has(u))); };
    out.otherHosts = others();
    if (!s || !reg) { out.text = statusLabel(out.state); last = out; return out; }
    await ask({ type: "status" }, 800);
    out.reply = reply;
    out.officeHosts = [...hosts];                        // the worker's own list, when it answered
    out.otherHosts = others();
    out.worker = reg.active ? "active" : reg.waiting ? "waiting" : reg.installing ? "installing" : "none";
    if (reg.active && reg.waiting) out.worker = "active, a new version is waiting";
    const wanted = [OFFICE_JS, ...onHosts(loaded, hosts).filter((u) => u !== OFFICE_JS)];
    out.office.wanted = wanted.length;
    try {
      const names = await env.caches.keys();
      for (const name of names) {
        if (!SITE_CACHE_RE.test(name)) continue;
        out.site.caches++;
        const keys = await (await env.caches.open(name)).keys();
        out.site.files = Math.max(out.site.files, keys.length);
      }
      if (names.includes(OFFICE_CACHE)) {
        const cache = await env.caches.open(OFFICE_CACHE);
        for (const u of wanted) { if (await cache.match(u)) out.office.stored++; }
      }
    } catch (e) { out.error = String(e?.message ?? e).slice(0, 160); }
    const incomplete = reply && Number.isFinite(reply.siteFiles) && Number.isFinite(reply.siteCached) && reply.siteCached < reply.siteFiles;
    if (!reg.active || !out.site.files || incomplete) out.state = "installing";
    else out.state = out.office.stored >= out.office.wanted ? "ready" : "office-missing";
    out.text = statusLabel(out.state);
    last = out;
    return out;
  }

  async function register() {
    const s = sw();
    if (!s || typeof s.register !== "function" || !env.caches) return status();
    try {
      reg = await s.register(swUrl);
    } catch (e) {
      reg = null;
      error = String(e?.message ?? e).slice(0, 160);
      return status();
    }
    try {
      s.addEventListener?.("controllerchange", () => { send(); });
      s.addEventListener?.("message", (e) => { if (e?.data && e.data.type === "office-urls") answered(e.data); });
    } catch (_) { /* no events */ }
    send();
    return status();
  }

  async function checkForUpdate() {
    if (!reg) return "Updates are not available here.";
    try { await reg.update(); } catch (_) { return "The update could not be checked (no connection?)."; }
    await status();
    return reg.installing || reg.waiting
      ? "A new version is ready: it is used the next time the presentation is opened."
      : "This is the latest version.";
  }

  return { register, status, statusText: () => last.text, checkForUpdate };
}
