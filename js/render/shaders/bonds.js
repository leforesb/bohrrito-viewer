import { PRELUDE, FRAG_CAMERA, SHADING, PICK_OUT, LOOKS, MATERIALS, GLASS_GLSL } from "./common.js";
import { DASH_GLSL } from "./dash.js";

const BOND_UNIFORMS = /* glsl */ `
uniform int uPass;
uniform int uFlat;
uniform int uTrueDepth;        // flat mode: 1 = depth of the real cylinder (ball-and-stick junctions), 0 = painter order
uniform float uBondRadius;
uniform float uRadiusSel[6];    // radius factors per selector (geometry.js RADIUS_SEL): full, multiple, hbond, partial,
uniform float uGap;
uniform vec4 uDash[4];          // per kind (solid, aromatic, H-bond, partial): on, off (bond widths), mode (0 spacing,
uniform float uTrim;
uniform int uColorMode;         // 0 split, 1 uniform, 2 by order
uniform vec3 uUniformColor;
uniform vec3 uOrderColors[7];
uniform int uSplitRadius;       // 1: split at r_i / (r_i + r_j)
uniform float uBondOutline;     // flat mode outline (Å)
uniform vec4 uBondGrad;         // flat mode cylinder gradient: strength (0 = off), hue/light/sat shift factors
uniform float uOutlinePx;
uniform float uOutlineWorld;
uniform vec3 uOutlineColor;
uniform int uGlobalWire;        // 1: the scheme is wireframe (radius code 0 → line, drawn by the line program)
uniform int uPeriodic;          // bonds that are not the minimum image of the periodic cell (CRYST-004): 0 drawn as
uniform int uPeriodicSide;      // uPeriodic 2: 0 = stub from atom i (and every ordinary bond), 1 = stub from atom j only
uniform mat3 uCellInv;          // inverse lattice: fractional difference = d * uCellInv (d as a row vector)
uniform mat3 uCell;             // lattice: Cartesian = f * uCell (f fractional, row vector)
uniform int uEllip;             // 1: per-atom ellipsoids in uEll (atoms.js)
uniform sampler2D uEll;
uniform float uBondShade;       // style bond.shade (R37): 1 = the atoms' material; lit → factor on the diffuse light of
uniform float uBondGloss;       // style bond.gloss (R42): lit shading, factor on the bonds' specular highlight (1 = the
uniform vec4 uLookBond[8];      // look slot k (mixed schemes, LOOKS): [2k] radius factors full, multiple, hbond, partial;
uniform vec4 uLookDash[16];     // look slot k: [4k + kind] as uDash
uniform int uGlass;             // see-through glass (viewer _drawGlass), bits: 1 = glass balls, 4 = glass tube joints:
uniform int uBondMat;           // material of the lit cylinders (style bond.material, shaders/common.js MATERIALS;
`;

export const BOND_VS = /* glsl */ `#version 300 es
${PRELUDE}
${SHADING}
${LOOKS}
${BOND_UNIFORMS}
${DASH_GLSL}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in uvec4 aEnds;
layout(location = 2) in vec4 aParams;
layout(location = 3) in vec4 aStyle;
layout(location = 4) in vec4 aColor;
layout(location = 5) in float aGlass;   // 1 = a glass stick (viewer _glassItems, the one list of them; read with uGlass bit 2)
#ifdef GLASS
uniform sampler2D uFusedNb;
uniform float uFusedTrim;
float fusedReach(int i, float R) {
  int k = 8 * i;
  if (texelFetch(uFusedNb, ivec2(k & 2047, k >> 11), 0).x < 0.0) return R;
  return R + 1.25 * max(min(uFusedTrim, min(0.5 * R, 0.8 * (R - uBondRadius))), 0.01);
}
#endif
out vec3 vRay;
flat out vec4 vAR;     // cylinder: A (view), radius
flat out vec4 vBS;     // cylinder: B (view), split fraction
flat out vec4 vCI;     // flat, true depth: centre (view) and radius of atom i; lit: the glass ball at end i (w = 0 none)
flat out vec4 vCJ;     // flat, true depth: centre (view) and radius of atom j; lit: the glass ball at end j (w = 0 none)
flat out vec4 vColI;
flat out vec4 vColJ;
flat out vec4 vSeg;    // flat: 2-D segment a, b (tangent units)
flat out vec4 vMisc;   // flat: half width, outline width, fill depth, outline depth
flat out vec4 vDK;     // -, -, kind, bond index
flat out vec4 vDP;     // dash pattern along the drawn 3-D segment (dashPattern: first centre, period, length, count)
flat out vec4 vExtra;  // flat: mean fog alpha

void collapse() { gl_Position = OFFSCREEN; }

vec2 tangent(vec3 p) { return uOrtho == 1 ? p.xy : p.xy / -p.z; }

float atomExtent(int i, float rSphere, vec3 d) {
  if (uEllip == 0) return rSphere;
  ivec2 tc = atomTc(i);
  ivec2 t0 = ivec2(tc.x, 3 * tc.y);
  vec4 e0 = texelFetch(uEll, t0, 0);
  if (e0.w <= 0.0) return rSphere;
  vec4 e1 = texelFetch(uEll, t0 + ivec2(0, 1), 0), e2 = texelFetch(uEll, t0 + ivec2(0, 2), 0);
  vec3 q = vec3(dot(e0.xyz, d) / e0.w, dot(e1.xyz, d) / e1.w, dot(e2.xyz, d) / e2.w);
  return 1.0 / max(length(q), 1e-6);
}

bool ballEnd(int i, uint f, float R, uint mask) {
  if ((f & mask) != 0u || R <= 0.0) return false;
  if (uEllip == 1) {
    ivec2 tc = atomTc(i);
    if (texelFetch(uEll, ivec2(tc.x, 3 * tc.y), 0).w > 0.0) return false;
  }
  return true;
}
bool glassBall(int i, uint f, float R) {
  if ((f & 8u) != 0u) return (uGlass & 4) != 0 && ballEnd(i, f, R, 101u);
  return (uGlass & 1) != 0 && ballEnd(i, f, R, 109u);
}

void main() {
  int i = int(aEnds.x), j = int(aEnds.y);
  if (uPeriodic != 2 && uPeriodicSide == 1) { collapse(); return; }
  uint fi = atomFlags(i), fj = atomFlags(j);
  bool transp = ((fi | fj) & 4u) != 0u;
  if (((fi | fj) & 1u) != 0u || (uPass == 0 && transp) || (uPass == 1 && !transp)) { collapse(); return; }
#ifdef PICK
  if (((fi | fj) & 16u) != 0u) { collapse(); return; }   // bond of an unpickable atom
#endif
  float rov = aStyle.x;
  if (rov < -0.5 || (rov == 0.0 && uGlobalWire == 1)) { collapse(); return; }   // line or hidden
  vec4 Pi = atomData(i), Pj = atomData(j);
  bool stub = false;
  float stubR = 0.0;   // a stub: radius of the other atom (its dashes are laid out on the whole bond, R40)
  if (uPeriodic != 0) {
    vec3 fd = (Pj.xyz - Pi.xyz) * uCellInv;
    bool across = any(greaterThan(abs(fd), vec3(0.501)));
    if (across && uPeriodic == 1) { collapse(); return; }
    if (uPeriodic == 2) {
      if (uPeriodicSide == 1 && !across) { collapse(); return; }
      if (across) {
        stub = true;
        vec3 dmin = Pj.xyz - Pi.xyz - round(fd) * uCell;
        if (uPeriodicSide == 1) { int t = i; i = j; j = t; Pi = Pj; dmin = -dmin; }
        stubR = atomData(j).w;
        Pj = vec4(Pi.xyz + 0.5 * dmin, 0.0);
      }
    }
  }
  {
    vec3 dw = Pj.xyz - Pi.xyz;
    float lw = length(dw);
    if (lw > 1e-6 && uEllip == 1) {
      dw /= lw;
      Pi.w = atomExtent(i, Pi.w, dw);
      if (!stub) Pj.w = atomExtent(j, Pj.w, dw);
      else stubR = atomExtent(j, stubR, dw);
    }
  }
  vec3 Av = (uView * vec4(Pi.xyz, 1.0)).xyz;
  vec3 Bv = (uView * vec4(Pj.xyz, 1.0)).xyz;
  vec3 d3 = Bv - Av;
  float L3 = length(d3);
  if (L3 < 1e-6) { collapse(); return; }
  vec3 u = d3 / L3;
  int rsel = int(aParams.y);
  int kind = int(aParams.z);
  int order = int(aParams.w);
  float r0 = rov > 0.0 ? rov : uBondRadius;
  gLook = int(aStyle.z + 0.5);   // the look slot of the bond's scheme (mixed schemes; 0 = the main one)
  float r = r0 * (lookOwn() ? uLookBond[2 * gLook + rsel / 4][rsel % 4] : uRadiusSel[rsel]);
  float baseW = 2.0 * r0;

  vec3 A = Av, B = Bv;
  float trimI = uTrim * Pi.w, trimJ = uTrim * Pj.w;
  bool gI = false, gJ = false;
#ifndef PICK
  if (uGlass != 0) {
    float dOff = abs(aParams.x) * (lookOwn() ? uLookBond[2 * gLook + 1].z : uGap) + r;
#ifdef GLASS
    gI = ballEnd(i, fi, Pi.w, 5u);
    gJ = !stub && ballEnd(j, fj, Pj.w, 5u);
#else
    if ((uGlass & 2) != 0 && aGlass > 0.5) { collapse(); return; }   // a glass stick: drawn by the glass pass
    gI = glassBall(i, fi, Pi.w);
    gJ = !stub && glassBall(j, fj, Pj.w);
#endif
    if (gI) trimI = max(trimI, sqrt(max(Pi.w * Pi.w - dOff * dOff, 0.0)));
    if (gJ) trimJ = max(trimJ, sqrt(max(Pj.w * Pj.w - dOff * dOff, 0.0)));
#ifdef GLASS
    if (uFusedTrim > 0.0 && kind != 0) {
      float Ri = fusedReach(i, Pi.w), Rj = fusedReach(j, Pj.w);
      if (gI) trimI = max(trimI, sqrt(max(Ri * Ri - dOff * dOff, 0.0)));
      if (gJ) trimJ = max(trimJ, sqrt(max(Rj * Rj - dOff * dOff, 0.0)));
    }
#endif
  }
#endif
  if (uTrim > 0.0 || gI || gJ) {
    A += u * trimI;
    B -= u * trimJ;
    if (dot(B - A, u) <= 0.0) { collapse(); return; }
  }

  float offs = aParams.x;
  if (offs != 0.0) {
    vec3 dir = vec3(0.0);
    bool hasK = aEnds.z != 0xffffffffu;
    if (uFlat == 1) {
      vec2 t2 = tangent(B) - tangent(A);
      vec2 n2 = length(t2) > 1e-9 ? normalize(vec2(-t2.y, t2.x)) : vec2(0.0, 1.0);
      if (hasK) {
        vec3 Kv = (uView * vec4(atomData(int(aEnds.z)).xyz, 1.0)).xyz;
        if (dot(tangent(Kv) - tangent(Av), n2) < 0.0) n2 = -n2;
      }
      dir = vec3(n2, 0.0);
    } else {
      if (hasK) {
        vec3 Kv = (uView * vec4(atomData(int(aEnds.z)).xyz, 1.0)).xyz;
        vec3 w = Kv - Av;
        dir = w - dot(w, u) * u;
      }
      if (length(dir) < 1e-5) {
        dir = cross(u, vec3(0.0, 0.0, 1.0));
        if (length(dir) < 1e-5) dir = vec3(1.0, 0.0, 0.0);
      }
      dir = normalize(dir);
    }
    float gap = lookOwn() ? uLookBond[2 * gLook + 1].z : uGap;
    A += dir * offs * gap;
    B += dir * offs * gap;
  }

  vec4 ci = atomColor(i), cj = stub ? atomColor(i) : atomColor(j);
  float alpha = min(ci.a, cj.a);
  int cmode = aStyle.y > 0.5 ? 0 : uColorMode;   // forced half-bond colours (mixed schemes)
  if (cmode == 1) { ci.rgb = uUniformColor; cj.rgb = uUniformColor; }
  else if (cmode == 2) { vec3 oc = uOrderColors[clamp(order, 0, 6)]; ci.rgb = oc; cj.rgb = oc; }
  if (aColor.a > 0.0) { ci.rgb = aColor.rgb; cj.rgb = aColor.rgb; }
  ci.a = alpha; cj.a = alpha;
  if (uFlat == 1) { ci.rgb *= uBondShade; cj.rgb *= uBondShade; }
  float split =uSplitRadius == 1 ? Pi.w / max(Pi.w + Pj.w, 1e-6) : 0.5;
  vDK = vec4(float(gLook), 0.0, float(kind), float(aEnds.w));
  {
    float Lt = length(B - A), Rj = Pj.w;
    if (stub) { Lt = 2.0 * L3 - uTrim * (Pi.w + stubR); Rj = stubR; }
    vDP = dashPattern(lookOwn() ? uLookDash[4 * gLook + clamp(kind, 0, 3)] : uDash[clamp(kind, 0, 3)], baseW, Lt, (1.0 - uTrim) * Pi.w, Lt - (1.0 - uTrim) * Rj,
                      uFlat == 1 ? 2.0 * r : 0.0);   // flat: round caps of the line's half width r
    if (gI || gJ) vDP = dashPattern(lookOwn() ? uLookDash[4 * gLook + clamp(kind, 0, 3)] : uDash[clamp(kind, 0, 3)], baseW, Lt,
                                    max(Pi.w - trimI, 0.0), Lt - max(Rj - trimJ, 0.0), uFlat == 1 ? 2.0 * r : 0.0);
  }
  vExtra = vec4(0.0);

  if (uFlat == 1) {
    float fa = 0.5 * (fogXyzrAlpha(Av.z) + fogXyzrAlpha(Bv.z));
    if (fa > 0.0) { ci.rgb = fogXyzr(ci.rgb, fa); cj.rgb = fogXyzr(cj.rgb, fa); }
    vExtra.x = fa;
    float D = uOrtho == 1 ? 1.0 : max(-0.5 * (A.z + B.z), 1e-4);
    vec2 a2 = tangent(A), b2 = tangent(B);
    float hw = r / D, ow = uBondOutline / D;
    float zb = min(Av.z, Bv.z), zf = max(Av.z, Bv.z);
    float eps = min(0.003, 0.5 * (zf - zb));
    float tie = 1e-4 * (zf - zb);
    vMisc = vec4(hw, ow, 0.0, 0.0);
    vAR = vec4(A, r);
    vBS.xyz = B;
    vCI = vec4(Av, Pi.w);
    vCJ = vec4(Bv, Pj.w);
    {
      vec4 c1 = uProj * vec4(0.0, 0.0, zb + eps + tie, 1.0);
      vec4 c2 = uProj * vec4(0.0, 0.0, zb - eps, 1.0);
      vMisc.z = clamp(0.5 * c1.z / c1.w + 0.5, 0.0, 1.0);
      vMisc.w = clamp(0.5 * c2.z / c2.w + 0.5, 0.0, 1.0);
      if (((fi | fj) & 8u) != 0u) vMisc.w = 0.99999;
    }
    vSeg = vec4(a2, b2);
    vec2 ab = b2 - a2;
    float l2 = length(ab);
    vec2 dir = l2 > 1e-9 ? ab / l2 : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float R = hw + ow + 1.5 * uPixelScale;
    vec2 p = (aCorner.x < 0.5 ? a2 - dir * R : b2 + dir * R) + nrm * (aCorner.y * R);
    vRay = uOrtho == 1 ? vec3(p, 0.0) : vec3(p, -1.0);
    gl_Position = uOrtho == 1 ? uProj * vec4(p, 0.5 * (A.z + B.z), 1.0) : uProj * vec4(p, -1.0, 1.0);
    gl_Position /= gl_Position.w;
    gl_Position.z = 0.0;
  } else {
    vAR = vec4(A, r);
    vBS = vec4(B, split);
    vCI = vec4(Av, gI ? Pi.w : 0.0);   // glass: the balls that cut the stick's ends
    vCJ = vec4(Bv, gJ ? Pj.w : 0.0);
    float m = 0.75 * pixelWorld(max(A.z, B.z));
    float rr = r + m;
    vec2 a2, b2;
    float ra, rb;
    if (uOrtho == 1) {
      a2 = A.xy; b2 = B.xy; ra = rr; rb = rr;
    } else {
      if (-A.z - rr < uNear || -B.z - rr < uNear) { collapse(); return; }
      vec2 ax = sphereBounds(A.x, -A.z, rr), ay = sphereBounds(A.y, -A.z, rr);
      vec2 bx = sphereBounds(B.x, -B.z, rr), by = sphereBounds(B.y, -B.z, rr);
      a2 = 0.5 * vec2(ax.x + ax.y, ay.x + ay.y);
      b2 = 0.5 * vec2(bx.x + bx.y, by.x + by.y);
      ra = 0.5 * length(vec2(ax.y - ax.x, ay.y - ay.x));
      rb = 0.5 * length(vec2(bx.y - bx.x, by.y - by.x));
    }
    float R = max(ra, rb);
    vec2 ab = b2 - a2;
    float l2 = length(ab);
    vec2 dir = l2 > 1e-9 ? ab / l2 : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    vec2 p = (aCorner.x < 0.5 ? a2 - dir * R : b2 + dir * R) + nrm * (aCorner.y * R);
    vRay = uOrtho == 1 ? vec3(p, 0.0) : vec3(p, -1.0);
    gl_Position = uOrtho == 1 ? uProj * vec4(p, 0.5 * (A.z + B.z), 1.0) : uProj * vec4(p, -1.0, 1.0);
    gl_Position /= gl_Position.w;
    gl_Position.z = 0.0;
  }
  vColI = ci;
  vColJ = cj;
  vBS.w = split;
}
`;

export const BOND_FS = /* glsl */ `#version 300 es
${PRELUDE}
${FRAG_CAMERA}
${SHADING}
${LOOKS}
${PICK_OUT}
${BOND_UNIFORMS}
in vec3 vRay;
flat in vec4 vAR;
flat in vec4 vBS;
flat in vec4 vCI;
flat in vec4 vCJ;
flat in vec4 vColI;
flat in vec4 vColJ;
flat in vec4 vSeg;
flat in vec4 vMisc;
flat in vec4 vDK;
flat in vec4 vDP;
flat in vec4 vExtra;
${DASH_GLSL}
${MATERIALS}
#ifdef GLASS
${GLASS_GLSL}
#endif
out vec4 oColor;

void main() {
  int kind = int(vDK.z + 0.5);
  gLook = int(vDK.x + 0.5);
  float split = vBS.w;
  float alpha = uPass == 1 ? vColI.a : 1.0;
  if (uFlat == 1) {
    vec2 p = vRay.xy;
    vec2 a2 = vSeg.xy, b2 = vSeg.zw;
    vec2 ab = b2 - a2;
    float L = length(ab);
    vec2 dir = L > 1e-9 ? ab / L : vec2(1.0, 0.0);
    float along = dot(p - a2, dir);
    float across = dot(p - a2, vec2(-dir.y, dir.x));
    float hw = vMisc.x, ow = vMisc.y;
    float dist;
    if (kind == 0) {
      dist = length(vec2(along - clamp(along, 0.0, L), across));
    } else {
      float wA = uOrtho == 1 ? 1.0 : -vAR.z, wB = uOrtho == 1 ? 1.0 : -vBS.z;
      dist = dashDistance(along, across, L, length(vBS.xyz - vAR.xyz), wA, wB, vDP, hw + ow, 0.0);
    }
    if (dist > hw + ow) discard;
    bool outl = dist > hw;
    gl_FragDepth = outl ? vMisc.w : vMisc.z;
    if (uTrueDepth == 1) {
      vec3 ro, rd;
      viewRay(vRay, ro, rd);
      vec3 A = vAR.xyz, B = vBS.xyz;
      float r3 = vAR.w;
      vec3 ba = B - A;
      float L3 = max(length(ba), 1e-6);
      vec3 u = ba / L3;
      vec3 oa = ro - A;
      vec3 dp = rd - dot(rd, u) * u;
      vec3 op = oa - dot(oa, u) * u;
      float qa = max(dot(dp, dp), 1e-12), qb = dot(dp, op), qc = dot(op, op) - r3 * r3;
      float disc = qb * qb - qa * qc;
      float t0 = -qb / qa;
      vec3 Q = A + clamp(dot(ro + t0 * rd - A, u), 0.0, L3) * u;
      vec3 P = Q;
      bool surf = false;
      if (!outl && disc >= 0.0) {
        float t = (-qb - sqrt(disc)) / qa;
        vec3 Ps = ro + t * rd;
        float sp = dot(Ps - A, u);
        if (sp >= 0.0 && sp <= L3) { P = Ps; surf = true; }
      }
      if (!(outl && vMisc.w >= 0.99999)) gl_FragDepth = windowDepth(P);
      if (surf && ow > 0.0) {
        float wj = uOrtho == 1 ? ow : ow * max(-P.z, 1e-4);
        bool ballI = vCI.w > 1.05 * r3, ballJ = vCJ.w > 1.05 * r3;
        if ((ballI && length(P - vCI.xyz) - vCI.w < wj) || (ballJ && length(P - vCJ.xyz) - vCJ.w < wj)) outl = true;
      }
    }
#ifdef PICK
    oColor = packPick(2, int(vDK.w + 0.5));
#else
    vec3 col = along < split * L ? vColI.rgb : vColJ.rgb;
    if (outl) col = fogXyzr(uOutlineColor, vExtra.x);
    else if (uBondGrad.x > 0.0 && kind == 0) {
      vec3 hi = xyzrLighten(col, uBondGrad.x, uBondGrad.yzw);
      vec3 lo = xyzrDarken(col, uBondGrad.x, uBondGrad.yzw);
      col = mix(hi, lo, clamp(abs(across) / max(hw, 1e-9), 0.0, 1.0));
    }
    alpha *= fogXyzrKeep(vExtra.x);
    oColor = vec4(col * alpha, alpha);
#endif
    return;
  }

  vec3 ro, rd;
  viewRay(vRay, ro, rd);
  vec3 A = vAR.xyz, B = vBS.xyz;
  float r = vAR.w;
  vec3 ba = B - A;
  float L = length(ba);
  if (L < 1e-6) discard;
  vec3 u = ba / L;
  vec3 oa = ro - A;
  vec3 dp = rd - dot(rd, u) * u;
  vec3 op = oa - dot(oa, u) * u;
  float a = dot(dp, dp), b = dot(dp, op), c = dot(op, op) - r * r;
  if (a < 1e-12) discard;
  float disc = b * b - a * c;
  if (disc < 0.0) discard;
  float t = (-b - sqrt(disc)) / a;
  vec3 P = ro + t * rd;
  float s = dot(P - A, u);
  bool cap = false;   // the ray enters a dash through its end disc
  float cs0 = 0.0, cs1 = L;   // glass: the closed piece entered (the stick, or one dash)
  bool outS = false;  // glass: the side is met beyond the ends (inside a glass ball at that end, or a miss)
  if (kind == 0) {
#ifdef GLASS
    if (s < 0.0 || s > L) {
      vec3 nE = s < 0.0 ? -u : u;
      float dn = dot(rd, nE);
      if (dn >= 0.0) discard;
      float tE = dot((s < 0.0 ? A : B) - ro, nE) / dn;
      vec3 w = ro + tE * rd - A;
      float se = dot(w, u);
      if (dot(w, w) - se * se > r * r) discard;
      t = tE; P = ro + t * rd; s = se; cap = true;
    }
#else
    if (s < 0.0 || s > L) {
      if (!(s < 0.0 ? vCI.w > 0.0 : vCJ.w > 0.0)) discard;
      outS = true;   // maybe inside the glass ball at that end (below)
    }
#endif
  } else {
    float on = vDP.z > 1e-6 ? vDP.z : 2.0 * r;
    float k = floor((s - vDP.x) / vDP.y + 0.5);
    if (vDP.w > 0.5) k = clamp(k, 0.0, vDP.w - 1.0);
    float c0 = vDP.x + k * vDP.y;
    if (s < max(c0 - 0.5 * on, 0.0) || s > min(c0 + 0.5 * on, L)) {
      float sd = dot(rd, u);
      if (abs(sd) < 1e-9) discard;
      float dir = sd > 0.0 ? 1.0 : -1.0;
      if ((s - c0) * dir > 0.0) k += dir;   // moving away from the nearest dash: the next one along the ray
      if (vDP.w > 0.5 && (k < 0.0 || k > vDP.w - 1.0)) discard;
      c0 = vDP.x + k * vDP.y;
      float lo = max(c0 - 0.5 * on, 0.0), hi = min(c0 + 0.5 * on, L);
      if (hi < lo) discard;
      float sc = dir > 0.0 ? lo : hi;
      float tc = t + (sc - s) / sd;
      if (tc < t || tc > (-b + sqrt(disc)) / a) discard;
      t = tc; P = ro + t * rd; s = sc; cap = true;
    }
    cs0 = max(c0 - 0.5 * on, 0.0); cs1 = min(c0 + 0.5 * on, L);
  }
  bool sph = false;   // glass: the ray enters the stick through its concave end, from the ball that cuts it
  vec3 Nc = vec3(0.0);
#ifndef PICK
  if (kind == 0 && (vCI.w > 0.0 || vCJ.w > 0.0)) {
    for (int e = 0; e < 2; e++) {
      vec4 Bs = e == 0 ? vCI : vCJ;
      vec3 w = P - Bs.xyz;
      if (Bs.w <= 0.0 || dot(w, w) >= Bs.w * Bs.w) continue;
      vec3 oc = ro - Bs.xyz;
      float qa = dot(rd, rd), qb = dot(oc, rd), qc = dot(oc, oc) - Bs.w * Bs.w;
      t = (-qb + sqrt(max(qb * qb - qa * qc, 0.0))) / qa;
      P = ro + t * rd; s = dot(P - A, u);
      Nc = normalize(Bs.xyz - P); sph = true;
    }
    if (sph) {
      vec3 w = P - A - s * u, wi = P - vCI.xyz, wj = P - vCJ.xyz;
      if (s < -1e-4 || s > L + 1e-4 || dot(w, w) > 1.0002 * r * r
          || dot(wi, wi) < 0.9999 * vCI.w * vCI.w || dot(wj, wj) < 0.9999 * vCJ.w * vCJ.w) discard;
      cap = true;
    }
  }
  if (outS && !sph) discard;
#endif
  gl_FragDepth = windowDepth(P);
#ifdef PICK
  oColor = packPick(2, int(vDK.w + 0.5));
#else
  vec3 base = s < split * L ? vColI.rgb : vColJ.rgb;
  vec3 N = cap ? (dot(rd, u) > 0.0 ? -u : u) : normalize(P - A - s * u);   // an end disc faces back along the ray
  if (sph) N = Nc;   // glass: the concave end where a ball cuts the stick
#ifdef GLASS
  {
    float lum = dot(base, vec3(0.299, 0.587, 0.114)), dk = 1.0, xmax = 2.0;
    if (lum < 0.25) {
      base = mix(vec3(0.32), base, lum / 0.25); dk = mix(1.4, 1.0, lum / 0.25);   // dk: denser
      xmax = min(xmax, 1.1 / max(uGlassP.x, 0.05));
    }
    vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-P);
    vec2 fc = gl_FragCoord.xy;
    float lr = length(rd), jit = glassNoise(fc);
    vec3 v = rd / lr, Nb;
    bool intoBall;
    float tb = t + glassCylExit(P, v, A, u, cs0, cs1, r, vCI, vCJ, Nb, intoBall) / lr;   // where the straight path leaves
    vec4 S0 = texelFetch(uGlassBg, ivec2(fc), 0), S;
    float tO = -glassZ(texelFetch(uGlassDepth, ivec2(fc), 0).r);
    bool backWall = tb < tO + 0.03 / lr;   // a ball drawn earlier, its surface the stick's far end: still the far wall
    float x = clamp((min(tb, tO) - t) * lr / (2.0 * r), 0.0, 1.0);
    float rpx = r / pixelWorld(P.z) * uPxRatio;
    if (uGlassL.x > 0.5) {
      vec3 o, d, Nq;
      float path;
      glassCylExitRay(P, N, v, A, u, cs0, cs1, r, vCI, vCJ, o, d, path, Nq);
      vec4 Sx = glassSee(o, d, jit, uGlassP.y * 0.9 * rpx);
      if (backWall) { S = Sx; Nb = Nq; x = clamp(path / (2.0 * r), 0.0, 1.0); } else S = S0;
    } else {
      S = glassMagnify(P, N, t, lr, r, rpx, S0, jit);   // uniform control flow (quad average)
      if (!backWall) S = S0;
    }
    vec3 Tv;
    vec3 col = glassSurface(base, N, V, Nb, backWall, min(dk * x, xmax), S, Tv);
    float ow = uOutlineWorld > 0.0 ? uOutlineWorld : uOutlinePx * pixelWorld(P.z);
    if (ow > 0.0 && sqrt(max(dot(op, op) - b * b / a, 0.0)) > r - ow) { col = uOutlineColor; Tv = vec3(0.0); }
    oColor = glassOut(col, Tv, S, P.z);
    return;
  }
#endif
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : normalize(-P);
  vec3 col = shadeLook(base, N, V);
  vec4 Lk = lookLight();
  vec3 Ld = lookDir();
  int shd = lookShading();
  float bShade = lookOwn() ? uLookLine[gLook].z : uBondShade, bGloss = lookOwn() ? uLookLine[gLook].w : uBondGloss;
  if (uBondMat != 0 && !lookOwn() && shd == 0) {
    col = shadeMat(uBondMat, base, N, V, bShade, bGloss);
  } else {
    if (bShade != 1.0) {
      if (shd == 0) col -= (1.0 - bShade) * Lk.y * max(dot(N, Ld), 0.0) * base;
      else col *= bShade;
    }
    if (bGloss != 1.0 && shd == 0) {
      vec3 Hb = normalize(Ld + V);
      col = max(col - (1.0 - bGloss) * Lk.z * pow(max(dot(N, Hb), 0.0), Lk.w), vec3(0.0));
    }
  }
  float oW = lookOwn() ? uLookLine[gLook].y : uOutlineWorld, oPx = lookOwn() ? uLookLine[gLook].x : uOutlinePx;
  float ow = oW > 0.0 ? oW : oPx * pixelWorld(P.z);
  float rho = sqrt(max(dot(op, op) - b * b / a, 0.0));
  if (ow > 0.0 && rho > r - ow) col = lookOwn() ? uLookLineColor[gLook].rgb : uOutlineColor;
  col = fogMix(col, fogLinear(P.z));
  alpha *= gFogKeep;
  oColor = vec4(col * alpha, alpha);
#endif
}
`;
