import { PRELUDE, FRAG_CAMERA, SHADING, PICK_OUT, LOOKS, MATERIALS, GLASS_GLSL } from "./common.js";
import { CLIP_GLSL } from "./mesh.js";
import { FUSED_COMMON, FUSED_OBJECT, FUSED_FS } from "./fused.js";
import { BUBBLE_DATA, BUBBLE_GLASS, BUBBLE_VDW } from "./bubble.js";

export const ATOM_VS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
#ifdef FUSED
${FUSED_OBJECT}
#elif !defined(PICK) && !defined(HALO_ONLY) && !defined(VDW)
${FUSED_COMMON}
uniform int uFused;             // 1: the fused atoms (uFusedNb) are left out of this pass (drawn by the FUSED variant)
#endif
layout(location = 0) in vec2 aCorner;
uniform int uPass;
uniform int uDisc;
uniform float uHaloPx;
uniform float uStrokeWorld;     // disc stroke (Å, xyzrender) — 0 when none
uniform float uMinRadius;       // pick pass: minimum radius (wireframe atoms are invisible but pickable)
uniform int uGradient;          // disc gradient on/off
uniform vec4 uGrad;             // strength, hue, light, sat shift factors
uniform vec3 uStrokeColor;
uniform float uSelDotPx;        // radius (logical px) of the marker of selected atoms without a sphere; 0 = none
#ifdef VDW
uniform sampler2D uRad;         // R32F per-atom van der Waals radius (Å)
uniform float uRadScale;
uniform vec4 uVdwColor;         // a > 0: one colour for every sphere
#ifdef BUBBLE
uniform highp sampler2D uCellOrder;   // the cells' rows back to front (render/cells.js cellOrder), 2048 per texture row
uniform highp sampler2D uCells;       // the cells (shaders/bubble.js BUBBLE_DATA): texel 1 of a row holds its atom
flat out int vCell;
#endif
#endif
uniform int uEllip;             // 1: per-atom ellipsoids in uEll
uniform sampler2D uEll;         // RGBA32F, 3 rows per texture row of atoms: axis k (world, unit) + semi-axis (Å)
uniform int uMark;              // 0 none, 1 flat lines, 2 raised lines
uniform float uMarkWidth;       // Å
uniform float uMarkHeight;      // Å: relief of raised markings (R39)
uniform int uGlass;             // bits: 1 glass balls (atom.material "glass"), 4 glass tube joints (bond material
#if defined(GLASS) || defined(FUSED)
uniform int uGlassOne;          // the atom drawn: one glass (or fused) object per draw, back to front (viewer _drawGlass)
#endif
out vec3 vRay;
flat out vec4 vE0;              // ellipsoid: view-space principal axes + semi-axes (w = 0: a sphere)
flat out vec4 vE1;
flat out vec4 vE2;
flat out vec4 vC;               // view-space centre, radius
flat out vec4 vColor;
flat out float vHalo;           // halo width (Å at the centre depth); 0 = not selected or no halo
flat out int vSel;
flat out int vId;
flat out vec3 vHi;
flat out vec3 vLo;
flat out vec3 vStroke;
flat out float vJoint;          // 1 = tube joint: lifted above its bonds in the pick pass (else hardly ever pickable)
flat out float vFogA;           // disc mode: xyzrender fog alpha (faded toward transparency when uFogToAlpha == 1)

void main() {
#if defined(GLASS) || defined(FUSED)
  int i = uGlassOne;
#else
  int i = gl_InstanceID;
#endif
#ifdef VDW
#ifdef BUBBLE
  vCell = int(texelFetch(uCellOrder, ivec2(gl_InstanceID & 2047, gl_InstanceID >> 11), 0).r + 0.5);
  vec4 cellInfo = texelFetch(uCells, ivec2(1, vCell), 0);
  i = int(cellInfo.x + 0.5);
  if (cellInfo.z > 0.5) { gl_Position = OFFSCREEN; return; }   // an empty cell (a duplicate, a ball inside another)
#endif
#endif
  vId = i;
  uint f = atomFlags(i);
  vJoint = (f & 8u) != 0u ? 1.0 : 0.0;
  bool transp = (f & 4u) != 0u;
  if ((f & 1u) != 0u || (uPass == 0 && transp) || (uPass == 1 && !transp)) { gl_Position = OFFSCREEN; return; }
#ifdef PICK
  if ((f & 16u) != 0u) { gl_Position = OFFSCREEN; return; }   // unpickable (viewer.setUnpickable)
#endif
#if !defined(FUSED) && !defined(PICK) && !defined(HALO_ONLY) && !defined(VDW)
  if (uFused == 1 && fusedLine(i, 0).x >= 0.0) { gl_Position = OFFSCREEN; return; }
#endif
#ifndef PICK
  if (uDisc == 1 && (f & 10u) == 8u) { gl_Position = OFFSCREEN; return; }   // unselected tube joint: bond caps join
#endif
  vec4 pr = atomData(i);
  vec3 C = (uView * vec4(pr.xyz, 1.0)).xyz;
  float pxw = pixelWorld(C.z);
  bool sel = (f & 2u) != 0u;
  float r = pr.w;
#ifdef VDW
  r = texelFetch(uRad, atomTc(i), 0).r * uRadScale;
#endif
  vE0 = vec4(0.0); vE1 = vec4(0.0); vE2 = vec4(0.0);
#ifndef VDW
  if (uEllip == 1) {
    ivec2 tc = atomTc(i);
    ivec2 t0 = ivec2(tc.x, 3 * tc.y);
    vec4 e0 = texelFetch(uEll, t0, 0);
    if (e0.w > 0.0) {
      vec4 e1 = texelFetch(uEll, t0 + ivec2(0, 1), 0), e2 = texelFetch(uEll, t0 + ivec2(0, 2), 0);
      mat3 R = mat3(uView);
      vE0 = vec4(normalize(R * e0.xyz), e0.w);
      vE1 = vec4(normalize(R * e1.xyz), e1.w);
      vE2 = vec4(normalize(R * e2.xyz), e2.w);
      r = max(e0.w, max(e1.w, e2.w)) + (uMark == 2 ? uMarkHeight : 0.0);
    }
  }
#endif
#if !defined(VDW) && !defined(PICK)
  bool glassy = uShading == 0 && uDisc == 0 && vE0.w == 0.0
    && ((f & 104u) == 0u ? (uGlass & 1) != 0 : (f & 104u) == 8u && (uGlass & 4) != 0);
#ifdef GLASS
  if (!glassy) { gl_Position = OFFSCREEN; return; }
#elif !defined(HALO_ONLY)
  if (glassy) { gl_Position = OFFSCREEN; return; }
#endif
#endif
  bool selDot = false;
#ifdef PICK
  if (r <= 0.0) r = uMinRadius;   // atoms of wireframe parts are drawn as line ends but stay pickable
#else
  if (r <= 0.0 && sel && uSelDotPx > 0.0) { r = uSelDotPx * pxw; selDot = true; }
#endif
  if (r <= 0.0) { gl_Position = OFFSCREEN; return; }
  vSel = sel && !selDot ? 1 : 0;
  float halo = (sel && !selDot && uHaloPx > 0.0) ? uHaloPx * pxw : 0.0;
#ifdef PICK
  halo = 0.0;
#endif
  vHalo = halo;
  float rq = r + halo + (uDisc == 1 ? 0.5 * uStrokeWorld : 0.0) + 0.75 * pxw;
#ifdef FUSED
  rq = max(rq, uFBound + 0.75 * pxw);   // fused joints: the object's bounding sphere
#endif
  vC = vec4(C, r);
  vec4 col = atomColor(i);
  if (selDot) col.rgb = uSelColor;
#ifdef VDW
  if (uVdwColor.a > 0.0) col.rgb = uVdwColor.rgb;
  col.a = 1.0;
#endif
  vColor = col;

  vHi = col.rgb; vLo = col.rgb; vStroke = uStrokeColor;
  vFogA = 0.0;
  if (uDisc == 1) {
    vec3 base = col.rgb;
    if (uGradient == 1) {
      vHi = xyzrLighten(base, uGrad.x, uGrad.yzw);
      vLo = xyzrDarken(base, uGrad.x, uGrad.yzw);
    }
    float a = fogXyzrAlpha(C.z);
    vFogA = a;
    if (a > 0.0) {
      vHi = fogXyzr(vHi, a);
      vLo = fogXyzr(vLo, a);
      vColor.rgb = fogXyzr(base, a);
      vStroke = fogXyzr(uStrokeColor, a);
    }
  }

  if (uOrtho == 1) {
    vec2 p = C.xy + aCorner * rq;
    vRay = vec3(p, 0.0);
    gl_Position = uProj * vec4(p, C.z, 1.0);
  } else {
    float d = -C.z;
#ifdef FUSED
    if (d - (r + halo) < uNear) { gl_Position = OFFSCREEN; return; }
    vec2 t;
    if (d - rq < uNear) t = vec2((aCorner.x + uProj[2][0]) / uProj[0][0], (aCorner.y + uProj[2][1]) / uProj[1][1]);
    else {
      vec2 bx = sphereBounds(C.x, d, rq), by = sphereBounds(C.y, d, rq);
      t = vec2(aCorner.x < 0.0 ? bx.x : bx.y, aCorner.y < 0.0 ? by.x : by.y);
    }
#else
    if (d - rq < uNear) { gl_Position = OFFSCREEN; return; }
    vec2 bx = sphereBounds(C.x, d, rq), by = sphereBounds(C.y, d, rq);
    vec2 t = vec2(aCorner.x < 0.0 ? bx.x : bx.y, aCorner.y < 0.0 ? by.x : by.y);
#endif
    vRay = vec3(t, -1.0);
    gl_Position = uProj * vec4(t, -1.0, 1.0);
    gl_Position /= gl_Position.w;
  }
  gl_Position.z = 0.0;
}
`;

export const ATOM_FS = /* glsl */ `#version 300 es
${PRELUDE}
${FRAG_CAMERA}
${SHADING}
${PICK_OUT}
${LOOKS}
uniform int uPass;
uniform int uDisc;
uniform int uTrueDepth;        // disc mode: 1 = depth of the real sphere surface, 0 = painter order (centre depth)
uniform float uStrokeWorld;
uniform int uGradient;
uniform float uOutlinePx;       // sphere silhouette ring (logical px), 0 = none
uniform float uOutlineWorld;    // … or in Å
uniform vec3 uOutlineColor;
uniform int uSelHalo;           // 1 = draw halo
uniform float uHaloLift;        // Å: how far in front of the atom centre the halo ring is drawn (≥ bond radius)
uniform float uGrid;            // atom grid: bands from pole to pole (molecule) / lines each way (view), 0 = none (DISP-020)
uniform float uGridPx;          // grid line width (logical px)
uniform vec3 uGridColor;
uniform int uGridFrame;         // 0 molecule (world axes), 1 view (quadrant lines fixed to the screen, R42b)
uniform vec2 uGridTilt;         // view frame: turns (radians) of the vertical / horizontal line, signed toward the corner
uniform float uSelEdgePx;       // selection ring look: dark edge width (logical px) on both sides; 0 = plain ring
uniform float uSelGapPx;        // … and the clear gap (logical px) between the atom and the ring
uniform vec3 uSelEdgeColor;
uniform int uMark;              // ellipsoid markings: 0 none, 1 flat, 2 raised
uniform int uMarkProfile;       // raised: 0 round, 1 square
uniform int uMarkColor;         // 0 black, 1 atom colour
uniform float uMarkWidth;       // Å
uniform float uMarkMinPx;       // one output pixel in logical px (exports: supersample / pixel ratio), the thinnest line
uniform float uMarkHeight;      // Å: relief of raised markings (R39)
#ifdef VDW
uniform sampler2D uOpaqueDepth;
${CLIP_GLSL}
#endif
in vec3 vRay;
flat in vec4 vE0;
flat in vec4 vE1;
flat in vec4 vE2;
flat in vec4 vC;
flat in vec4 vColor;
flat in float vHalo;
flat in int vSel;
flat in int vId;
flat in vec3 vHi;
flat in vec3 vLo;
flat in vec3 vStroke;
flat in float vJoint;
flat in float vFogA;
#ifdef VDW
#ifdef BUBBLE
flat in int vCell;
#endif
#endif
#ifdef FUSED
${FUSED_OBJECT}
#endif
out vec4 oColor;

float lkOutPx, lkOutW, lkGrid, lkGridPx;
vec3 lkOutCol, lkGridCol;
int lkGridFrame;
vec2 lkGridTilt;
void initLook() {
  gLook = atomLook(vId);
  lkOutPx = uOutlinePx; lkOutW = uOutlineWorld; lkOutCol = uOutlineColor;
  lkGrid = uGrid; lkGridPx = uGridPx; lkGridCol = uGridColor; lkGridFrame = uGridFrame; lkGridTilt = uGridTilt;
  if (lookOwn()) {
    vec4 o = uLookLine[gLook], g = uLookGrid[gLook];
    lkOutPx = o.x; lkOutW = o.y; lkOutCol = uLookLineColor[gLook].rgb;
    lkGrid = g.x; lkGridPx = g.y; lkGridFrame = int(g.z + 0.5);
    lkGridCol = uLookGridColor[gLook].rgb; lkGridTilt = uLookGridTilt[gLook].xy;
  }
}

uniform int uAtomMat;
uniform int uJointMat;
${MATERIALS}
vec3 shadeAtom(vec3 base, vec3 N, vec3 V) {
  int m = vJoint > 0.5 ? uJointMat : uAtomMat;
  if (m == 0 || lookOwn() || uShading != 0) return shadeLook(base, N, V);
  return shadeMat(m, base, N, V, 1.0, 1.0);
}

#ifdef GLASS
${GLASS_GLSL}
#ifdef BUBBLE
${BUBBLE_DATA}
${BUBBLE_GLASS}
#endif
vec3 glassBall(vec3 ro, vec3 rd, vec3 C, float r, float ta, float tb, vec3 P, vec3 N, vec3 V, out vec3 Tv, out vec4 S) {
  vec2 fc = gl_FragCoord.xy;
  float lr = length(rd), jit = glassNoise(fc);
  vec4 S0 = texelFetch(uGlassBg, ivec2(fc), 0);
  float tO = -glassZ(texelFetch(uGlassDepth, ivec2(fc), 0).r);
  bool backWall = tb < tO + 0.03 / lr;
  float x = clamp((min(tb, tO) - ta) * lr / (2.0 * r), 0.0, 1.0);   // path inside / diameter
  float rpx = r / pixelWorld(C.z) * uPxRatio;                 // radius in target pixels
  vec3 Nb = (ro + tb * rd - C) / r;
  if (uGlassL.x > 0.5) {
    vec3 o, d, Nq;
    float path;
    glassBallExit(P, N, rd / lr, C, r, o, d, path, Nq);
    vec4 Sx = glassSee(o, d, jit, uGlassP.y * 0.35 * rpx);
    if (backWall) { S = Sx; Nb = Nq; x = clamp(path / (2.0 * r), 0.0, 1.0); } else S = S0;
  } else {
    S = glassMagnify(P, N, ta, lr, r, rpx, S0, jit);   // uniform control flow (quad average)
    if (!backWall) S = S0;
  }
  return glassSurface(vColor.rgb, N, V, Nb, backWall, x, S, Tv);
}
#endif

float xyzrT(vec2 p) {
  const vec2 F = vec2(-0.34, 0.34);
  const float rr = 1.32;
  vec2 d = -F;
  vec2 e = p - F;
  float a = dot(d, d) - rr * rr;
  float ed = dot(e, d);
  return (ed - sqrt(max(ed * ed - a * dot(e, e), 0.0))) / a;
}

bool ringColor(float over, float w, out vec3 c) {
  c = uSelColor;
  if (uSelEdgePx <= 0.0) return true;
  if (over < uSelGapPx) return false;
  if (over < uSelGapPx + uSelEdgePx || over > w - uSelEdgePx) c = uSelEdgeColor;
  return true;
}

void emit(vec3 col, float alpha) {
#ifdef PICK
  oColor = packPick(1, vId);
#else
#ifdef HALO_ONLY
  discard;
#endif
  if (vSel == 1 && uSelTint > 0.0) col = mix(col, uSelColor, uSelTint);
  alpha *= fogXyzrKeep(vFogA);
  oColor = vec4(col * alpha, alpha);
#endif
}

#ifndef VDW
float ellRay(vec3 ro, vec3 rd, vec3 C, float grow, out float t, out float rho) {
  vec3 oc = ro - C;
  vec3 a = vec3(vE0.w, vE1.w, vE2.w) + grow;
  vec3 so = vec3(dot(vE0.xyz, oc), dot(vE1.xyz, oc), dot(vE2.xyz, oc)) / a;
  vec3 sd = vec3(dot(vE0.xyz, rd), dot(vE1.xyz, rd), dot(vE2.xyz, rd)) / a;
  float A = dot(sd, sd), B = dot(so, sd), Cc = dot(so, so) - 1.0;
  float disc = B * B - A * Cc;
  t = (-B - sqrt(max(disc, 0.0))) / A;
  rho = sqrt(max(dot(so, so) - B * B / A, 0.0));
  return disc;
}
vec3 ellNormal(vec3 P, vec3 C, float grow) {
  vec3 d = P - C;
  vec3 a = vec3(vE0.w, vE1.w, vE2.w) + grow;
  vec3 s = vec3(dot(vE0.xyz, d), dot(vE1.xyz, d), dot(vE2.xyz, d)) / (a * a);
  return normalize(s.x * vE0.xyz + s.y * vE1.xyz + s.z * vE2.xyz);
}
int ellMarking(vec3 P, vec3 C, vec3 N, out float dist, out float rate, out vec3 T) {
  dist = 1e9; rate = 1.0; T = vec3(0.0);
  if (uMark == 0) return -1;
  vec3 d = P - C;
  vec3 u = vec3(dot(vE0.xyz, d), dot(vE1.xyz, d), dot(vE2.xyz, d));
  int k = abs(u.x) < abs(u.y) ? (abs(u.x) < abs(u.z) ? 0 : 2) : (abs(u.y) < abs(u.z) ? 1 : 2);
  vec3 e = k == 0 ? vE0.xyz : (k == 1 ? vE1.xyz : vE2.xyz);
  dist = k == 0 ? u.x : (k == 1 ? u.y : u.z);
  float nz = max(abs(N.z), 0.03);
  vec2 g = vec2(e.x - e.z * N.x / (N.z >= 0.0 ? nz : -nz), e.y - e.z * N.y / (N.z >= 0.0 ? nz : -nz));
  rate = pixelWorld(P.z) * max(length(g), 1e-4);
  T = e - dot(e, N) * N;
  float tl = length(T);
  T = tl > 1e-5 ? T / tl : vec3(0.0);
  return k;
}
const float MARK_CAP = 0.06;
vec2 markLine(float hw, float rate, float pw, float minorPx) {
  float one = max(uMarkMinPx, 1e-3);
  float w = max(2.0 * hw / rate, min(2.0 * hw / pw, one));
  w = min(w, 2.0 * MARK_CAP * minorPx);
  return w >= one ? vec2(0.5 * w, 1.0) : vec2(0.5 * one, w / one);
}
vec3 markShade(vec3 N, vec3 V, vec3 T, float dist, float rate, float pw, float minorPx, out float cov) {
  float hw = 0.5 * uMarkWidth;
  vec2 ln = markLine(hw, rate, pw, minorPx);
  float hwPx = ln.x;                                // half width in logical pixels
  float aa = 0.5 / max(uPxRatio, 0.05);             // half a render pixel of anti-aliasing (also when an export
  cov = ln.y * clamp((hwPx - abs(dist) / rate) / (2.0 * aa) + 0.5, 0.0, 1.0);
  vec3 base = uMarkColor == 1 ? vColor.rgb : vec3(0.0);
  return uMarkColor == 1 ? base * 0.45 : base;   // flat lines (also the thin-line look of raised ones, R39)
}

const float RAISED_CAP = 0.12;            // half width <= RAISED_CAP x the projected minor radius
const vec2 RAISED_FADE = vec2(2.0, 3.5);  // full width in output px: flat look below 2, full relief above 3.5
const float RAISED_BEVEL = 0.25;          // square: bevelled top edges, fraction of min(a, h)
const float RAISED_S_MAX = 2.0;           // parallax slope clamp (the surface curves away)
const float RAISED_BLACK = 0.12;          // "black" marking material
const vec2 RAISED_SHEEN = vec2(0.3, 6.0); // broad gloss lobe (weight, exponent)
const float RAISED_SEAM = 0.55;           // contact seam at the feet
const float RAISED_SHADOW = 0.25;
const float RAISED_TOP_GLOSS = 0.3;        // square: gloss factor of the flat top         // cast shadow on the side away from the light

float raisedBlend(float facingPx) {
  return smoothstep(RAISED_FADE.x, RAISED_FADE.y, facingPx / max(uMarkMinPx, 1e-3));
}
void raisedSize(float minorPx, float pw, out float a, out float h, out float k) {
  float hw = 0.5 * uMarkWidth;
  a = min(hw, RAISED_CAP * minorPx * pw);
  h = uMarkHeight * a / max(hw, 1e-6);
  k = raisedBlend(2.0 * a / pw);
}
bool raisedHit(float x0, float s, float a, float h, out vec2 lohi, out vec2 n2, out float y) {
  s = clamp(s, -RAISED_S_MAX, RAISED_S_MAX);
  if (uMarkProfile == 0) {
    float R = sqrt(a * a + h * h * s * s);
    lohi = s > 0.0 ? vec2(-R, a) : vec2(-a, R);
    float A = s * s / (a * a) + 1.0 / (h * h), B = x0 * s / (a * a), Cq = x0 * x0 / (a * a) - 1.0;
    float disc = B * B - A * Cq;
    y = (-B + sqrt(max(disc, 0.0))) / A;
    bool hit = disc >= 0.0 && y >= 0.0;
    y = max(y, 0.0);
    n2 = normalize(vec2((x0 + s * y) / (a * a), y / (h * h)));
    return hit;
  }
  float c = RAISED_BEVEL * min(a, h);
  float v1 = -a - (h - c) * s, v2 = -a + c - h * s, v3 = a - c - h * s, v4 = a - (h - c) * s;
  lohi = vec2(min(min(-a, a), min(min(v1, v2), min(v3, v4))), max(max(-a, a), max(max(v1, v2), max(v3, v4))));
  const float r = 0.70710678;
  float db = (a + h - c) * r;
  vec3 F[5] = vec3[5](vec3(-1.0, 0.0, a), vec3(1.0, 0.0, a), vec3(0.0, 1.0, h), vec3(-r, r, db), vec3(r, r, db));
  float up = 1e9, low = 0.0;
  bool ok = true;
  n2 = vec2(0.0, 1.0);
  for (int i = 0; i < 5; i++) {
    float cc = F[i].x * s + F[i].y, rhs = F[i].z - F[i].x * x0;
    if (abs(cc) < 1e-12) { if (rhs < 0.0) ok = false; continue; }
    if (cc > 0.0) { if (rhs / cc < up) { up = rhs / cc; n2 = F[i].xy; } }
    else low = max(low, rhs / cc);
  }
  y = clamp(up, 0.0, h);
  return ok && up >= low && up >= 0.0;
}
vec2 raisedNormal2(float x, float a, float h) {
  if (uMarkProfile == 0) return normalize(vec2(x / (a * a), sqrt(max(1.0 - (x / a) * (x / a), 0.0)) / h));
  float c = RAISED_BEVEL * min(a, h);
  return abs(x) > a - c ? vec2(sign(x) * 0.70710678, 0.70710678) : vec2(0.0, 1.0);
}
float raisedHeight(float x, float a, float h) {
  if (abs(x) >= a) return 0.0;
  if (uMarkProfile == 0) return h * sqrt(max(1.0 - (x / a) * (x / a), 0.0));
  float c = RAISED_BEVEL * min(a, h);
  return min(h, h - c + (a - abs(x)));
}
float raisedSeam(float x0, float a, float h, float seamW, float lT, float lN) {
  float e = abs(x0) - a;
  if (e < 0.0) return RAISED_SEAM;
  float dark = RAISED_SEAM * (1.0 - smoothstep(0.0, seamW, e));
  if (lN > 0.0 && lT != 0.0 && sign(x0) == -sign(lT)) {
    float len = min(h * abs(lT) / max(lN, 0.3), 1.5 * h);
    if (len > 0.0) dark = max(dark, RAISED_SHADOW * (1.0 - smoothstep(0.0, len, e)));
  }
  return dark;
}
vec3 raisedLight(vec3 b, vec3 n, vec3 V, float gloss) {
  float nd = max(dot(n, uLightDir), 0.0);
  vec3 H = normalize(uLightDir + V);
  float nh = max(dot(n, H), 0.0);
  float sp = uSpecular * pow(nh, uShininess) + gloss * RAISED_SHEEN.x * pow(nh, RAISED_SHEEN.y);
  return b * (uAmbient + uDiffuse * nd) + sp;
}
vec3 raisedBaseColor() { return uMarkColor == 1 ? vColor.rgb * 0.5 : vec3(RAISED_BLACK); }
vec3 raisedMark(vec3 body, bool contour, vec3 contourCol, bool flatLook, vec3 N, vec3 V, vec3 rd, vec3 T, float dist,
                float rate, float pw, float minorPx) {
  float cov;
  vec3 fc = markShade(N, V, T, dist, rate, pw, minorPx, cov);
  if (flatLook) fc = fogXyzr(fc, vFogA);
  vec3 flatC = contour ? contourCol : mix(body, fc, cov);
  float a, h, k;
  raisedSize(minorPx, pw, a, h, k);
  if (k <= 0.0 || h <= 0.0) return flatC;
  float rdN = dot(rd, N);
  float s = dot(rd, T) / (rdN < -1e-4 ? rdN : -1e-4);
  vec2 lohi, n2; float y;
  bool hit = raisedHit(dist, s, a, h, lohi, n2, y);
  float aa = 0.5 / max(uPxRatio, 0.05);
  float tcov = clamp(min(dist - lohi.x, lohi.y - dist) / rate / (2.0 * aa) + 0.5, 0.0, 1.0);
  if (!hit && tcov > 0.0) {
    float x0 = clamp(dist, lohi.x + 1e-3 * a, lohi.y - 1e-3 * a);
    raisedHit(x0, s, a, h, lohi, n2, y);
  }
  vec3 n = normalize(n2.x * T + n2.y * N);
  float gloss = uMarkProfile == 1 && n2.y > 0.999 ? RAISED_TOP_GLOSS : 1.0;
  vec3 tc = raisedLight(raisedBaseColor(), n, V, gloss) * mix(0.55, 1.0, smoothstep(0.0, 0.6 * h, y));
  if (flatLook) tc = fogXyzr(tc, vFogA);
  float dark = raisedSeam(dist, a, h, max(0.2 * a, uMarkMinPx * rate), dot(uLightDir, T), dot(uLightDir, N));
  vec3 under = contour ? contourCol : body * (1.0 - dark);
  return mix(flatC, mix(under, tc, tcov), k);
}

float ellRhoAt(vec2 off, vec3 C) {
  vec3 ro, rd;
  viewRay(vRay + vec3(off * uPixelScale, 0.0), ro, rd);
  float t, rho;
  ellRay(ro, rd, C, 0.0, t, rho);
  return rho;
}
float ellMinorRadius() {
  vec3 a2 = vec3(vE0.w * vE0.w, vE1.w * vE1.w, vE2.w * vE2.w);
  float m00 = a2.x * vE0.x * vE0.x + a2.y * vE1.x * vE1.x + a2.z * vE2.x * vE2.x;
  float m11 = a2.x * vE0.y * vE0.y + a2.y * vE1.y * vE1.y + a2.z * vE2.y * vE2.y;
  float m01 = a2.x * vE0.x * vE0.y + a2.y * vE1.x * vE1.y + a2.z * vE2.x * vE2.y;
  float h = 0.5 * (m00 + m11), q = sqrt(max(0.25 * (m00 - m11) * (m00 - m11) + m01 * m01, 0.0));
  return sqrt(max(h - q, 0.0));
}

void drawEllipsoid(vec3 ro, vec3 rd, vec3 C, float alpha) {
  float t, rho;
  float disc = ellRay(ro, rd, C, 0.0, t, rho);
  float gx = ellRhoAt(vec2(0.5, 0.0), C) - ellRhoAt(vec2(-0.5, 0.0), C);
  float gy = ellRhoAt(vec2(0.0, 0.5), C) - ellRhoAt(vec2(0.0, -0.5), C);
  float grho = length(vec2(gx, gy));
  float outPx = (rho - 1.0) / max(grho, 1e-6);
  float pw = pixelWorld(C.z);
  float minorPx = ellMinorRadius() / pw;
  bool flatLook = uDisc == 1;
  float sw = flatLook ? uStrokeWorld / pw : (lkOutW > 0.0 ? lkOutW / pw : lkOutPx);   // contour px
  float swIn = flatLook ? 0.5 * sw : sw, swOut = flatLook ? 0.5 * sw : 0.0;
  bool ridge = false;
  vec3 P, N;
  float ridgeX = 0.0, ridgeA = 1.0, ridgeH = 1.0;
  vec3 ridgeT = vec3(0.0);
  if (disc < 0.0 || outPx > 0.0) {
    if (uMark == 2) {
      float ra, rh, rk;
      raisedSize(minorPx, pw, ra, rh, rk);
      float hk = rh * rk;
      if (hk > 0.0 && outPx * pw < hk) {
        vec3 Pc = ro + t * rd;
        vec3 Pg = C + (Pc - C) / max(rho, 1.0);
        vec3 N2 = ellNormal(Pg, C, 0.0);
        float dist, rate; vec3 T;
        if (ellMarking(Pg, C, N2, dist, rate, T) >= 0 && max(outPx, 0.0) * pw < raisedHeight(dist, ra, hk)) {
          P = Pc; N = N2; ridge = true;
          ridgeX = dist; ridgeT = T; ridgeA = ra; ridgeH = hk;
        }
      }
    }
    if (!ridge) {
      if (swOut > 0.0 && outPx < swOut) {
        gl_FragDepth = windowDepth(C);
#ifdef PICK
        oColor = packPick(1, vId);
#else
        emit(flatLook ? vStroke : lkOutCol, alpha);
#endif
        return;
      }
      if (vHalo > 0.0 && outPx - swOut < vHalo / pw) {
#ifdef PICK
        discard;
#else
        vec3 rc;
        if (!ringColor(outPx - swOut, vHalo / pw, rc)) discard;
        float lift = min(max(max(vE0.w, vE1.w), vE2.w) + vHalo, uHaloLift);
        gl_FragDepth = flatLook ? windowDepth(C) : windowDepth(C + vec3(0.0, 0.0, lift));
        oColor = vec4(rc, 1.0);
        return;
#endif
      }
      discard;
    }
  } else {
    P = ro + t * rd;
    N = ellNormal(P, C, 0.0);
  }
#ifdef PICK
  gl_FragDepth = windowDepth(P);
  oColor = packPick(1, vId);
#else
  gl_FragDepth = (flatLook && uTrueDepth == 0) ? windowDepth(C) : windowDepth(P);
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-P);
  vec3 col;
  if (flatLook) {
    if (uGradient == 1) {
      float tg = xyzrT(N.xy);
      col = tg < 0.4 ? mix(vHi, vColor.rgb, tg / 0.4) : mix(vColor.rgb, vLo, clamp((tg - 0.4) / 0.6, 0.0, 1.0));
    } else col = vColor.rgb;
  } else col = shadeAtom(vColor.rgb, N, V);
  float dist, rate; vec3 T;
  if (ridge) {
    vec2 n2 = raisedNormal2(ridgeX, ridgeA, ridgeH);
    col = raisedLight(raisedBaseColor(), normalize(n2.x * ridgeT + n2.y * N), V,
                      uMarkProfile == 1 && n2.y > 0.999 ? RAISED_TOP_GLOSS : 1.0);
    if (flatLook) col = fogXyzr(col, vFogA);
  } else if (uMark == 2) {
    bool contour = -outPx < swIn;
    vec3 cc = flatLook ? vStroke : lkOutCol;
    if (ellMarking(P, C, N, dist, rate, T) >= 0)
      col = raisedMark(col, contour, cc, flatLook, N, V, rd, T, dist, rate, pixelWorld(P.z), minorPx);
    else if (contour) col = cc;
  } else {
    if (ellMarking(P, C, N, dist, rate, T) >= 0) {
      float cov;
      vec3 mc = markShade(N, V, T, dist, rate, pixelWorld(P.z), minorPx, cov);
      if (flatLook) mc = fogXyzr(mc, vFogA);
      col = mix(col, mc, cov);
    }
    if (-outPx < swIn) col = flatLook ? vStroke : lkOutCol;
  }
  if (vSel == 1 && uSelTint > 0.0) col = mix(col, uSelColor, uSelTint);
  if (flatLook) {
    alpha *= fogXyzrKeep(vFogA);
  } else {
    col = fogMix(col, fogLinear(P.z));
    alpha *= gFogKeep;
  }
#ifdef HALO_ONLY
  discard;
#endif
  oColor = vec4(col * alpha, alpha);
#endif
}
#endif

#ifdef VDW
#ifdef BUBBLE
${BUBBLE_DATA}
${BUBBLE_VDW}
#endif
#endif

#ifdef FUSED
${FUSED_FS}
#endif

void main() {
  initLook();
  vec3 ro, rd;
  viewRay(vRay, ro, rd);
#ifdef FUSED
  fusedDraw(ro, rd);   // fused joints (shaders/fused.js)
  return;
#endif
#ifdef VDW
#ifdef BUBBLE
  bubbleVdw(ro, rd);   // the vdW overlay's bubbles (shaders/bubble.js)
  return;
#endif
#endif
  vec3 C = vC.xyz;
  float r = vC.w;
  float alpha = uPass == 1 ? vColor.a : 1.0;
#ifndef VDW
  if (vE0.w > 0.0) { drawEllipsoid(ro, rd, C, alpha); return; }
#endif

  if (uDisc == 1) {
    vec3 q = uOrtho == 1 ? vec3(vRay.xy, C.z) : rd * (C.z / rd.z);
    vec2 p = (q.xy - C.xy) / r;
    float rr = length(p);
    float sw = uStrokeWorld / r;
#ifdef PICK
    gl_FragDepth = windowDepth(C + vec3(0.0, 0.0, 0.02 * vJoint));
#else
    gl_FragDepth = windowDepth(C);
#endif
    if (uTrueDepth == 1 && rr < 1.0) {
      vec3 oc = ro - C;
      float hb = dot(oc, rd), hc = dot(oc, oc) - r * r;
      float h = hb * hb - hc * dot(rd, rd);
      if (h >= 0.0) gl_FragDepth = windowDepth(ro + ((-hb - sqrt(h)) / dot(rd, rd)) * rd);
    }
    if (rr > 1.0 + 0.5 * sw) {
      if (vHalo > 0.0 && rr * r < r + 0.5 * uStrokeWorld + vHalo) {
#ifdef PICK
        discard;
#else
        float pw = pixelWorld(C.z);
        vec3 rc;
        if (!ringColor((rr * r - r - 0.5 * uStrokeWorld) / pw, vHalo / pw, rc)) discard;
        oColor = vec4(rc, 1.0);
        return;
#endif
      }
      discard;
    }
    vec3 col;
    if (sw > 0.0 && rr > 1.0 - 0.5 * sw) col = vStroke;
    else if (uGradient == 1) {
      float t = xyzrT(p);
      col = t < 0.4 ? mix(vHi, vColor.rgb, t / 0.4) : mix(vColor.rgb, vLo, clamp((t - 0.4) / 0.6, 0.0, 1.0));
    } else col = vColor.rgb;
    emit(col, alpha);
    return;
  }

  vec3 oc = ro - C;
  float a = dot(rd, rd), b = dot(rd, oc), c = dot(oc, oc) - r * r;
  float disc = b * b - a * c;
  float rho2 = max(dot(oc, oc) - b * b / a, 0.0);
  if (disc < 0.0) {
    if (vHalo > 0.0 && rho2 < (r + vHalo) * (r + vHalo)) {
#ifdef PICK
      discard;
#else
      float pw = pixelWorld(C.z);
      vec3 rc;
      if (!ringColor((sqrt(rho2) - r) / pw, vHalo / pw, rc)) discard;
      gl_FragDepth = windowDepth(C + vec3(0.0, 0.0, min(r + vHalo, uHaloLift)));
      oColor = vec4(rc, 1.0);
      return;
#endif
    }
    discard;
  }
  float t = (-b - sqrt(disc)) / a;
  vec3 P = ro + t * rd;
#ifdef VDW
  float inner = 1.0;
  if (clipOut(P)) {                    // clip planes: the front is cut away, the inner face behind it shows
    P = ro + ((-b + sqrt(disc)) / a) * rd;
    if (clipOut(P)) discard;
    inner = -1.0;
  }
#endif
#ifdef PICK
  gl_FragDepth = windowDepth(P + vec3(0.0, 0.0, 2.0 * r * vJoint));
  oColor = packPick(1, vId);
#else
  gl_FragDepth = windowDepth(P);
#ifdef VDW
  if (gl_FragDepth >= texelFetch(uOpaqueDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
#endif
  vec3 N = (P - C) / r;
#ifdef VDW
  N *= inner;
#endif
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-P);
#ifdef VDW
  vec3 col = shadeLook(vColor.rgb, N, V);
#elif defined(GLASS)
  vec3 Tv; vec4 S;
#ifdef BUBBLE
  vec3 col = bubbleGlass(ro, rd, C, r, t, (-b + sqrt(disc)) / a, P, N, V, Tv, S);   // a bubble-glass cell
#else
  vec3 col = glassBall(ro, rd, C, r, t, (-b + sqrt(disc)) / a, P, N, V, Tv, S);
#endif
#else
  vec3 col = shadeAtom(vColor.rgb, N, V);
#endif
#ifndef VDW
  if (lkGrid > 0.0) {
    float k = lkGrid / 3.14159265;
    float dA;
    if (lkGridFrame == 1) {
      vec3 w = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-C);
      vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), w));
      vec3 v = cross(w, u);
      vec3 Nv = vec3(dot(N, u), dot(N, v), dot(N, w));
      float dV = abs(fract((atan(Nv.x, Nv.z + 1e-7) - lkGridTilt.x) * k + 0.5) - 0.5) / k * length(Nv.xz);
      float dH = abs(fract((atan(Nv.y, Nv.z + 1e-7) - lkGridTilt.y) * k + 0.5) - 0.5) / k * length(Nv.yz);
      dA = min(dV, dH);
    } else {
      vec3 Nw = transpose(mat3(uView)) * N;
      float lat = asin(clamp(Nw.z, -1.0, 1.0));
      float lon = atan(Nw.y, Nw.x);
      float dLat = abs(fract(lat * k + 0.5) - 0.5) / k;
      float dLon = abs(fract(lon * k + 0.5) - 0.5) / k * cos(lat);
      dA = min(dLat, dLon);
    }
    float dpx = dA * r / pixelWorld(P.z);
    float h = 0.5 * lkGridPx;
    float gc = 0.85 * (1.0 - smoothstep(h - 0.5, h + 0.5, dpx));
    col = mix(col, lkGridCol, gc);
#ifdef GLASS
    Tv *= 1.0 - gc;
#endif
  }
#endif
  float ow = lkOutW > 0.0 ? lkOutW : lkOutPx * pixelWorld(C.z);
  if (ow > 0.0 && sqrt(rho2) > r - ow) col = lkOutCol;
  if (vSel == 1 && uSelTint > 0.0) col = mix(col, uSelColor, uSelTint);
#ifdef GLASS
  if (ow > 0.0 && sqrt(rho2) > r - ow) Tv = vec3(0.0);
  if (vSel == 1 && uSelTint > 0.0) Tv *= 1.0 - uSelTint;
#else
  col = fogMix(col, fogLinear(P.z));
#endif
  alpha *= gFogKeep;
#ifdef HALO_ONLY
  discard;
#endif
#ifdef GLASS
  oColor = glassOut(col, Tv, S, P.z);   // no blending: S holds what is behind (shaders/common.js GLASS_GLSL)
#else
  oColor = vec4(col * alpha, alpha);
#endif
#endif
}
`;
