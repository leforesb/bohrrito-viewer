export const LONG_SIDES = Object.freeze([2000, 3000, 5000]);
export const DEFAULT_LONG_SIDE = 3000;

const errText = (e) => String(e?.message ?? e ?? "unknown error").slice(0, 200);

export function pictureSize(cssW, cssH, longSide = DEFAULT_LONG_SIDE) {
  const w = cssW > 0 ? +cssW : 4, h = cssH > 0 ? +cssH : 3;
  const L = Math.max(16, Math.round(+longSide || DEFAULT_LONG_SIDE));
  return w >= h ? { width: L, height: Math.max(1, Math.round((L * h) / w)) } : { width: Math.max(1, Math.round((L * w) / h)), height: L };
}

export async function blobToBase64(blob) {
  if (typeof FileReader !== "undefined") {
    const url = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error || new Error("the picture could not be read"));
      r.readAsDataURL(blob);
    });
    return url.slice(url.indexOf(",") + 1);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x6000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x6000));
  return btoa(s);
}

export async function renderPicture(viewer, { longSide = DEFAULT_LONG_SIDE, transparent = false } = {}) {
  const { width, height } = pictureSize(viewer.camera.width, viewer.camera.height, longSide);
  const blob = await viewer.renderImage({ width, height, supersample: "auto", transparent: !!transparent, overlay: true });
  return { blob, base64: await blobToBase64(blob), width, height };
}

export async function placePicture(host, pic, { cssW, cssH, smaller = null } = {}) {
  const errors = [];
  let frame = null;
  try { frame = await host.selectedFrame({ aspect: cssW / cssH }); } catch (_) { frame = null; }
  const box = frame
    ? { left: frame.left, top: frame.top, width: frame.width, height: frame.height }
    : { width: cssW * 0.75, height: cssH * 0.75 };
  const where = frame ? "over the viewer" : "on the slide";
  const done = (p) => ({ how: "placed", text: `Picture placed ${where} (${p.width} × ${p.height} px).`, pic: p, errors });
  try {
    await host.insertImage(pic.base64, box);
    return done(pic);
  } catch (e) { errors.push(errText(e)); }
  if (smaller) {
    try {
      const half = await smaller();
      await host.insertImage(half.base64, box);
      return done(half);
    } catch (e) { errors.push(errText(e)); }
  }
  try {
    await host.copyImage(pic.blob);
    return { how: "copied", text: "Picture copied: paste it on the slide (Ctrl+V).", pic, errors };
  } catch (e) { errors.push(errText(e)); }
  const [placed, copied] = [errors.slice(0, -1).join("; "), errors[errors.length - 1]];
  return {
    how: "failed", pic, errors,
    text: `The picture could not be placed on the slide (${placed}) and could not be copied (${copied}). It is shown here: right-click it to copy or save it.`,
  };
}
