export const PIECE_CHARS = 200_000;
export const RECORD_MAX_MS = 120_000;
export const DB_NAME = "bohrrito-viewer-handover";
export const STORE_NAME = "scenes";
const TYPES = new Set(["ready", "got", "done", "close", "key", "vignette", "head", "piece",
  "file", "file-head", "file-piece", "file-want", "file-got", "opened"]);
export const fileKey = (token) => `${token}.file`;

export function encode(msg) { return JSON.stringify(msg); }
export function decode(text) {
  if (typeof text !== "string" || text.length < 2 || text[0] !== "{") return null;
  let m = null;
  try { m = JSON.parse(text); } catch (_) { return null; }
  return m && typeof m === "object" && TYPES.has(m.t) && typeof m.k === "string" ? m : null;
}

export function splitText(text, size = PIECE_CHARS) {
  const s = String(text ?? "");
  const n = Math.max(1, size | 0);
  const out = [];
  for (let o = 0; o < s.length; o += n) out.push(s.slice(o, o + n));
  return out.length ? out : [""];
}

export const hex8 = (n) => (n >>> 0).toString(16).padStart(8, "0");
export function newToken(random = null) {
  const r = random || (() => {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0];
    return Math.floor(Math.random() * 4294967296);
  });
  return hex8(r()) + hex8(r());
}

export function createReceiver({ base64ToBytes, crc32 }) {
  let head = null, parts = [], error = null;
  return {
    head(m) {
      if (!m || !Number.isInteger(m.pieces) || m.pieces < 1 || !Number.isInteger(m.chars) || m.chars < 0
        || !Number.isInteger(m.bytes) || typeof m.crc !== "string" || !m.meta || typeof m.meta !== "object") { error = "the first message is not readable"; return false; }
      head = m; parts = []; error = null;
      return true;
    },
    piece(m) {
      if (!head) return { ok: false, i: m?.i ?? -1, complete: false };
      if (m?.i !== parts.length || typeof m.data !== "string") { error = `piece ${(m?.i ?? 0) + 1} came out of order`; return { ok: false, i: m?.i ?? -1, complete: false }; }
      parts.push(m.data);
      return { ok: true, i: m.i, complete: parts.length === head.pieces };
    },
    result() {
      if (error) return { ok: false, error };
      if (!head || parts.length !== head.pieces) return { ok: false, error: "incomplete" };
      const text = parts.join("");
      if (text.length !== head.chars) return { ok: false, error: `${text.length} characters instead of ${head.chars}` };
      let bytes = null;
      try { bytes = base64ToBytes(text); } catch (_) { bytes = null; }
      if (!bytes || bytes.length !== head.bytes) return { ok: false, error: "the length of the bytes differs" };
      if (hex8(crc32(bytes)) !== head.crc) return { ok: false, error: "the checksum differs" };
      return { ok: true, bytes, meta: head.meta };
    },
  };
}

export function createStore({ indexedDB = null, now = () => Date.now(), timeoutMs = 4000 } = {}) {
  const idb = indexedDB && typeof indexedDB.open === "function" ? indexedDB : null;
  let opening = null;
  const limited = (p) => new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, timeoutMs);
    p.then((v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } }, () => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
  });
  function db() {
    if (!idb) return Promise.resolve(null);
    if (!opening) {
      opening = limited(new Promise((resolve, reject) => {
        let rq;
        try { rq = idb.open(DB_NAME, 1); } catch (e) { reject(e); return; }
        rq.onupgradeneeded = () => { try { rq.result.createObjectStore(STORE_NAME); } catch (_) { /* there */ } };
        rq.onsuccess = () => {
          const d = rq.result;
          try { d.onclose = () => { opening = null; }; d.onversionchange = () => { try { d.close(); } catch (_) { /* closed */ } opening = null; }; } catch (_) { /* old engine */ }
          resolve(d);
        };
        rq.onerror = () => reject(rq.error);
        rq.onblocked = () => reject(new Error("blocked"));
      })).then((d) => { if (!d) opening = null; return d; });
    }
    return opening;
  }
  async function step(mode, make) {
    const d = await db();
    if (!d) return null;
    return limited(new Promise((resolve, reject) => {
      let tx, rq;
      try { tx = d.transaction(STORE_NAME, mode); rq = make(tx.objectStore(STORE_NAME)); } catch (e) { opening = null; reject(e); return; }
      let value;
      rq.onsuccess = () => { value = rq.result; };
      tx.oncomplete = () => resolve(value === undefined ? true : value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    }));
  }
  return {
    available: !!idb,
    async put(token, record) {
      const r = await step("readwrite", (s) => s.put({ ...record, at: now() }, token));
      return r != null;
    },
    async take(token) {
      const rec = await step("readonly", (s) => s.get(token));
      if (!rec || rec === true || typeof rec !== "object") return null;
      await step("readwrite", (s) => s.delete(token));
      return rec;
    },
    async remove(token) { return (await step("readwrite", (s) => s.delete(token))) != null; },
    async sweep() {
      const keys = await step("readonly", (s) => s.getAllKeys());
      if (!Array.isArray(keys)) return 0;
      let n = 0;
      for (const k of keys) {
        const rec = await step("readonly", (s) => s.get(k));
        if (!rec || typeof rec !== "object" || !(now() - (rec.at || 0) < RECORD_MAX_MS)) { await step("readwrite", (s) => s.delete(k)); n++; }
      }
      return n;
    },
  };
}
