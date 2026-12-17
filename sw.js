"use strict";

const BUILD = {
 "version": "1.5.1",
 "build": "043587980d49",
 "cache": "bohrrito-viewer-043587980d49",
 "files": [
  "README.md",
  "css/viewer.css",
  "css/window.css",
  "data/elements.json",
  "icons/icon-32.png",
  "icons/icon-64.png",
  "icons/icon-80.png",
  "index.html",
  "install/bohrrito-viewer.xml",
  "js/addin/diagnostics.js",
  "js/addin/handover.js",
  "js/addin/host.js",
  "js/addin/label_editor.js",
  "js/addin/main.js",
  "js/addin/measure.js",
  "js/addin/overlays.js",
  "js/addin/pick.js",
  "js/addin/picture.js",
  "js/addin/popout.js",
  "js/addin/scene_view.js",
  "js/addin/sheet.js",
  "js/addin/startup.js",
  "js/addin/storage.js",
  "js/addin/sw_register.js",
  "js/addin/ui.js",
  "js/addin/version.js",
  "js/addin/vignette.js",
  "js/addin/window_main.js",
  "js/addin/window_view.js",
  "js/addin/xyz.js",
  "js/core/app.js",
  "js/core/legacy_names.js",
  "js/features/topology/meshes.js",
  "js/model/adp.js",
  "js/model/bohrview.js",
  "js/model/cell.js",
  "js/model/elements.js",
  "js/model/radii.js",
  "js/render/camera.js",
  "js/render/cells.js",
  "js/render/dashes.js",
  "js/render/dots.js",
  "js/render/ellipsoids.js",
  "js/render/export.js",
  "js/render/fallback2d.js",
  "js/render/geometry.js",
  "js/render/gl.js",
  "js/render/interaction.js",
  "js/render/materials.js",
  "js/render/math.js",
  "js/render/overlay.js",
  "js/render/picking.js",
  "js/render/shaders/atoms.js",
  "js/render/shaders/bonds.js",
  "js/render/shaders/bubble.js",
  "js/render/shaders/common.js",
  "js/render/shaders/dash.js",
  "js/render/shaders/fused.js",
  "js/render/shaders/lines.js",
  "js/render/shaders/mesh.js",
  "js/render/shaders/post.js",
  "js/render/styles.js",
  "js/render/viewer.js",
  "sample/example.bohrview",
  "window.html"
 ],
 "officeHosts": [
  "appsforoffice.microsoft.com"
 ],
 "officeJs": "https://appsforoffice.microsoft.com/lib/1/hosted/office.js"
};

const SITE_CACHE = BUILD.cache;
const OFFICE_CACHE = "bohrrito-viewer-office";
const SITE_CACHE_NAME = /^bohrrito-viewer-[0-9a-f]{12}$/;
const OFFICE_HOSTS = new Set(BUILD.officeHosts);
const OFFICE_LIMIT = 60;            // entries of the office cache; above it the cache is emptied and filled again
const NETWORK_LIMIT_MS = 4000;      // an Office host that does not answer in this time: the stored copy is used
const SCOPE = new URL("./", self.location.href).href;

const siteUrl = (path) => new URL(path, SCOPE).href;
const usable = (res) => !!res && (res.ok || res.type === "opaque");

async function installSite() {
  const cache = await caches.open(SITE_CACHE);
  await Promise.all(BUILD.files.map(async (path) => {
    const url = siteUrl(path);
    const res = await fetch(new Request(url, { cache: "reload" }));
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    await cache.put(url, res);
  }));
}

async function storeOffice(urls) {
  const cache = await caches.open(OFFICE_CACHE);
  let stored = 0;
  await Promise.all(urls.map(async (url) => {
    try {
      if (await cache.match(url, { ignoreVary: true })) { stored += 1; return; }
      const res = await fetch(new Request(url, { mode: "no-cors" }));
      if (usable(res)) { await cache.put(url, res); stored += 1; }
    } catch (_) { /* offline or refused: counted as not stored */ }
  }));
  return stored;
}

self.addEventListener("install", (event) => {
  event.waitUntil(installSite().then(() => storeOffice([BUILD.officeJs])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (SITE_CACHE_NAME.test(name) && name !== SITE_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function fromSite(request, url) {
  const cache = await caches.open(SITE_CACHE);
  let key = request;
  if (request.mode === "navigate") {
    const plain = new URL(url.href);
    plain.search = "";
    plain.hash = "";
    key = plain.href === SCOPE ? siteUrl("index.html") : plain.href;
  }
  const hit = await cache.match(key, { ignoreVary: true });
  return hit || fetch(request);
}

async function keepOffice(request, response) {
  const cache = await caches.open(OFFICE_CACHE);
  await cache.put(request, response);
  if ((await cache.keys()).length > OFFICE_LIMIT) await caches.delete(OFFICE_CACHE);
}

async function fromOffice(event, request) {
  const network = fetch(request).then((res) => {
    if (usable(res)) event.waitUntil(keepOffice(request, res.clone()).catch(() => {}));
    return res;
  });
  const late = new Promise((resolve) => { setTimeout(resolve, NETWORK_LIMIT_MS, null); });
  let first = null;
  try { first = await Promise.race([network, late]); } catch (_) { first = null; }
  if (usable(first)) return first;
  const cache = await caches.open(OFFICE_CACHE);
  const stored = await cache.match(request, { ignoreVary: true });
  if (stored) {
    network.catch(() => {});
    return stored;
  }
  return first || network;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.origin === self.location.origin) {
    if (url.href.startsWith(SCOPE)) event.respondWith(fromSite(request, url));
  } else if (url.protocol === "https:" && OFFICE_HOSTS.has(url.hostname)) {
    event.respondWith(fromOffice(event, request));
  }
});

function officeUrls(list) {
  const out = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    if (typeof item !== "string" || out.size >= OFFICE_LIMIT) continue;
    let url;
    try { url = new URL(item); } catch (_) { continue; }
    if (url.protocol === "https:" && OFFICE_HOSTS.has(url.hostname)) out.add(url.href);
  }
  return [...out];
}

async function status() {
  let siteCached = 0;
  if (await caches.has(SITE_CACHE)) {
    const cache = await caches.open(SITE_CACHE);
    const have = new Set((await cache.keys()).map((r) => r.url));
    siteCached = BUILD.files.filter((path) => have.has(siteUrl(path))).length;
  }
  let officeJs = false;
  let officeEntries = 0;
  if (await caches.has(OFFICE_CACHE)) {
    const cache = await caches.open(OFFICE_CACHE);
    officeJs = !!(await cache.match(BUILD.officeJs, { ignoreVary: true }));
    officeEntries = (await cache.keys()).length;
  }
  return { version: BUILD.version, build: BUILD.build, cache: SITE_CACHE, siteFiles: BUILD.files.length, siteCached,
           officeJs, officeEntries, officeHosts: [...OFFICE_HOSTS].sort() };
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "office-urls" && data.type !== "status") return;
  event.waitUntil((async () => {
    const urls = data.type === "office-urls" ? officeUrls(data.urls) : [];
    const stored = urls.length ? await storeOffice(urls) : 0;
    const state = await status();
    const answer = { type: data.type, ...state, reported: urls.length, stored,
                     ready: state.siteCached === state.siteFiles && state.officeJs && stored === urls.length };
    const target = (event.ports && event.ports[0]) || event.source;
    if (target) target.postMessage(answer);
  })());
});
