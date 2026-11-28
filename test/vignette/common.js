// Shared by the slide box (index.html) and the window (dialog.html): a frame meter and a test picture.
// The picture has 1-device-pixel stripes (crisp black/white = the page is drawn at the screen's resolution; grey or
// moire = something scales a bitmap) and a ring of balls turning at a constant speed with a sweeping bar (jumps = late
// frames).
"use strict";

const T3_VERSION = "test 3b (vignette, sharpness)";

function t3FrameMeter() {
  const times = [];                 // rAF timestamps of the last 10 s
  return {
    add(t) {
      times.push(t);
      while (times.length && t - times[0] > 10000) times.shift();
    },
    stats() {
      if (times.length < 3) return null;
      const last = times[times.length - 1];
      const iv = [];
      for (let i = 1; i < times.length; i++) iv.push(times[i] - times[i - 1]);
      const sorted = iv.slice().sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      const in2 = times.filter((x) => last - x <= 2000).length - 1;
      const span2 = Math.min(2000, last - times[0]);
      return {
        fps: span2 > 0 ? (in2 * 1000) / span2 : 0,
        medianMs: med,
        worstMs: sorted[sorted.length - 1],
        late: iv.filter((d) => d > 1.5 * med).length,
        frames: iv.length,
        seconds: (last - times[0]) / 1000,
      };
    },
  };
}

function t3Painter(canvas) {
  const ctx = canvas.getContext("2d");
  return function paint(tMs) {
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const W = Math.max(1, Math.round(cw * dpr)), H = Math.max(1, Math.round(ch * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    // 1-device-pixel stripes, vertical then horizontal
    const sw = Math.max(8, Math.floor(W * 0.22));
    const half = Math.floor(H / 2);
    ctx.fillStyle = "#000000";
    for (let x = 0; x < sw; x += 2) ctx.fillRect(x, 0, 1, half);
    for (let y = half; y < H; y += 2) ctx.fillRect(0, y, sw, 1);
    // turning ring of balls (time based: the angle never depends on how many frames came)
    const cx = sw + (W - sw) / 2, cy = H * 0.45, R = Math.min(W - sw, H) * 0.3;
    const a0 = (tMs / 1000) * 0.9;
    ctx.lineWidth = Math.max(1, dpr);
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i * Math.PI) / 4;
      const x = cx + R * Math.cos(a), y = cy + R * 0.45 * Math.sin(a);
      const r = R * (0.13 + 0.04 * Math.sin(a));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = i % 2 ? "#e2603a" : "#3fb8ff";
      ctx.fill();
      ctx.strokeStyle = "#0f2a44";
      ctx.stroke();
    }
    // bar sweeping at a constant speed (one crossing in 2 s)
    const bx = sw + (((tMs / 2000) % 1) * (W - sw - 6 * dpr));
    ctx.fillStyle = "#1f5fd6";
    ctx.fillRect(Math.round(bx), H - 14 * dpr, Math.round(6 * dpr), Math.round(10 * dpr));
    ctx.fillStyle = "#5b6472";
    ctx.font = `${Math.round(10 * dpr)}px Segoe UI, sans-serif`;
    ctx.fillText("1-px lines", 2 * dpr, H - 3 * dpr);
  };
}

function t3SizeText() {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth, h = window.innerHeight;
  return [
    `box      ${w} x ${h} CSS px, devicePixelRatio ${dpr.toFixed(3)} -> ${Math.round(w * dpr)} x ${Math.round(h * dpr)} device px`,
    `screen   ${screen.width} x ${screen.height} CSS px (${Math.round(screen.width * dpr)} x ${Math.round(screen.height * dpr)} device px)`,
  ];
}

function t3FrameText(s) {
  if (!s) return "frames   (measuring)";
  return `frames   ${s.fps.toFixed(1)} per s; median ${s.medianMs.toFixed(1)} ms, worst ${s.worstMs.toFixed(0)} ms; ` +
         `${s.late} late of ${s.frames} in the last ${s.seconds.toFixed(0)} s`;
}
