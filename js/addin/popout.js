export const READY_MS = 30_000;
export const ANSWER_MS = 15_000;
export const REOPEN_MS = 2_000;
export const REOPEN_TRIES = 3;
export const REOPEN_WAIT_MS = 400;

export function openErrorText(err) {
  const code = err?.code;
  if (code === 12007) return "Another window of this viewer is open: close it first.";
  if (code === 12009) return "The window was not allowed. Click the button again and allow it.";
  if (code === 12011 || code === "blocked") return "The window was blocked: allow pop-up windows for this viewer.";
  if (code === "missing") return "Windows are not available here.";
  return `The window could not be opened (${code ?? "error"}: ${String(err?.message ?? err).slice(0, 120)}).`;
}

export function createPopout(deps) {
  const { host, handover: H, store = null, events = {} } = deps;
  const T = deps.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
  const emit = (name, ...args) => { try { events[name]?.(...args); } catch (e) { console.error(`popout ${name}`, e); } };
  let state = "closed", link = null, token = null, job = null, timer = null;
  let upload = null;             // a file from the window: {crc, bytes, receiver, timer}
  let last = "none opened yet";
  let closedAt = null;           // when our last window was closed (deps.now)
  const clockNow = deps.now || (() => Date.now());

  const arm = (ms, what) => {
    if (timer != null) T.clearTimeout(timer);
    timer = T.setTimeout(() => { timer = null; problem(`the window did not answer (${what})`); }, ms);
  };
  const disarm = () => { if (timer != null) { T.clearTimeout(timer); timer = null; } };
  const send = (msg) => !!link && link.send(H.encode({ ...msg, k: token }));
  function problem(text) {
    close();
    last = `failed: ${text}`;
    emit("onProblem", `The structure could not be shown in the window (${text}).`);
  }
  function finish() {
    disarm();
    dropUpload();
    if (token && store) { store.remove(token); if (H.fileKey) store.remove(H.fileKey(token)); }
    if (link) closedAt = clockNow();
    state = "closed"; link = null; token = null; job = null;
  }
  const wait = (ms) => new Promise((resolve) => { T.setTimeout(resolve, ms); });
  async function openLink(url, size) {
    for (let i = 0; ; i++) {
      try { return await host.openDialog(url, { size }); } catch (err) {
        const recent = closedAt != null && clockNow() - closedAt < REOPEN_MS;
        if (err?.code !== 12007 || !recent || i >= REOPEN_TRIES || state !== "opening") throw err;
        await wait(REOPEN_WAIT_MS);
      }
    }
  }

  function sendPiece(i) {
    if (!job || i >= job.pieces.length) return;
    send({ t: "piece", i, data: job.pieces[i] });
    arm(ANSWER_MS, `piece ${i + 1} of ${job.pieces.length}`);
  }
  function dropUpload() {
    if (upload?.timer != null) T.clearTimeout(upload.timer);
    upload = null;
  }
  function armUpload() {
    if (!upload) return;
    if (upload.timer != null) T.clearTimeout(upload.timer);
    upload.timer = T.setTimeout(() => { upload.timer = null; answerFile({ ok: false, text: "the file did not arrive" }); }, ANSWER_MS);
  }
  function answerFile(r) {
    const n = upload?.n;
    dropUpload();
    send({ t: "opened", n, ok: !!r?.ok, text: String(r?.text ?? "").slice(0, 300) });
  }
  async function takeFile(bytes) {
    if (!upload) return;
    const n = upload.n;
    dropUpload();
    upload = { busy: true, n };
    let r;
    if (typeof events.onFile !== "function") r = { ok: false, text: "this viewer cannot take a file from the window" };
    else { try { r = await events.onFile(bytes); } catch (e) { r = { ok: false, text: String(e?.message ?? e) }; } }
    if (state !== "open") { upload = null; return; }
    upload = null;
    send({ t: "opened", n, ok: !!r?.ok, warn: !!r?.warn, text: String(r?.text ?? "").slice(0, 300) });
  }
  async function onFileMessage(m) {
    if (m.t === "file") {
      if (upload) { send({ t: "opened", n: m.n, ok: false, text: "a file is already being opened" }); return; }
      if (!Number.isInteger(m.bytes) || m.bytes < 1 || typeof m.crc !== "string") { send({ t: "opened", n: m.n, ok: false, text: "the file's description is not readable" }); return; }
      upload = { crc: m.crc, bytes: m.bytes, receiver: null, timer: null, n: m.n };
      let rec = null;
      if (m.have && store && H.fileKey) { try { rec = await store.take(H.fileKey(token)); } catch (_) { rec = null; } }
      if (!upload || state !== "open") return;
      const b = rec?.bytes;
      if (b instanceof Uint8Array && b.length === m.bytes && H.hex8(deps.crc32(b)) === m.crc) { await takeFile(b); return; }
      if (!H.createReceiver || !deps.base64ToBytes) { answerFile({ ok: false, text: "the file could not be handed over" }); return; }
      upload.receiver = H.createReceiver({ base64ToBytes: deps.base64ToBytes, crc32: deps.crc32 });
      send({ t: "file-want", n: upload.n });
      armUpload();
    } else if (m.t === "file-head") {
      if (!upload?.receiver) return;
      if (!upload.receiver.head(m) || m.bytes !== upload.bytes || m.crc !== upload.crc) { answerFile({ ok: false, text: "the file's first message is not readable" }); return; }
      armUpload();
    } else if (m.t === "file-piece") {
      if (!upload?.receiver) return;
      const r = upload.receiver.piece(m);
      if (!r.ok) { answerFile({ ok: false, text: `piece ${(m.i ?? 0) + 1} of the file came out of order` }); return; }
      send({ t: "file-got", n: upload.n, i: r.i });
      if (!r.complete) { armUpload(); return; }
      const res = upload.receiver.result();
      if (!res.ok) { answerFile({ ok: false, text: `the file was damaged on the way (${res.error})` }); return; }
      await takeFile(res.bytes);
    }
  }

  function onMessage(text) {
    const m = H.decode(text);
    if (!m || m.k !== token || !job) return;
    if (m.t === "file" || m.t === "file-head" || m.t === "file-piece") {
      if (state === "open" && host.dialog?.messages) onFileMessage(m).catch((e) => { console.error("window file", e); answerFile({ ok: false, text: "the file could not be handed over" }); });
      return;
    }
    if (m.t === "ready") {
      disarm();
      if (m.have) {
        job.how = "shared storage";
        if (store) store.remove(token);
        return;
      }
      if (!host.dialog?.messages) { problem("the window has no shared storage and PowerPoint cannot send it messages"); return; }
      const b64 = deps.bytesToBase64(job.bytes);
      job.pieces = H.splitText(b64, H.PIECE_CHARS);
      job.how = `messages, ${job.pieces.length} piece${job.pieces.length === 1 ? "" : "s"}`;
      send({ t: "head", chars: b64.length, bytes: job.bytes.length, crc: H.hex8(deps.crc32(job.bytes)), pieces: job.pieces.length, meta: job.meta });
      sendPiece(0);
    } else if (m.t === "got") {
      disarm();
      if (Number.isInteger(m.i)) sendPiece(m.i + 1);
    } else if (m.t === "done") {
      disarm();
      if (m.ok) { last = `shown (${job.how ?? "?"})`; emit("onLoaded", job.how ?? "?"); } else problem(String(m.error || "the checksum differs").slice(0, 120));
    } else if (m.t === "close") {
      close();
      emit("onClosed", "button");
    } else if (m.t === "key") {
      if (m.dir !== "next" && m.dir !== "previous") return;
      close();
      emit("onKey", m.dir);
    } else if (m.t === "vignette") {
      if (m.action === "off" || m.action === "on" || m.action === "set") emit("onVignette", { action: m.action, look: m.look, bg: m.bg, size: m.size, tone: m.tone, sat: m.sat, ...(m.label && typeof m.label === "object" && { label: m.label }) });
      else if (m.action === "place-text") emit("onVignette", { action: "place-text" });
    }
  }

  async function open({ bytes, meta, size = 80 } = {}) {
    if (state !== "closed") return { ok: false, code: "open", text: "" };
    if (!host?.dialog?.available) return { ok: false, code: "missing", text: openErrorText({ code: "missing" }) };
    if (!(bytes instanceof Uint8Array) || !bytes.length) return { ok: false, code: "empty", text: "There is no structure to show." };
    state = "opening";
    const mine = token = H.newToken();
    meta = { ...(meta || {}), answers: !!host.dialog?.messages };
    job = { bytes, meta, pieces: null, how: null };
    const useStore = !!store?.available && host.kind !== "browser";
    let stored = false;
    if (useStore) {
      try { stored = await store.put(mine, { bytes, crc: H.hex8(deps.crc32(bytes)), meta }); } catch (_) { stored = false; }
      if (state !== "opening" || token !== mine) { try { store.remove(mine); } catch (_) { /* swept later */ } return { ok: false, code: "closed", text: "" }; }
    }
    const url = `window.html?k=${mine}&m=${meta?.mode === "edit" ? "e" : "r"}${stored ? "&s=1" : ""}`;
    let l = null;
    try {
      l = await openLink(url, size);
    } catch (err) {
      if (token !== mine) return { ok: false, code: "closed", text: "" };
      const text = openErrorText(err);
      last = `not opened: ${text}`;
      finish();
      return { ok: false, code: err?.code ?? "failed", text };
    }
    if (state !== "opening" || token !== mine) { try { l.close(); } catch (_) { /* gone */ } if (store) store.remove(mine); return { ok: false, code: "closed", text: "" }; }
    link = l;
    if (useStore) Promise.resolve().then(() => store.sweep()).catch(() => { /* old records stay */ });
    state = "open";
    last = "opened, waiting for the window";
    link.onMessage(onMessage);
    link.onClosed((code) => {
      const why = code === 12006 || code == null ? "user" : "failed";
      if (why === "failed") last = `the window failed (${code})`;
      finish();
      emit("onClosed", why);
    });
    arm(READY_MS, "it did not start");
    return { ok: true };
  }

  function close() {
    if (state === "closed") return;
    const l = link;
    finish();
    try { l?.close(); } catch (_) { /* gone */ }
  }

  return {
    open, close,
    isOpen: () => state !== "closed",
    sendVignette(v) { if (state === "open") send({ t: "vignette", vignette: { on: !!v?.on, look: v?.look, bg: v?.bg, size: v?.size, tone: v?.tone, sat: v?.sat, ...(v?.label && { label: v.label }) } }); },
    info: () => `${state === "closed" ? "closed" : state}; last window: ${last}`,
  };
}
