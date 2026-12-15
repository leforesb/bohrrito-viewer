export function vibrationOf(scene) {
  const v = scene?.vibration, n = scene?.structure?.n;
  if (!v || typeof v !== "object" || !Number.isInteger(n) || n < 1) return null;
  const d = v.d;
  if (!d || typeof d.length !== "number" || d.length !== 3 * n) return null;
  for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) return null;
  if (!(Number.isFinite(v.amplitude) && v.amplitude > 0) || !(Number.isFinite(v.period) && v.period > 0)) return null;
  return v;
}

export function applyScene(viewer, scene, deps) {
  const { id = "scene", planOf, sceneMeshes, exportHalfHeight, vibration: vibOpts = null } = deps || {};
  const st = scene.structure, d = scene.display || {};
  const n = st.n;
  const added = { meshes: [], lines: [], vectors: [], texts: [] };

  viewer.setStyle(d.style || {});
  const structure = {
    n, Z: st.Z, pos: st.pos, bonds: st.bonds, bondOrder: st.orders,
    ghost: st.ghost ?? null, cell: st.cell ?? null,
    extra: {}, source: { doc: `bohrview:${id}` },
  };
  if (st.cellCounts) structure.extra.cell_counts = Array.from(st.cellCounts);
  if (st.adp) { structure.adp = st.adp; structure.extra.adp = st.adp; }
  if (st.adpNpd) { structure.adpNPD = st.adpNpd; structure.extra.adp_npd = st.adpNpd; }
  if (st.uiso) { structure.uiso = st.uiso; structure.atomProps = new Map([["U_iso", st.uiso]]); }
  viewer.setStructure(structure, { fit: false });

  viewer.setSelection(null);
  viewer.setHidden(d.hidden ?? null);
  viewer.setAtomColorLayer("default", d.atomColors ?? null);
  viewer.setAtomColorLayer("alpha", d.atomAlpha ?? null, { alphaOnly: true, order: 99 });
  viewer.setAtomRadii(d.atomRadii ?? null);
  viewer.setMixedStyles(d.mixed?.styles ?? null, d.mixed?.assign ?? null);
  viewer.setBondColors(d.bondColors ?? null);
  viewer.setBondRadii(d.bondRadii ?? null);
  viewer.setVdwSpheres(d.vdw ?? null);
  viewer.setPeriodicBonds(d.periodicBonds === "show" ? "show" : "hide");

  const vib = vibrationOf(scene);
  let vibNow = null;             // what the renderer has: null (nothing set), "rest", "play"
  function vibrate({ amp = 1, playing = false } = {}) {
    if (!vib) return false;
    const k = Number.isFinite(amp) && amp > 0 ? amp : 1;
    const spec = { mode: vib.d, amplitude: vib.amplitude * k, period_ms: vib.period };
    if (!playing) viewer.setVibration({ ...spec, paused: true, phase: 0 });
    else {
      if (vibNow !== "play") viewer.setVibration(null);
      viewer.setVibration({ ...spec, paused: false });
    }
    vibNow = playing ? "play" : "rest";
    return true;
  }
  if (vib) vibrate(vibOpts || {});
  else viewer.setVibration(null);

  (scene.meshes || []).forEach((m, i) => {
    const mid = `m${i}`;
    const spec = {
      positions: m.positions, normals: m.normals ?? null, indices: m.indices ?? null, colors: m.colors ?? null,
      color: m.color, opacity: m.opacity, wireframe: !!m.wireframe, doubleSided: m.doubleSided !== false,
      flipNormals: !!m.flipNormals, lit: m.lit !== false, specular: m.specular, shininess: m.shininess, pickable: false,
    };
    if (m.scalars) {
      spec.scalars = m.scalars;
      if (m.scalarRange) spec.scalarRange = Array.from(m.scalarRange);
      if (m.ramp) spec.ramp = m.ramp.map((c) => Array.from(c));
      if (m.rampPos) spec.rampPos = Array.from(m.rampPos);
    }
    if (m.material && typeof m.material === "object") spec.material = { ...m.material };
    viewer.addMesh(mid, spec);
    added.meshes.push(mid);
  });
  (scene.lines || []).forEach((l, i) => {
    const lid = `l${i}`;
    const dash = Array.isArray(l.dash) && (l.dash[0] > 0 || l.dash[1] > 0) ? [l.dash[0], l.dash[1]] : null;
    const spec = { color: l.color, colors: l.colors ?? null, width: l.width, dash, onTop: !!l.onTop, fog: !!l.fog };
    if (l.atoms) spec.atoms = l.atoms; else spec.positions = l.positions;
    viewer.addLines(lid, spec);
    added.lines.push(lid);
  });
  (scene.vectors || []).forEach((v, i) => {
    const vid = `v${i}`;
    const spec = {
      vectors: v.vectors, color: v.color, colors: v.colors ?? null, radius: v.radius, headScale: v.headScale,
      scale: v.scale, minLength: v.minLength, anchor: v.anchor === "center" ? "center" : "start",
    };
    if (v.atoms) spec.atoms = v.atoms; else spec.origins = v.origins;
    viewer.addVectors(vid, spec);
    added.vectors.push(vid);
  });
  if (typeof viewer.addTexts === "function") {
    (scene.texts || []).forEach((t, i) => {
      const tid = `t${i}`;
      const spec = {
        texts: Array.from(t.texts || []), color: t.color, colors: Array.isArray(t.colors) ? t.colors.slice() : null, size: t.size,
        bold: t.bold !== false, dx: t.dx, dy: t.dy, halo: t.halo ?? null, stack: t.stack !== false,
        align: t.align === "center" ? "center" : "left",
      };
      if (t.atoms) spec.atoms = t.atoms; else spec.positions = t.positions;
      viewer.addTexts(tid, spec);
      added.texts.push(tid);
    });
  }

  if (typeof viewer.setClipPlanes === "function") {
    const clip = Array.isArray(scene.clip) ? scene.clip : [];
    viewer.setClipPlanes(clip.length ? clip.map((q, i) => {
      const ids = new Set(Array.from(q.meshes || [], (j) => `m${j}`));
      if (q.vdw) ids.add("vdw");
      return { id: i + 1, normal: Array.from(q.normal), offset: q.offset, targets: (id) => ids.has(String(id)) };
    }) : null);
  }

  let plan = { cps: [], paths: [] }, look = null;
  if (scene.topology && planOf && sceneMeshes) {
    ({ plan, look } = planOf(scene.topology));
    if (look) {
      const built = sceneMeshes(plan, look);
      for (const { id: mid, mesh, spec } of built.meshes) {
        viewer.addMesh(mid, { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, colors: mesh.colors, pickable: false, ...spec });
        added.meshes.push(mid);
      }
      for (const l of built.lines) {
        viewer.addLines(l.id, { positions: l.positions, colors: l.colors, width: l.width, fog: l.fog });
        added.lines.push(l.id);
      }
    }
  }

  const cam = viewer.camera;
  const fileView = [scene.camera.view[0], scene.camera.view[1]];
  const fileState = JSON.parse(JSON.stringify(scene.camera.state));
  let ref = { w: fileView[0], h: fileView[1], hh: fileState.halfHeight };
  let fitted = null;             // {w, h, hh}: the frame and the half height fit() set last
  cam.setState(fileState);

  function noteZoom() {
    if (!fitted) return;
    const hh = cam.halfHeight;
    if (Math.abs(hh - fitted.hh) > 1e-9 * Math.max(1, Math.abs(fitted.hh))) {
      ref = { w: fitted.w, h: fitted.h, hh };
      fitted = { ...fitted, hh };
    }
  }

  function fit(cssW, cssH) {
    const w = +cssW, h = +cssH;
    if (!(w > 0 && h > 0)) return;
    noteZoom();
    viewer.setPixelScale(Math.min(w / fileView[0], h / fileView[1]));
    const hh = exportHalfHeight ? exportHalfHeight(ref.w, ref.h, ref.hh, w, h) : ref.hh;
    cam.setState({ halfHeight: hh });
    fitted = { w, h, hh: cam.halfHeight };
  }

  function setView(state, view) {
    if (state) cam.setState(state);
    const hh = Number.isFinite(state?.halfHeight) && state.halfHeight > 0 ? state.halfHeight : cam.halfHeight;
    const ok = Array.isArray(view) && view[0] > 0 && view[1] > 0;
    ref = { w: ok ? +view[0] : fileView[0], h: ok ? +view[1] : fileView[1], hh };
    fitted = null;
  }

  function resetView() {
    cam.setState(fileState);
    ref = { w: fileView[0], h: fileView[1], hh: fileState.halfHeight };
    fitted = null;
  }

  function reference() {
    noteZoom();
    return { view: [ref.w, ref.h], halfHeight: ref.hh };
  }

  function viewState() {
    const r = reference();
    return { camera: { ...cam.getState(), halfHeight: r.halfHeight }, view: r.view };
  }

  function dispose() {
    for (const mid of added.meshes.splice(0)) { try { viewer.removeMesh(mid); } catch (_) { /* gone */ } }
    for (const lid of added.lines.splice(0)) { try { viewer.removeLines(lid); } catch (_) { /* gone */ } }
    for (const vid of added.vectors.splice(0)) { try { viewer.removeVectors(vid); } catch (_) { /* gone */ } }
    for (const tid of added.texts.splice(0)) { try { viewer.removeTexts(tid); } catch (_) { /* gone */ } }
    viewer.setVibration(null);
    if (typeof viewer.setClipPlanes === "function") viewer.setClipPlanes(null);
    viewer.setVdwSpheres(null);
    viewer.setPeriodicBonds("hide");
    viewer.setStructure(null);
    viewer.setPixelScale(1);
    viewer.requestRender();
  }

  return {
    id, scene, names: Array.from(st.names || []), plan, look, colorbar: scene.colorbar ?? null, ids: added,
    vibration: vib, vibrate, fit, setView, resetView, reference, viewState, dispose,
  };
}
