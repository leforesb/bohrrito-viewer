import { Viewer } from "../render/viewer.js";
import { exportHalfHeight } from "../render/export.js";
import * as codec from "../model/bohrview.js";
import * as G from "../features/topology/meshes.js";
import { parseQuery, ZOOM_STEP, needsMovingFrames, medianOf, FRAME_WINDOW, STALL_MS, BASE_SAMPLES, VIB_WARM_MS } from "./startup.js";
import { applyScene } from "./scene_view.js";
import { projectPlan, hitCp, nextPicks } from "./pick.js";
import { createSheet, sheetOf } from "./sheet.js";
import { measureLabel } from "./measure.js";
import { installOverlays } from "./overlays.js";
import { createUi, spinState, spinStep, spinHold, spinRelease, spinDelay, spinTurning, SPIN_START_MS, ROCK_DEFAULT_SPAN } from "./ui.js";
import { encode, decode, createReceiver, createStore, hex8, splitText, fileKey, PIECE_CHARS } from "./handover.js";
import { vignetteSvg, vignetteBackground, LOOKS, BGS, LOOK_NAMES, BG_NAMES, TEXT_SIZES, TONES, TONE_NAMES, legacyBox } from "./vignette.js";
import * as V from "./vignette.js";
import { createLabelEditor, canvasMeasure, fontCheck } from "./label_editor.js";
import { VERSION, BUILD } from "./version.js";
import { xyzText } from "./xyz.js";
import { startWindow } from "./window_view.js";

const root = document.getElementById("bw-frame");
const canvas = document.getElementById("bv-canvas");
const params = new URLSearchParams(window.location.search);
const token = /^[0-9a-f]{16}$/.test(params.get("k") || "") ? params.get("k") : null;
const query = parseQuery(window.location.search, { hash: window.location.hash });
const origin = window.location.origin;
const sameOrigin = (o) => {
  if (o == null || o === "") return true;
  let x = String(o);
  try { x = new URL(x).origin; } catch (_) { x = x.replace(/\/+$/, ""); }
  x = x.toLowerCase();
  return x === origin.toLowerCase() || x === window.location.host.toLowerCase();     // also a bare host name
};

const late = (ms) => new Promise((resolve) => { setTimeout(() => resolve(null), ms); });

function officeLink() {
  const O = window.Office;
  if (!O || typeof O.onReady !== "function") return null;
  const handlers = new Set();
  const ready = (async () => {
    let r = null;
    try { r = await Promise.race([O.onReady(), late(15000)]); } catch (_) { r = null; }
    const ui = O.context?.ui;
    if (!r || !ui || typeof ui.messageParent !== "function") return false;
    if (typeof ui.addHandlerAsync === "function") {
      await Promise.race([new Promise((resolve) => {
        try {
          ui.addHandlerAsync(O.EventType?.DialogParentMessageReceived ?? "dialogParentMessageReceived", (arg) => {
            if (!sameOrigin(arg?.origin)) return;
            for (const fn of [...handlers]) { try { fn(arg?.message); } catch (e) { console.error("window message", e); } }
          }, () => resolve(true));
        } catch (_) { resolve(false); }
      }), late(5000)]);
    }
    return true;
  })();
  return { ready, send: (text) => { window.Office.context.ui.messageParent(text); return true; }, onMessage: (fn) => handlers.add(fn) };
}

function openerLink() {
  const parent = window.opener;
  if (!parent) return null;
  const handlers = new Set();
  window.addEventListener("message", (e) => {
    if (e.source !== parent || e.origin !== origin || typeof e.data !== "string") return;
    for (const fn of [...handlers]) { try { fn(e.data); } catch (err) { console.error("window message", err); } }
  });
  return { ready: Promise.resolve(true), send: (text) => { parent.postMessage(text, origin); return true; }, onMessage: (fn) => handlers.add(fn) };
}

const byOffice = query.hostInfo || /(^|[?&#])_host_info(=|&|$)/i.test(window.location.search + window.location.hash);
const link = token ? (byOffice ? officeLink() : (openerLink() || officeLink())) : null;
const viewer = new Viewer(canvas, { elementsUrl: "data/elements.json", mouseMap: "standard", halfResMotion: false });
viewer.overlay.setNotice(null);
let store = null;
try { store = createStore({ indexedDB: window.indexedDB ?? null }); } catch (_) { store = null; }

const measure = canvasMeasure(document);
const available = fontCheck(document);
const labelEditor = (frame, opts) => createLabelEditor(frame, {
  ...opts,
  draw: {
    labelOf: V.labelOf, labelSvg: V.labelSvg, measureLabel: V.measureLabel, formulaMarkup: V.formulaMarkup, background: V.vignetteBackground,
    presets: V.labelPresets, measure: measure || undefined, available, fonts: V.LABEL_FONTS, symbols: V.LABEL_SYMBOLS,
    limits: { lines: V.LABEL_MAX_LINES, chars: V.LABEL_MAX_CHARS, sizes: V.LABEL_SIZES, lhs: V.LABEL_LHS, pads: V.LABEL_PADS },
    defaults: { font: V.LABEL_FONT, size: V.LABEL_SIZE, align: V.LABEL_ALIGN, lh: V.LABEL_LH },
  },
});
const copyText = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch (_) { return false; } };
const controller = startWindow({
  token, fromStorage: params.get("s") === "1", mode: params.get("m") === "e" ? "edit" : "read", store, link,
  handover: { encode, decode, createReceiver, hex8, splitText, fileKey, PIECE_CHARS },
  codec, viewer, G, measureLabel, nextPicks, pick: { projectPlan, hitCp, nextPicks }, sheetOf, installOverlays,
  applyScene: (v, scene, { id }) => applyScene(v, scene, { id, planOf: codec.planOf, sceneMeshes: G.sceneMeshes, exportHalfHeight }),
  spin: { spinState, spinStep, spinHold, spinRelease, spinDelay, spinTurning, SPIN_START_MS, ROCK_DEFAULT_SPAN },
  frames: { needsMovingFrames, medianOf, FRAME_WINDOW, STALL_MS, BASE_SAMPLES, VIB_WARM_MS },
  zoomStep: ZOOM_STEP, version: { VERSION, BUILD }, xyzText, copyText,
  ui: createUi(root, {
    canvas, createSheet, role: "window",
    vignette: {
      svg: vignetteSvg, legacyBox, background: vignetteBackground, looks: LOOKS.map((l) => [l, LOOK_NAMES[l]]), bgs: BGS.map((b) => [b, BG_NAMES[b]]),
      sizes: TEXT_SIZES.map((z) => [z, String(z)]), tones: TONES.map((t) => [t, TONE_NAMES[t]]),
      plain: V.plainLines, editor: labelEditor,
    },
  }),
});

window.__bohrwindow = { ready: controller.ready, viewer, state: controller.state, controller };
