import { Viewer } from "../render/viewer.js";
import { exportHalfHeight } from "../render/export.js";
import * as codec from "../model/bohrview.js";
import * as G from "../features/topology/meshes.js";
import { VERSION, BUILD } from "./version.js";
import { xyzText } from "./xyz.js";
import { start, parseQuery } from "./startup.js";
import { detectHost } from "./host.js";
import { createStorage, viewText } from "./storage.js";
import { applyScene } from "./scene_view.js";
import { projectPlan, hitCp, nextPicks } from "./pick.js";
import { measureLabel } from "./measure.js";
import { installOverlays } from "./overlays.js";
import { createSheet, sheetOf } from "./sheet.js";
import { renderPicture, placePicture } from "./picture.js";
import { createUi, spinState, spinStep, spinHold, spinRelease, spinDelay, spinTurning, SPIN_START_MS, ROCK_DEFAULT_SPAN } from "./ui.js";
import { collectReport, reportText } from "./diagnostics.js";
import { createOfflineCopy } from "./sw_register.js";
import { createPopout } from "./popout.js";
import { encode, decode, splitText, newToken, hex8, createStore, PIECE_CHARS, createReceiver, fileKey } from "./handover.js";
import { vignetteSvg, vignetteBackground, vignetteSize, VIGNETTE_PT, LOOKS, BGS, LOOK_NAMES, BG_NAMES, TEXT_SIZES, TONES, TONE_NAMES, wordSizes, legacyBox } from "./vignette.js";
import * as V from "./vignette.js";
import { cleanLabel } from "./storage.js";
import { createLabelEditor, canvasMeasure, fontCheck } from "./label_editor.js";

const clock = () => (window.performance?.now ? window.performance.now() : Date.now());
const marks = { main: clock() };
let starts = null;
try {
  starts = (Number.parseInt(window.sessionStorage.getItem("bohrrito-viewer.starts") || "0", 10) || 0) + 1;
  window.sessionStorage.setItem("bohrrito-viewer.starts", String(starts));
} catch (_) { starts = null; }

const root = document.getElementById("bv-frame");
const canvas = document.getElementById("bv-canvas");
root.dataset.canvas = "wait";
let kept = null;
try { kept = window.sessionStorage.getItem("hostInfoValue"); } catch (_) { kept = null; }
const query = parseQuery(window.location.search, { hash: window.location.hash, stored: kept });

const viewer = new Viewer(canvas, { elementsUrl: "data/elements.json", mouseMap: "standard", contextAttributes: { preserveDrawingBuffer: true }, halfResMotion: false });
marks.viewer = clock();
viewer.overlay.setNotice(null);
const storage = createStorage({ bytesToBase64: codec.bytesToBase64, base64ToBytes: codec.base64ToBytes, crc32: codec.crc32, maxFileBytes: codec.LIMITS.maxFileBytes });
const offline = createOfflineCopy({ swUrl: "sw.js" });
const copyText = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch (_) { return false; } };
const version = { VERSION, BUILD };
let handoverStore = null;
try { handoverStore = createStore({ indexedDB: window.indexedDB ?? null }); } catch (_) { handoverStore = null; }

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
const controller = start({
  query, detectHost, codec, storage, viewText, viewer, G, version, offline, marks, starts,
  applyScene: (v, scene, { id }) => applyScene(v, scene, { id, planOf: codec.planOf, sceneMeshes: G.sceneMeshes, exportHalfHeight }),
  pick: { projectPlan, hitCp, nextPicks }, measureLabel, sheetOf, installOverlays,
  spin: { spinState, spinStep, spinHold, spinRelease, spinDelay, spinTurning, SPIN_START_MS, ROCK_DEFAULT_SPAN },
  renderPicture, placePicture,
  ui: createUi(root, {
    canvas, createSheet,
    vignette: {
      svg: vignetteSvg, legacyBox, background: vignetteBackground, looks: LOOKS.map((l) => [l, LOOK_NAMES[l]]), bgs: BGS.map((b) => [b, BG_NAMES[b]]),
      sizes: TEXT_SIZES.map((z) => [z, String(z)]), tones: TONES.map((t) => [t, TONE_NAMES[t]]),
      plain: V.plainLines, editor: labelEditor,
    },
  }),
  vignettePt: VIGNETTE_PT, vignetteSize, vignetteWordSizes: wordSizes, xyzText, copyText,
  label: {
    clean: cleanLabel,
    measure: (l, { title } = {}) => V.measureLabel(l, measure || undefined, { title }),
    native: (l, o) => V.labelNative(l, o),
  },
  popout: (host, events) => createPopout({
    host, events, store: handoverStore, bytesToBase64: codec.bytesToBase64, base64ToBytes: codec.base64ToBytes, crc32: codec.crc32,
    handover: { encode, decode, splitText, newToken, hex8, PIECE_CHARS, createReceiver, fileKey },
  }),
  fetchBytes: async (path) => {
    const r = await fetch(path, { cache: "no-cache" });
    if (!r.ok) throw new Error(`not found (${r.status})`);
    return r.arrayBuffer();
  },
  report: async (data) => reportText(await collectReport({ ...data, storageStats: storage.stats, viewer, offline })),
});

window.__bohrview = { ready: controller.ready, viewer, state: controller.state, controller };
