export function planExport({ viewWidth, viewHeight, width = null, height = null, scale = 1, supersample = "auto", maxTarget = 4096, margin = 0 }) {
  const vw = Math.max(1, viewWidth), vh = Math.max(1, viewHeight);
  let outW, outH;
  if (width && height) { outW = Math.round(width); outH = Math.round(height); }
  else if (width) { outW = Math.round(width); outH = Math.round((width * vh) / vw); }
  else if (height) { outH = Math.round(height); outW = Math.round((height * vw) / vh); }
  else { outW = Math.round(vw * scale); outH = Math.round(vh * scale); }
  outW = Math.max(1, outW); outH = Math.max(1, outH);
  let ss;
  if (supersample === "auto" || supersample == null) {
    const px = outW * outH;
    ss = px <= 4e6 ? 3 : px <= 16e6 ? 2 : 1;
  } else {
    ss = Math.max(1, Math.min(4, Math.round(+supersample) || 1));
  }
  const full = Math.max(64, Math.floor(maxTarget / ss));
  let m = 0, tileSize = full;
  if (outW > full || outH > full) {
    m = Math.min(2 * Math.ceil(Math.max(0, +margin || 0) / 2), 2 * Math.floor(full / 8));
    tileSize = Math.max(32, full - 2 * m - 2);                     // 2 px: parity padding (see tileBox)
    if (m) tileSize -= tileSize % 2;
  }
  const tiles = [];
  for (let y = 0; y < outH; y += tileSize) {
    for (let x = 0; x < outW; x += tileSize) {
      tiles.push({ x, y, w: Math.min(tileSize, outW - x), h: Math.min(tileSize, outH - y) });
    }
  }
  const s = Math.sqrt((outW * outH) / (vw * vh));
  return { outW, outH, ss, tiles, scale: s, margin: m };
}

export function exportMargin({ pxPerA = 0, ss = 1, scale = 1, aoRadius = 0, edgePx = 0, blurPx = 0 } = {}) {
  const k = Math.max(1, ss || 1);
  let m = 4;                                                       // FXAA / bilinear neighbourhood
  if (aoRadius > 0 && pxPerA > 0) m += aoRadius * pxPerA + 14 / k;
  if (edgePx > 0) m += edgePx * Math.max(scale, 1 / k) + 1;
  if (blurPx > 0) m += 3 * blurPx + 2;                             // focal blur: 3 sigma (output px) of the widest blur
  return Math.ceil(m);
}

export function tileBox(tile, margin, outH, ss = 1) {
  const m = margin || 0;
  if (!m) return { x: tile.x, y: tile.y, w: tile.w, h: tile.h, left: 0, bottom: 0 };
  const odd = (v) => ((v * ss) & 1) === 1;
  const left = m;
  const bottom = m + (odd(outH - tile.y - tile.h - m) ? 1 : 0);
  let w = tile.w + 2 * m, h = tile.h + m + bottom, top = m;
  if (odd(w)) w += 1;
  if (odd(h)) { h += 1; top += 1; }
  return { x: tile.x - left, y: tile.y - top, w, h, left, bottom };
}

export function tileFrustum(tile, outW, outH) {
  return { x0: tile.x / outW, x1: (tile.x + tile.w) / outW, y0: tile.y / outH, y1: (tile.y + tile.h) / outH };
}

export function exportHalfHeight(viewW, viewH, halfHeight, outW, outH) {
  const aView = viewW / viewH, aOut = outW / outH;
  if (aOut >= aView - 1e-9) return halfHeight;               // wider output: same height, more room left/right
  return (halfHeight * aView) / aOut;                          // taller output: keep the width, extend the height
}

export function unpremultiplyFlip(src, w, h, out = new Uint8ClampedArray(w * h * 4)) {
  const row = w * 4;
  for (let y = 0; y < h; y++) {
    const s = (h - 1 - y) * row, d = y * row;
    for (let x = 0; x < row; x += 4) {
      const a = src[s + x + 3];
      if (a === 255 || a === 0) {
        out[d + x] = src[s + x]; out[d + x + 1] = src[s + x + 1]; out[d + x + 2] = src[s + x + 2];
      } else {
        const k = 255 / a;
        out[d + x] = src[s + x] * k; out[d + x + 1] = src[s + x + 1] * k; out[d + x + 2] = src[s + x + 2] * k;
      }
      out[d + x + 3] = a;
    }
  }
  return out;
}

let CRC_TABLE = null;
export function crc32(bytes, start = 0, end = bytes.length) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function pngWithDpi(bytes, dpi) {
  if (!dpi || !(dpi > 0)) return bytes;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return bytes;
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1; // unit: metre
  dv.setUint32(17, crc32(chunk, 4, 17));
  const parts = [bytes.subarray(0, 8)];
  let p = 8;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (p + 8 <= bytes.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const end = p + 12 + len;
    if (type !== "pHYs") parts.push(bytes.subarray(p, end));
    if (type === "IHDR") parts.push(chunk);
    p = end;
    if (type === "IEND") break;
  }
  const total = parts.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of parts) { out.set(a, o); o += a.length; }
  return out;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export async function encodePng(rgba, w, h, dpi = null) {
  if (!(w > 0 && h > 0) || rgba.length < w * h * 4) throw new Error("encodePng: bad image size");
  if (typeof CompressionStream === "undefined") throw new Error("encodePng: CompressionStream is not available");
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;   // 8 bit, RGBA, deflate, no filter set, no interlace
  const cs = new CompressionStream("deflate");                           // zlib format, as PNG wants
  const writer = cs.writable.getWriter();
  const chunks = [];
  const reading = (async () => {
    const reader = cs.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  const row = 4 * w;
  const rowsPer = Math.max(1, Math.floor((4 << 20) / (row + 1)));        // ~4 MB of filtered rows per write
  for (let y0 = 0; y0 < h; y0 += rowsPer) {
    const n = Math.min(rowsPer, h - y0);
    const buf = new Uint8Array(n * (row + 1));
    for (let j = 0; j < n; j++) {
      const y = y0 + j, o = j * (row + 1), s = y * row;
      buf[o] = 2;                                                         // filter Up
      if (y === 0) buf.set(rgba.subarray(s, s + row), o + 1);
      else {
        const p = s - row;
        for (let x = 0; x < row; x++) buf[o + 1 + x] = (rgba[s + x] - rgba[p + x]) & 255;
      }
    }
    await writer.write(buf);
  }
  await writer.close();
  await reading;
  let zlen = 0;
  for (const c of chunks) zlen += c.length;
  const z = new Uint8Array(zlen);
  let o = 0;
  for (const c of chunks) { z.set(c, o); o += c.length; }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr)];
  if (dpi > 0) {
    const ph = new Uint8Array(9);
    const pv = new DataView(ph.buffer);
    const ppm = Math.round(dpi / 0.0254);
    pv.setUint32(0, ppm); pv.setUint32(4, ppm); ph[8] = 1;
    parts.push(pngChunk("pHYs", ph));
  }
  parts.push(pngChunk("IDAT", z), pngChunk("IEND", new Uint8Array(0)));
  const total = parts.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  o = 0;
  for (const a of parts) { out.set(a, o); o += a.length; }
  return out;
}
