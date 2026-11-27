export function bondLineOffsets(code, showOrders = true) {
  if (code === 5) return [{ offset: 0, dashed: true, widthScale: 0.5 }];
  if (code === 6) return [{ offset: 0, dashed: true, widthScale: 0.8 }];
  if (!showOrders) return [{ offset: 0, dashed: false, widthScale: 1 }];
  if (code === 2) return [{ offset: -1, dashed: false, widthScale: 0.6 }, { offset: 1, dashed: false, widthScale: 0.6 }];
  if (code === 3) return [-2, 0, 2].map((offset) => ({ offset, dashed: false, widthScale: 0.55 }));
  if (code === 4) return [{ offset: -1, dashed: false, widthScale: 0.6 }, { offset: 1, dashed: true, widthScale: 0.6 }];
  return [{ offset: 0, dashed: false, widthScale: 1 }];
}

function rgb(c, k, f = 1) {
  return `rgb(${Math.min(255, c[k] * f) | 0},${Math.min(255, c[k + 1] * f) | 0},${Math.min(255, c[k + 2] * f) | 0})`;
}

export function drawFallback2D(ctx, o) {
  const { width, height, dpr = 1, camera, pos, radii, colors, bonds, orders, hidden, selected, background = "#ffffff" } = o;
  void width; void height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = pos ? Math.floor(pos.length / 3) : 0;
  if (!n) return;
  const scr = camera.project(pos);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => scr[3 * b + 2] - scr[3 * a + 2]); // far first
  if (n > (o.maxDetailed ?? 20000)) {
    for (const i of order) {
      if (hidden && hidden[i]) continue;
      ctx.fillStyle = rgb(colors, 4 * i);
      ctx.fillRect(scr[3 * i] - 1, scr[3 * i + 1] - 1, 2, 2);
    }
    return;
  }
  const rank = new Uint32Array(n);
  order.forEach((i, k) => { rank[i] = k; });
  const adj = Array.from({ length: n }, () => []);
  const m = bonds ? bonds.length >> 1 : 0;
  for (let b = 0; b < m; b++) {
    const i = bonds[2 * b], j = bonds[2 * b + 1];
    if (i >= n || j >= n || i === j) continue;
    if (rank[i] < rank[j]) adj[i].push(b); else adj[j].push(b);
  }
  const px = camera.pixelSize(null) || 1;
  const bw = Math.max(1, (2 * (o.bondRadius ?? 0.1)) / px);
  const gap = Math.max(1.5, 0.75 * bw);
  ctx.lineCap = "round";
  for (const i of order) {
    if (hidden && hidden[i]) continue;
    const x = scr[3 * i], y = scr[3 * i + 1];
    const r = Math.max(1.5, radii[i] / px);
    const k = 4 * i;
    if (selected && selected[i]) {
      ctx.beginPath();
      ctx.arc(x, y, r + 3, 0, 2 * Math.PI);
      ctx.fillStyle = o.selectionColor || "#ffaa00";
      ctx.fill();
    }
    const g = ctx.createRadialGradient(x - 0.34 * r, y - 0.34 * r, 0, x, y, 1.32 * r);
    g.addColorStop(0, rgb(colors, k, 1.15));
    g.addColorStop(0.4, rgb(colors, k));
    g.addColorStop(1, rgb(colors, k, 0.45));
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = Math.max(0.5, r * 0.08);
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.setLineDash([]);
    ctx.stroke();
    for (const b of adj[i]) {
      const j = bonds[2 * b] === i ? bonds[2 * b + 1] : bonds[2 * b];
      if (hidden && hidden[j]) continue;
      const xj = scr[3 * j], yj = scr[3 * j + 1];
      const len = Math.hypot(xj - x, yj - y) || 1;
      const ux = (xj - x) / len, uy = (yj - y) / len;
      const sx = x + ux * Math.min(r * 0.9, len / 2), sy = y + uy * Math.min(r * 0.9, len / 2);
      const mx = (x + xj) / 2, my = (y + yj) / 2;
      for (const line of bondLineOffsets(orders ? orders[b] : 1, o.showOrders !== false)) {
        const ox = -uy * line.offset * gap, oy = ux * line.offset * gap;
        ctx.lineWidth = bw * line.widthScale;
        ctx.setLineDash(line.dashed ? [bw * 0.9, bw * 1.1] : []);
        ctx.strokeStyle = o.bondColor || rgb(colors, k);
        ctx.beginPath(); ctx.moveTo(sx + ox, sy + oy); ctx.lineTo(mx + ox, my + oy); ctx.stroke();
        ctx.strokeStyle = o.bondColor || rgb(colors, 4 * j);
        ctx.beginPath(); ctx.moveTo(mx + ox, my + oy); ctx.lineTo(xj + ox, yj + oy); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }
}
