import { PRELUDE, SHADING, PICK_OUT } from "./common.js";
import { RAMP_GLSL, VOLUME_GLSL } from "./mesh.js";
import { DASH_GLSL } from "./dash.js";

const LINE_UNIFORMS = /* glsl */ `
uniform vec2 uTargetPx;        // render-target size in logical pixels
uniform float uWidthPx;
uniform vec2 uDashPx;          // on, off (logical px); on = 0 → solid
uniform vec4 uColor;
uniform int uInstanceColor;
uniform int uFog;
uniform int uPass;
uniform float uDepthBias;
uniform int uColorMode;
uniform vec3 uUniformColor;
uniform vec3 uOrderColors[7];
uniform float uOffsetPx;
uniform vec4 uKindDash[4];      // per bond kind (solid, aromatic, H-bond, partial): on, off (bond widths), mode, count
uniform float uDashUnit;        // bond width of the dash patterns (Å)
uniform vec3 uBgColor;
uniform int uGlobalWire;
uniform int uPeriodic;         // wireframe bonds between periodic images are not drawn (as in bonds.js)
uniform mat3 uCellInv;
`;

export const LINE_VS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
${LINE_UNIFORMS}
${DASH_GLSL}
layout(location = 0) in vec2 aCorner;
#ifdef WIRE
layout(location = 1) in uvec4 aEnds;
layout(location = 2) in vec4 aParams;
layout(location = 3) in vec4 aStyle;
layout(location = 4) in vec4 aColor;
#else
layout(location = 1) in vec3 aA;
layout(location = 2) in vec3 aB;
layout(location = 3) in vec4 aCol;
layout(location = 4) in vec2 aAtoms;
#endif
#ifdef MESHWIRE
layout(location = 5) in vec4 aColB;   // VCOLOR: colour at B (aCol: colour at A)
layout(location = 6) in vec2 aScal;   // SCALAR: mapped values at A, B
flat out vec2 vScal;
#ifdef VOLUME
uniform mat4 uWorldToTex;             // world (Å) → 3-D texture coordinates of the mapped volume
flat out vec3 vTexA;
flat out vec3 vTexB;
#endif
#endif
out vec2 vLocal;             // along, across (logical px)
flat out vec2 vLenHw;         // segment length, half width (logical px)
flat out vec4 vColA;
flat out vec4 vColB;
flat out vec2 vSplitZ;        // split fraction, view z (fog)
flat out vec2 vDash;          // on, off (logical px); on = 0 → solid
#ifdef WIRE
flat out vec4 vDP;            // dash pattern along the bond (dashPattern, Å from atom i)
flat out vec4 vDW;            // clip w of the two ends, bond length (Å), kind
#endif
flat out int vId;

void main() {
  vec3 A, B;
  vec4 ca4, cb4;
  float offPx = 0.0;
  vId = gl_InstanceID;
#ifdef WIRE
  int i = int(aEnds.x), j = int(aEnds.y);
  uint fi = atomFlags(i), fj = atomFlags(j);
  bool transp = ((fi | fj) & 4u) != 0u;
  if (((fi | fj) & 1u) != 0u || (uPass == 0 && transp) || (uPass == 1 && !transp)) { gl_Position = OFFSCREEN; return; }
#ifdef PICK
  if (((fi | fj) & 16u) != 0u) { gl_Position = OFFSCREEN; return; }   // bond of an unpickable atom
#endif
  float rov = aStyle.x;
  bool wireInst = (rov < -0.5 && rov > -1.5) || (rov == 0.0 && uGlobalWire == 1);
  if (!wireInst) { gl_Position = OFFSCREEN; return; }
  A = atomData(i).xyz; B = atomData(j).xyz;
  if (uPeriodic == 1 && any(greaterThan(abs((B - A) * uCellInv), vec3(0.501)))) { gl_Position = OFFSCREEN; return; }
  vec4 ci = atomColor(i), cj = atomColor(j);
  float al = min(ci.a, cj.a);
  int cmode = aStyle.y > 0.5 ? 0 : uColorMode;   // forced half-bond colours (mixed schemes)
  if (cmode == 1) { ci.rgb = uUniformColor; cj.rgb = uUniformColor; }
  else if (cmode == 2) { vec3 oc = uOrderColors[clamp(int(aParams.w), 0, 6)]; ci.rgb = oc; cj.rgb = oc; }
  if (aColor.a > 0.0) { ci.rgb = aColor.rgb; cj.rgb = aColor.rgb; }
  ci.a = al; cj.a = al;
  vColA = ci; vColB = cj;
  vSplitZ.x = 0.5;
  offPx = aParams.x * uOffsetPx;
  vDash = vec2(0.0);
  vId = int(aEnds.w);
#else
  A = aAtoms.x >= 0.0 ? atomData(int(aAtoms.x)).xyz : aA;
  B = aAtoms.y >= 0.0 ? atomData(int(aAtoms.y)).xyz : aB;
#ifdef VCOLOR
  vColA = vec4(aCol.rgb, aCol.a * uColor.a); vColB = vec4(aColB.rgb, aColB.a * uColor.a);   // uColor.a: opacity
#else
  vec4 c = uInstanceColor == 1 ? aCol : uColor;
  vColA = c; vColB = c;
#endif
  vSplitZ.x = 1.0;
  vDash = uDashPx;
#ifdef MESHWIRE
  vScal = aScal;
#ifdef VOLUME
  vTexA = (uWorldToTex * vec4(A, 1.0)).xyz;
  vTexB = (uWorldToTex * vec4(B, 1.0)).xyz;
#endif
#endif
#endif
  vec3 Av = (uView * vec4(A, 1.0)).xyz, Bv = (uView * vec4(B, 1.0)).xyz;
  vSplitZ.y = 0.5 * (Av.z + Bv.z);
  ca4 = uProj * vec4(Av, 1.0);
  cb4 = uProj * vec4(Bv, 1.0);
  if (ca4.w <= 1e-6 || cb4.w <= 1e-6) { gl_Position = OFFSCREEN; return; }
#ifdef WIRE
  {
    int kind = clamp(int(aParams.z + 0.5), 0, 3);
    float Lw = length(Bv - Av);
    vDP = dashPattern(uKindDash[kind], uDashUnit, Lw, 0.0, Lw, 0.0);   // the dashes end at their length (shrink)
    vDW = vec4(ca4.w, cb4.w, Lw, float(kind));
  }
#endif
  vec2 half_ = 0.5 * uTargetPx;
  vec2 sa = ca4.xy / ca4.w * half_, sb = cb4.xy / cb4.w * half_;
  vec2 d = sb - sa;
  float L = length(d);
  vec2 dir = L > 1e-6 ? d / L : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  sa += n * offPx; sb += n * offPx;
  float hw = 0.5 * uWidthPx;
  float m = hw + 1.0 / uPxRatio;
  vec2 P = (aCorner.x < 0.5 ? sa - dir * m : sb + dir * m) + n * (aCorner.y * m);
  float z = aCorner.x < 0.5 ? ca4.z / ca4.w : cb4.z / cb4.w;
  gl_Position = vec4(P / half_, z - uDepthBias, 1.0);
  vLocal = vec2(aCorner.x < 0.5 ? -m : L + m, aCorner.y * m);
  vLenHw = vec2(L, hw);
}
`;

export const LINE_FS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
${PICK_OUT}
${LINE_UNIFORMS}
#ifdef MESHWIRE
${RAMP_GLSL}
flat in vec2 vScal;
#ifdef VOLUME
${VOLUME_GLSL}
flat in vec3 vTexA;
flat in vec3 vTexB;
#endif
#endif
in vec2 vLocal;
flat in vec2 vLenHw;
flat in vec4 vColA;
flat in vec4 vColB;
flat in vec2 vSplitZ;
flat in vec2 vDash;
#ifdef WIRE
flat in vec4 vDP;
flat in vec4 vDW;
#endif
flat in int vId;
${DASH_GLSL}
out vec4 oColor;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  float L = vLenHw.x, hw = vLenHw.y;
  float along = vLocal.x;
#ifdef MESHWIRE
  float tw = L > 1e-6 ? clamp(along / L, 0.0, 1.0) : 0.0;
  vec4 cw = mix(vColA, vColB, tw);
#ifdef SCALAR
  cw.rgb = ramp((mix(vScal.x, vScal.y, tw) - uScalarRange.x) / max(uScalarRange.y - uScalarRange.x, 1e-30));
#endif
#ifdef VOLUME
  vec3 wtex = mix(vTexA, vTexB, tw);
  bool wout = uVolClip == 1 && (any(lessThan(wtex, vec3(0.0))) || any(greaterThan(wtex, vec3(1.0))));
  float val = uVolCubic == 1 ? volCubic(wtex) : texture(uVol, wtex).r;
  cw.rgb = volColor(val);
  if (wout) discard;
#endif
#endif
  float dist = length(vec2(along - clamp(along, 0.0, L), vLocal.y));
#ifdef WIRE
  if (vDW.w > 0.5 && vDP.y * L / max(vDW.z, 1e-6) >= 2.5)
    dist = dashDistance(along, vLocal.y, L, vDW.z, vDW.x, vDW.y, vDP, hw + 1.0 / uPxRatio, hw);
#endif
  if (vDash.x > 0.0 && along >= 0.0 && along <= L) {
    if (mod(along, vDash.x + vDash.y) > vDash.x) discard;
  }
  float cov = clamp((hw - dist) * uPxRatio + 0.5, 0.0, 1.0);
  if (cov <= 0.0) discard;
#ifdef MESHWIRE
  vec4 c = cw;
#else
  vec4 c = along < vSplitZ.x * L ? vColA : vColB;
#endif
#ifdef PICK
  if (cov < 0.5) discard;
#ifdef WIRE
  oColor = packPick(2, vId);
#else
  oColor = packPick(5, vId);
#endif
#else
  vec3 col = c.rgb;
#ifdef WIRE
  float lb = luma(uBgColor);
  if (abs(luma(col) - lb) < 0.14) col = mix(col, vec3(lb > 0.5 ? 0.0 : 1.0), 0.35);
#endif
  if (uFog == 1) col = fogCue(col, vSplitZ.y);
#ifdef WIRE
  if (cov < 0.5) discard;
  float a = (uPass == 1 ? c.a : 1.0) * gFogKeep;
  oColor = vec4(col * a, a);
#else
  float a = c.a * cov * gFogKeep;
  oColor = vec4(col * a, a);
#endif
#endif
}
`;

export const POINTS_VS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
uniform int uPass;
uniform float uMaxPoint;
flat out vec4 vColor;
flat out float vZ;
flat out int vSel;
void main() {
  int i = gl_VertexID;
  uint f = atomFlags(i);
  bool transp = (f & 4u) != 0u;
  if ((f & 1u) != 0u || (uPass == 0 && transp) || (uPass == 1 && !transp)) { gl_Position = OFFSCREEN; gl_PointSize = 0.0; return; }
  vec4 pr = atomData(i);
  vec3 C = (uView * vec4(pr.xyz, 1.0)).xyz;
  gl_Position = uProj * vec4(C, 1.0);
  float rpx = pr.w / pixelWorld(C.z) * uPxRatio;
  gl_PointSize = clamp(2.0 * rpx, 1.0, uMaxPoint);
  vColor = atomColor(i);
  vZ = C.z;
  vSel = (f & 2u) != 0u ? 1 : 0;
}
`;

export const POINTS_FS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
uniform int uPass;
flat in vec4 vColor;
flat in float vZ;
flat in int vSel;
out vec4 oColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  vec3 N = vec3(q.x, -q.y, sqrt(1.0 - r2));
  vec3 col = shadeLit(vColor.rgb, N, vec3(0.0, 0.0, 1.0));
  if (vSel == 1) col = mix(col, uSelColor, max(uSelTint, 0.5));
  col = fogCue(col, vZ);
  float a = (uPass == 1 ? vColor.a : 1.0) * gFogKeep;
  oColor = vec4(col * a, a);
}
`;
