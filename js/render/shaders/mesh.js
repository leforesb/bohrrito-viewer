import { PRELUDE, FRAG_CAMERA, SHADING, PICK_OUT } from "./common.js";

export const RAMP_GLSL = /* glsl */ `
uniform vec2 uScalarRange;     // SCALAR / VOLUME: value range mapped onto the ramp
uniform vec3 uRamp[5];         // SCALAR / VOLUME: colour ramp stops
uniform float uRampT[5];       // their positions (0 … 1, increasing; equally spaced by default; an ESP map with white
vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  for (int k = 0; k < 4; k++) {
    if (t <= uRampT[k + 1] || k == 3) {
      float d = uRampT[k + 1] - uRampT[k];
      return mix(uRamp[k], uRamp[k + 1], d > 1e-6 ? clamp((t - uRampT[k]) / d, 0.0, 1.0) : 1.0);
    }
  }
  return uRamp[4];
}
`;

export const VOLUME_GLSL = /* glsl */ `
uniform highp sampler3D uVol;  // R16F / R32F volume data
uniform int uVolClip;
uniform int uVolCubic;         // 1: cubic B-spline sampling (smooth), 0: trilinear
uniform float uContourStep;    // > 0: dark lines every uContourStep (data units)
uniform vec4 uContourColor;
float volCubic(vec3 p) {
  vec3 n = vec3(textureSize(uVol, 0));
  vec3 c = p * n - 0.5;
  vec3 i = floor(c);
  vec3 f = c - i;
  vec3 f2 = f * f, f3 = f2 * f;
  vec3 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec3 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec3 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec3 w3 = f3 / 6.0;
  vec3 g0 = w0 + w1, g1 = w2 + w3;
  vec3 t0 = (i - 0.5 + w1 / max(g0, 1e-6)) / n;   // between texels i−1 and i
  vec3 t1 = (i + 1.5 + w3 / max(g1, 1e-6)) / n;   // between texels i+1 and i+2
  float v000 = texture(uVol, vec3(t0.x, t0.y, t0.z)).r, v100 = texture(uVol, vec3(t1.x, t0.y, t0.z)).r;
  float v010 = texture(uVol, vec3(t0.x, t1.y, t0.z)).r, v110 = texture(uVol, vec3(t1.x, t1.y, t0.z)).r;
  float v001 = texture(uVol, vec3(t0.x, t0.y, t1.z)).r, v101 = texture(uVol, vec3(t1.x, t0.y, t1.z)).r;
  float v011 = texture(uVol, vec3(t0.x, t1.y, t1.z)).r, v111 = texture(uVol, vec3(t1.x, t1.y, t1.z)).r;
  float a = mix(mix(v111, v011, g0.x), mix(v101, v001, g0.x), g0.y);
  float b = mix(mix(v110, v010, g0.x), mix(v100, v000, g0.x), g0.y);
  return mix(a, b, g0.z);
}
vec3 volColor(float val) {
  float vspan = max(uScalarRange.y - uScalarRange.x, 1e-30);
  vec3 c = ramp((val - uScalarRange.x) / vspan);
  if (uContourStep > 0.0) {
    float q = val / uContourStep;
    float w = fwidth(q);
    float line = w < 1e-5 ? 0.0 : 1.0 - smoothstep(0.0, 1.5 * w, abs(fract(q + 0.5) - 0.5));
    c = mix(c, uContourColor.rgb, line * uContourColor.a);
  }
  return c;
}
`;

export const MAX_CLIP = 6;
export const CLIP_GLSL = /* glsl */ `
uniform vec4 uClip[${MAX_CLIP}];       // view-space planes of this draw: kept where dot(vec4(p, 1), plane) >= 0
uniform int uClipN;            // number of planes in use (0: no clipping)
bool clipOut(vec3 p) {
  for (int k = 0; k < ${MAX_CLIP}; k++) {
    if (k >= uClipN) break;
    if (dot(vec4(p, 1.0), uClip[k]) < 0.0) return true;
  }
  return false;
}
`;

export const MESH_VS = /* glsl */ `#version 300 es
${PRELUDE}
#ifdef SPHERES
layout(location = 0) in vec2 aCorner;
layout(location = 4) in vec3 aCenter;
uniform float uSphereRadius;
flat out vec4 vSph;           // view-space centre, radius
#else
layout(location = 0) in vec3 aPos;
#endif
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in float aScalar;
uniform int uHasNormals;
uniform int uVertexColor;
uniform vec4 uMeshColor;
uniform float uFlip;          // −1 flips the normals (negative lobes drawn with the same winding)
#ifdef VOLUME
uniform mat4 uWorldToTex;     // world (Å) → 3-D texture coordinates of the volume
out vec3 vTex;
#endif
out vec3 vPosV;
out vec3 vNormalV;
out vec4 vColor;
out float vScalar;
void main() {
#ifdef SPHERES
  vec3 aPos = aCenter;
  vec3 C = (uView * vec4(aCenter, 1.0)).xyz;
  float r = uSphereRadius;
  vSph = vec4(C, r);
  vec3 ax = vec3(1.0, 0.0, 0.0), ay = vec3(0.0, 1.0, 0.0);
  float h = r;
  if (uOrtho != 1) {
    float d = length(C);
    if (d <= r * 1.0001) { gl_Position = OFFSCREEN; return; }   // the eye inside the dot
    vec3 w = C / d;
    ax = normalize(cross(abs(w.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), w));
    ay = cross(w, ax);
    h = r * d / sqrt(d * d - r * r);
  }
  h *= 1.02;                   // a hair larger: the outline's anti-aliased edge stays inside the quad
  vec4 pv = vec4(C + (aCorner.x * ax + aCorner.y * ay) * h, 1.0);
#else
  vec4 pv = uView * vec4(aPos, 1.0);
#endif
  vPosV = pv.xyz;
  vNormalV = uHasNormals == 1 ? mat3(uView) * (aNormal * uFlip) : vec3(0.0);
  vColor = uVertexColor == 1 ? aColor : uMeshColor;
  vScalar = aScalar;
#ifdef VOLUME
  vTex = (uWorldToTex * vec4(aPos, 1.0)).xyz;
#endif
  gl_Position = uProj * pv;
}
`;

export const MESH_FS = /* glsl */ `#version 300 es
${PRELUDE}
${FRAG_CAMERA}
${SHADING}
${PICK_OUT}
uniform int uHasNormals;
uniform float uOpacity;
uniform float uMeshSpecular;
uniform float uMeshShininess;
uniform int uLit;
uniform int uMeshId;
uniform int uMat;              // 1: the material below (render/materials.js) replaces the plain lit surface
uniform vec4 uMatA;            // alphaFace, alphaRim, rimPow, outline
uniform vec4 uMatB;            // bands, specTint, wrap, glow
uniform vec4 uMatC;            // spec, shine, spec2, specAdd
uniform vec2 uMatD;            // diffuse, ambient multipliers
${RAMP_GLSL}
${CLIP_GLSL}
#ifdef VOLUME
${VOLUME_GLSL}
in vec3 vTex;
#endif
#ifdef PEEL
uniform sampler2D uOpaqueDepth;
uniform sampler2D uPrevDepth;
uniform int uPeelIndex;
#endif
#ifdef LAYER_HL
uniform sampler2D uSurfFront;
#endif
#ifdef HOLDOUT_APPEAR
uniform sampler2D uAppear;
uniform vec4 uApXf;
#endif
#ifdef SPHERES
flat in vec4 vSph;
#endif
in vec3 vPosV;
in vec3 vNormalV;
in vec4 vColor;
in float vScalar;
#ifdef OIT
layout(location = 0) out vec4 oAccum;
layout(location = 1) out vec4 oWeight;
#else
out vec4 oColor;
#endif

void main() {
  vec3 posV = vPosV;
  float fragZ = gl_FragCoord.z;
#ifdef SPHERES
  if (clipOut(vSph.xyz)) discard;      // clip planes: a dot goes whole, by its centre
#else
  if (clipOut(vPosV)) discard;         // clip planes: the cut side of the surface
#endif
#ifdef SPHERES
  vec3 ro, rd;
  viewRay(vPosV, ro, rd);
  if (uOrtho == 1) ro.z = vSph.z + 2.0 * vSph.w;
  rd = normalize(rd);
  vec3 oc = ro - vSph.xyz;
  float b = dot(oc, rd);
  vec3 q = oc - b * rd;
  float hh = vSph.w * vSph.w - dot(q, q);
  if (hh < 0.0) discard;
  posV = ro + (-b - sqrt(hh)) * rd;
  fragZ = windowDepth(posV);
  gl_FragDepth = fragZ;
#endif
#ifdef PICK
  oColor = packPick(3, uMeshId);
  return;
#else
#ifdef PEEL
  ivec2 fc = ivec2(gl_FragCoord.xy);
  if (fragZ >= texelFetch(uOpaqueDepth, fc, 0).r) discard;
  if (uPeelIndex > 0 && fragZ <= texelFetch(uPrevDepth, fc, 0).r + 3e-7) discard;
#endif
#ifdef SPHERES
  vec3 N = (posV - vSph.xyz) / vSph.w;
#else
  vec3 N = uHasNormals == 1 ? normalize(vNormalV) : normalize(cross(dFdx(vPosV), dFdy(vPosV)));
#endif
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-posV);
  if (dot(N, V) < 0.0) N = -N;         // two-sided lighting
  vec4 base = vColor;
#ifdef SCALAR
  float span = max(uScalarRange.y - uScalarRange.x, 1e-30);
  base.rgb = ramp((vScalar - uScalarRange.x) / span);
#endif
#ifdef VOLUME
  if (uVolClip == 1 && (any(lessThan(vTex, vec3(0.0))) || any(greaterThan(vTex, vec3(1.0))))) discard;
  float val = uVolCubic == 1 ? volCubic(vTex) : texture(uVol, vTex).r;
  base.rgb = volColor(val);
#endif
  vec3 col = base.rgb;
  vec3 hl = vec3(0.0);           // highlights added over the transparency (materials with specAdd)
  float matA = 1.0;
#ifdef HOLDOUT_COLOR
  if (false) {                   // a holdout mesh: no material, the plain branch below without its highlight
#else
  if (uMat == 1) {
#endif
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float rim = pow(1.0 - ndv, uMatA.z);
    float nd = dot(N, uLightDir);
    float d = max((nd + uMatB.z) / (1.0 + uMatB.z), 0.0);
    if (uMatB.x > 0.5) d = min(1.0, floor(d * uMatB.x) / max(uMatB.x - 1.0, 1.0));   // cel bands
    vec3 H = normalize(uLightDir + V);
    vec3 sc = mix(vec3(1.0), base.rgb, uMatB.y);
    float sp = uMatC.x * pow(max(dot(N, H), 0.0), uMatC.y);
    vec3 L2 = normalize(vec3(-0.55, -0.45, 0.70));
    sp += uMatC.z * uMatC.x * pow(max(dot(N, normalize(L2 + V)), 0.0), uMatC.y * 0.6);
    col = uLit == 1 ? base.rgb * (uAmbient * uMatD.y + uDiffuse * uMatD.x * d) : base.rgb;
    col += uMatB.w * rim * base.rgb;
    if (uMatA.w > 0.0) col *= mix(0.12, 1.0, smoothstep(uMatA.w * 0.7, uMatA.w, ndv));
    matA = mix(uMatA.x, uMatA.y, rim);
    if (uLit == 1) { if (uMatC.w > 0.5) hl = sc * sp; else col += sc * sp; }
#ifdef PEEL
#ifdef LAYER_HL
    if (fragZ > texelFetch(uSurfFront, fc, 0).r + 3e-7) hl *= 0.3;   // behind the surfaces' own front (image layer)
#else
    if (uPeelIndex > 0) hl *= 0.3;   // surfaces seen through the glass: weaker reflections (no speckle of inner layers)
#endif
#endif
  } else if (uLit == 1) {
    float nd = max(dot(N, uLightDir), 0.0);
    vec3 H = normalize(uLightDir + V);
    float sp = pow(max(dot(N, H), 0.0), uMeshShininess);
#ifdef HOLDOUT_COLOR
    sp = 0.0;
#endif
    col = base.rgb * (uAmbient + uDiffuse * nd) + uMeshSpecular * sp;
  }
  if (uMat == 1 && uFogToAlpha != 1) hl *= 1.0 - fogAmount(posV.z);
  col = fogCue(col, posV.z);
#ifdef HOLDOUT_APPEAR
  { vec4 ap = texture(uAppear, gl_FragCoord.xy * uApXf.xy + uApXf.zw); if (ap.a > 0.02) col = ap.rgb; }
#endif
  float a = clamp(base.a * uOpacity * matA, 0.0, 1.0) * gFogKeep;
  hl *= gFogKeep * clamp(base.a * uOpacity, 0.0, 1.0);
  float aHl = clamp(a + max(hl.r, max(hl.g, hl.b)) * (1.0 - a), 0.0, 1.0);
  vec3 pc = min(col * a + hl, vec3(1.0));
  aHl = max(aHl, max(pc.r, max(pc.g, pc.b)));
#ifdef OIT
  float zw = fragZ;
  float w = clamp(aHl * max(1e-2, 3e3 * pow(1.0 - zw, 3.0)), 1e-2, 3e3);
  oAccum = vec4(pc * w, aHl);
  oWeight = vec4(aHl * w, 0.0, 0.0, aHl);
#else
  oColor = vec4(pc, aHl);
#endif
#endif
}
`;

export function arrowTemplate(segments = 16) {
  const v = [];
  const ring = (k) => [Math.cos((2 * Math.PI * k) / segments), Math.sin((2 * Math.PI * k) / segments)];
  for (let k = 0; k < segments; k++) {
    const [c0, s0] = ring(k), [c1, s1] = ring(k + 1);
    v.push(c0, s0, 0, 0, c1, s1, 0, 0, c1, s1, 0, 1);
    v.push(c0, s0, 0, 0, c1, s1, 0, 1, c0, s0, 0, 1);
    v.push(c0, s0, 1, 0, c1, s1, 1, 0, c0, s0, 1, 1);
    v.push(0, 0, 2, 0, c1, s1, 2, 1, c0, s0, 2, 1);
    v.push(0, 0, 3, 0, c1, s1, 3, 1, c0, s0, 3, 1);
  }
  return new Float32Array(v);
}

export const ARROW_VS = /* glsl */ `#version 300 es
${PRELUDE}
layout(location = 0) in vec4 aGeom;
layout(location = 1) in vec3 aOrigin;
layout(location = 2) in vec3 aVec;
layout(location = 3) in vec4 aColor;
layout(location = 4) in float aAtom;     // >= 0: origin follows this atom
uniform float uRadius;                   // shaft radius (Å)
uniform float uHeadRadius;
uniform float uHeadLength;
uniform float uScale;                    // vector length multiplier
uniform float uMinLength;                // shorter vectors are hidden (VIB-002 threshold)
uniform int uInstanceColor;
uniform vec4 uArrowColor;
uniform int uAnchor;                     // 0 tail at origin, 1 centred on origin
uniform int uVibrate;                    // 1: the vector scales with the vibration phase
out vec3 vPosV;
out vec3 vNormalV;
flat out vec4 vColor;
flat out int vId;
void main() {
  vId = gl_InstanceID;
  vec3 o = aAtom >= 0.0 ? atomData(int(aAtom)).xyz : aOrigin;
  if (aAtom >= 0.0 && (atomFlags(int(aAtom)) & 1u) != 0u) { gl_Position = OFFSCREEN; return; }
  vec3 vec = aVec * uScale;
  float L = length(vec);
  if (L < max(uMinLength, 1e-6)) { gl_Position = OFFSCREEN; return; }
  vec3 u = vec / L;
  if (uAnchor == 1) o -= 0.5 * vec;
  vec3 e1 = normalize(cross(u, abs(u.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
  vec3 e2 = cross(u, e1);
  float hl = min(uHeadLength, 0.5 * L);
  float hr = uHeadRadius * (hl / max(uHeadLength, 1e-6));
  float shaft = L - hl;
  vec3 radial = e1 * aGeom.x + e2 * aGeom.y;
  int part = int(aGeom.z + 0.5);
  float t = aGeom.w;
  vec3 p, n;
  if (part == 0) { p = o + u * (t * shaft) + radial * uRadius; n = radial; }
  else if (part == 1) { p = o + u * (shaft + t * hl) + radial * (hr * (1.0 - t)); n = normalize(radial * hl + u * hr); }
  else if (part == 2) { p = o + u * shaft + radial * (hr * t); n = -u; }
  else { p = o + radial * (uRadius * t); n = -u; }
  vec4 pv = uView * vec4(p, 1.0);
  vPosV = pv.xyz;
  vNormalV = mat3(uView) * n;
  vColor = uInstanceColor == 1 ? aColor : uArrowColor;
  gl_Position = uProj * pv;
}
`;

export const ARROW_FS = /* glsl */ `#version 300 es
${PRELUDE}
${FRAG_CAMERA}
${SHADING}
${PICK_OUT}
uniform int uObjectId;
in vec3 vPosV;
in vec3 vNormalV;
flat in vec4 vColor;
flat in int vId;
out vec4 oColor;
void main() {
#ifdef PICK
  oColor = packPick(4, (uObjectId << 21) | (vId & 2097151));   // picking.js VECTOR_SHIFT / VECTOR_SLOTS
#else
  vec3 N = normalize(vNormalV);
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-vPosV);
  if (dot(N, V) < 0.0) N = -N;
  vec3 col = uShading == 1 ? vColor.rgb * (0.55 + 0.45 * max(dot(N, uLightDir), 0.0)) : shadeLit(vColor.rgb, N, V);
  col = fogCue(col, vPosV.z);
  oColor = vec4(col * gFogKeep, gFogKeep);
#endif
}
`;
