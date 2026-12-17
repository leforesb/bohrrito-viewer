export const FUSED_COMMON = /* glsl */ `
uniform sampler2D uFusedNb;
vec4 fusedLine(int i, int l) { int k = 8 * i + l; return texelFetch(uFusedNb, ivec2(k & 2047, k >> 11), 0); }
`;

export const FUSED_OBJECT = /* glsl */ `
uniform int uFN;                // bond lines
uniform vec4 uFNb[8];           // per line: the other atom's centre (view axes, relative to this atom), its bead radius
uniform vec4 uFOff[8];          // the line's offset from the bond axis (multiple bonds), the line radius
uniform vec4 uFCa[8];           // stick colour at this atom, absorption density factor there (glass)
uniform vec4 uFCb[8];           // ... at the other atom
uniform vec4 uFNc[8];           // the other atom's bead colour, its collar size
uniform vec4 uFSp[8];           // split colours: gradient centre, half width (fraction of the bond); 1 = this half
uniform vec4 uFA;               // own bead radius, own collar, largest collar, 1 = analytic outer hit
uniform float uFBound;          // radius of the bounding sphere (Å)
`;

export const FUSED_FS = /* glsl */ `
uniform float uBondShade;       // solid sticks: bond.shade, bond.gloss (bonds.js)
uniform float uBondGloss;
uniform int uBondMat;
uniform int uFusedSteps;        // outer sphere-trace steps (128)
uniform int uFusedInSteps;      // inside march steps (64)

#define fN uFN
#define fR0 uFA.x
#define fKa uFA.y
#define fKmax uFA.z
#define fFast (uFA.w > 0.5)
#define fNb(l) uFNb[l].xyz
#define fNr(l) uFNb[l].w
#define fNk(l) uFNc[l].w
#define fNc(l) uFNc[l].rgb
#define fOff(l) uFOff[l].xyz
#define fLr(l) uFOff[l].w
vec3 gCol; float gDens; float gBeadOwn; float gStickW; float gSrad; int gIface;

float fusedMap(vec3 p, bool full, bool clip, vec3 base) {
  float dB = length(p) - fR0, br = fR0, kc = fKa;
  vec3 bc = base;
  bool own = true;
  for (int l = 0; l < fN; l++) {
    float db = length(p - fNb(l)) - fNr(l);
    if (db < dB) { dB = db; br = fNr(l); bc = fNc(l); own = false; kc = fNk(l); }
  }
  float dS = 1e9, sdk = 1.0, srad = 0.1;
  vec3 sc = base;
  float ks = kc * (1.0 - smoothstep(0.3 * kc, 1.1 * kc, dB));
  for (int l = 0; l < fN; l++) {
    vec3 nb = fNb(l);
    vec3 q = p - fOff(l);
    float h = clamp(dot(q, nb) / dot(nb, nb), 0.0, 1.0);
    float ds = length(q - nb * h) - fLr(l);
    float m = l == 0 ? 1.0 : ks > 1e-4 ? clamp(0.5 + 0.5 * (dS - ds) / ks, 0.0, 1.0) : (ds < dS ? 1.0 : 0.0);
    if (m <= 0.0) continue;
    dS = l == 0 || m >= 1.0 ? ds : ks > 1e-4 ? mix(dS, ds, m) - ks * m * (1.0 - m) : ds;
    if (full) {
      float w = uFSp[l].y, g = w > 1e-3 ? smoothstep(uFSp[l].x - w, uFSp[l].x + w, h) : step(uFSp[l].x, h);
      vec4 c = mix(uFCa[l], uFCb[l], g);
      sc = mix(sc, c.rgb, m); sdk = mix(sdk, c.w, m); srad = mix(srad, fLr(l), m);
    }
  }
  float hk = max(kc - abs(dB - dS), 0.0) / kc, w = 0.5 * hk * hk;
  float d = min(dB, dS) - 0.25 * hk * hk * kc;
  if (full) {
    float wS = dB < dS ? w : 1.0 - w;   // weight of the stick
    gCol = mix(bc, sc, wS);
    gDens = mix(1.0 / (2.0 * br), sdk / (2.0 * srad), wS);
    gBeadOwn = own ? 1.0 - wS : 0.0;
    gStickW = wS;
    gSrad = srad;
  }
  if (clip) {
    gIface = -1;
    for (int l = 0; l < fN; l++) {
      vec3 u = normalize(fNb(l));
      float pl = dot(p - 0.5 * fNb(l), u);
      if (pl > d) { d = pl; gIface = l; }
    }
  }
  return d;
}
vec3 fusedNormal(vec3 p, bool clip, float h, vec3 base) {
  const vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * fusedMap(p + k.xyy * h, false, clip, base) + k.yyx * fusedMap(p + k.yyx * h, false, clip, base)
                 + k.yxy * fusedMap(p + k.yxy * h, false, clip, base) + k.xxx * fusedMap(p + k.xxx * h, false, clip, base));
}

vec2 fSphHit(vec3 o, vec3 d, vec3 c, float r) {
  vec3 oc = o - c;
  float b = dot(oc, d), q = dot(oc, oc) - r * r, h = b * b - q;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec2 fCylHit(vec3 o, vec3 d, vec3 u, float r) {
  vec3 op = o - dot(o, u) * u, dp = d - dot(d, u) * u;
  float a = dot(dp, dp), b = dot(op, dp), c = dot(op, op) - r * r;
  if (a < 1e-12) return c < 0.0 ? vec2(-1e9, 1e9) : vec2(1e9, -1e9);
  float h = b * b - a * c;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2((-b - h) / a, (-b + h) / a);
}
vec2 fEndHit(vec3 o, vec3 d, vec3 ao, vec3 u, float r, float rl, float k) {
  vec2 iv = fSphHit(o, d, vec3(0.0), r + 1.25 * k);
  vec2 cy = fCylHit(o - ao, d, u, rl + 1.25 * k);
  iv = vec2(max(iv.x, cy.x), min(iv.y, cy.y));
  float a0 = r - rl - k, qa = dot(o, u), dn = dot(d, u);
  if (abs(dn) > 1e-9) { float th = (a0 - qa) / dn; if (dn > 0.0) iv.x = max(iv.x, th); else iv.y = min(iv.y, th); }
  else if (qa < a0) iv = vec2(1e9, -1e9);
  return iv;
}
bool fusedUnionExit(vec3 p, vec3 d, out float te, out vec3 Ne) {
  float t = 0.0;
  Ne = d;
  bool any = false;
  for (int it = 0; it < 6; it++) {
    vec3 q = p + t * d;
    float tn = t;
    vec3 Nn = Ne;
    if (length(q) < fR0 - 1e-5) {
      float tx = t + fSphHit(q, d, vec3(0.0), fR0).y;
      if (tx > tn) { tn = tx; Nn = (p + tx * d) / fR0; }
    }
    for (int l = 0; l < fN; l++) {
      vec3 nb = fNb(l);
      if (length(q - nb) < fNr(l) - 1e-5) {
        float tx = t + fSphHit(q, d, nb, fNr(l)).y;
        if (tx > tn) { tn = tx; Nn = (p + tx * d - nb) / fNr(l); }
      }
      float L = length(nb);
      vec3 u = nb / L, qo = q - fOff(l);
      float s = dot(qo, u);
      vec3 w = qo - s * u;
      if (s > 0.0 && s < L && dot(w, w) < fLr(l) * fLr(l) * 0.9999) {
        float tx = fCylHit(qo, d, u, fLr(l)).y;
        float sd = dot(d, u);
        if (sd > 1e-6) tx = min(tx, (L - s) / sd); else if (sd < -1e-6) tx = min(tx, -s / sd);
        tx += t;
        if (tx > tn) { vec3 e = p + tx * d - fOff(l); vec3 we = e - dot(e, u) * u; tn = tx; Nn = we / max(length(we), 1e-6); }
      }
    }
    if (tn <= t + 1e-6) { te = t; return any; }
    any = true; t = tn; Ne = Nn;
  }
  te = t;
  return false;
}

bool fusedNearJunction(vec3 p) {
  float lp = length(p);
  for (int l = 0; l < fN; l++) {
    vec3 nb = fNb(l), q = p - fOff(l);
    float L = length(nb);
    vec3 u = nb / L;
    float ax = dot(q, u);
    if (length(q - ax * u) > fLr(l) + 1.25 * fKmax) continue;
    if (lp < fR0 + 1.25 * fKa || length(p - nb) < fNr(l) + 1.25 * fNk(l)) return true;
  }
  return false;
}

vec3 gFusedBase;
#ifdef GLASS
bool fusedOwnPoint(vec3 pv) { return fusedMap(pv - vC.xyz, false, false, gFusedBase) < uGlassX.w; }
#endif

vec3 fusedAbsorb() { return gDens * log(max(gCol, vec3(0.08))); }

vec3 fusedInner(inout vec3 o, vec3 dir, inout vec3 logT, inout float X, float hN, vec3 base) {
  float s = 0.0, epsI = 4e-4, minStep = 0.02;
  vec3 Nq = vec3(0.0);
  bool done = false;
  float dd = -fusedMap(o, true, false, base);
  vec3 aP = fusedAbsorb(); float xP = gDens;
  for (int i = 0; i < 128; i++) {
    if (i >= uFusedInSteps || dd < epsI) break;
    vec3 p = o + s * dir;
    float st = max(dd, minStep);
    float dn = -fusedMap(p + st * dir, true, false, base);
    if (dn < 0.0) {
      float lo = 0.0, hi = st;
      for (int b = 0; b < 6; b++) { float m = 0.5 * (lo + hi); if (fusedMap(p + m * dir, false, false, base) > 0.0) hi = m; else lo = m; }
      st = lo;
      fusedMap(p + st * dir, true, false, base);
      vec3 aC = fusedAbsorb();
      logT += st * 0.5 * (aP + aC); X += st * 0.5 * (xP + gDens);
      s += st; dd = 0.0;
      break;
    }
    vec3 aC = fusedAbsorb();
    logT += st * 0.5 * (aP + aC); X += st * 0.5 * (xP + gDens);   // trapezoid: both ends of the step
    aP = aC; xP = gDens;
    s += st; dd = dn;
  }
  if (dd >= epsI) {
    float te; vec3 Ne;
    if (fusedUnionExit(o + s * dir, dir, te, Ne)) { logT += te * aP; X += te * xP; s += te; Nq = Ne; done = true; }
  } else {
    float te; vec3 Ne;
    if (fusedUnionExit(o, dir, te, Ne) && abs(te - s) < 0.01 && !fusedNearJunction(o + te * dir)) {
      if (te > s) { logT += (te - s) * aP; X += (te - s) * xP; }
      s = te; Nq = Ne; done = true;
    }
  }
  if (!done) {
    vec3 Nn = fusedNormal(o + s * dir, false, hN, base);
    float s0 = s;
    for (int k = 0; k < 3; k++) s -= fusedMap(o + s * dir, false, false, base) / max(dot(Nn, dir), 0.25);
    s = clamp(s, s0 - 0.02, s0 + 0.02);
    if (s > s0) { logT += (s - s0) * aP; X += (s - s0) * xP; }
  }
  o += s * dir;
  if (!done) Nq = fusedNormal(o, false, hN, base);
  return Nq;
}

float fusedGrid(vec3 N, vec3 C, float r, vec3 P) {
  if (lkGrid <= 0.0) return 0.0;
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
    dA = min(abs(fract(lat * k + 0.5) - 0.5) / k, abs(fract(lon * k + 0.5) - 0.5) / k * cos(lat));
  }
  float dpx = dA * r / pixelWorld(P.z);
  float h = 0.5 * lkGridPx;
  return 0.85 * (1.0 - smoothstep(h - 0.5, h + 0.5, dpx));
}

#ifndef GLASS
vec3 fusedShadeStick(vec3 base, vec3 N, vec3 V) {
  if (uBondMat != 0) return shadeMat(uBondMat, base, N, V, uBondShade, uBondGloss);
  vec3 col = shadeLit(base, N, V);
  if (uBondShade != 1.0) col -= (1.0 - uBondShade) * uDiffuse * max(dot(N, uLightDir), 0.0) * base;
  if (uBondGloss != 1.0) col = max(col - (1.0 - uBondGloss) * uSpecular * pow(max(dot(N, normalize(uLightDir + V)), 0.0), uShininess), vec3(0.0));
  return col;
}
#else
vec3 fusedGlassSurface(vec3 base, vec3 N, vec3 V, vec3 Nb, float x, vec3 Tabs, inout vec4 S, out vec3 Tv) {
  vec3 L = uLightDir, H = normalize(L + V), R = reflect(-V, N);
  float nv = clamp(dot(N, V), 0.0, 1.0), nh = max(dot(N, H), 0.0), nd = max(dot(N, L), 0.0);
  float frost = uGlassP.y, rimK = uGlassP.w;
  float fl = uGlassX.y;
  S = vec4(mix(S.rgb, min(base * (uAmbient + uDiffuse * nd), vec3(1.0)), fl), mix(S.a, 1.0, fl));
  float Fr = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  vec3 c = Fr * matEnv(R, 0.25, 0.80, 1.0, 0.35, 0.12) * (1.0 - 0.5 * uGlassX.x);
  float Tr = 1.0 - Fr;
  float band = rimK * pow(1.0 - nv, 1.8);
  c += Tr * band * 0.5 * base * (uAmbient + uDiffuse * nd);
  Tr *= 1.0 - band;
  float milk = frost * (0.10 + 0.15 * x);
  c += Tr * milk * mix(base, vec3(1.0), 0.45) * (uAmbient + uDiffuse * (0.5 + 0.5 * dot(N, L)));
  Tr *= 1.0 - milk;
  float wb = 0.10 * pow(1.0 - nv, 1.5);
  c += Tr * Tabs * (wb * 0.4 * base + 0.45 * pow(max(dot(Nb, -L), 0.0), 6.0) * mix(base, vec3(1.0), 0.5));
  Tr *= 1.0 - wb;
  Tv = Tr * Tabs;
  vec3 col = c + Tv * S.rgb;
  float sheen = frost * 0.35 * pow(nh, 12.0);
  col += 0.15 * pow(nh, 50.0) + sheen;
  Tv *= 1.0 - min(sheen, 1.0);
  vec3 L2 = normalize(vec3(-L.xy, L.z));
  float g2 = (1.0 - frost) * 0.5 * aaStep(0.985, 0.995, max(dot(N, normalize(L2 + V)), 0.0));
  float h = (1.0 - frost) * aaStep(0.990, 0.997, nh);
  col = mix(mix(col, vec3(1.0), g2), vec3(1.0), h);
  Tv *= (1.0 - g2) * (1.0 - h);
  return col;
}
#endif

void fusedDraw(vec3 ro0, vec3 rd0) {
  float lr0 = length(rd0);
  vec3 rd = rd0 / lr0, C = vC.xyz, ro = ro0 - C;   // local frame: the atom at the origin, unit ray
  float r0 = vC.w;
  vec3 base0 = vColor.rgb;
  gFusedBase = base0;
  float b0 = dot(ro, rd), rho2 = dot(ro, ro) - b0 * b0;
#ifndef PICK
  if (vHalo > 0.0 && rho2 > r0 * r0 && rho2 < (r0 + vHalo) * (r0 + vHalo)) {
    float pw = pixelWorld(C.z);
    vec3 rc;
    if (ringColor((sqrt(rho2) - r0) / pw, vHalo / pw, rc)) {
      gl_FragDepth = windowDepth(C + vec3(0.0, 0.0, min(r0 + vHalo, uHaloLift)));
      oColor = vec4(rc, 1.0);
      return;
    }
  }
#endif
  float disc = uFBound * uFBound - rho2;
  if (disc < 0.0) discard;
  float sq = sqrt(disc), t = max(-b0 - sq, uOrtho == 1 ? 0.0 : uNear), t1 = -b0 + sq;
  float pxs = (uOrtho == 1 ? uPixelScale : uPixelScale * max(-C.z, 1e-4)) / uPxRatio;   // Å per target px at the atom
  float eps = max(1e-4, 0.25 * pxs);
  bool hit = false, analytic = false, trace = true;
  float tjEnd = -1e9;   // far end of the junction regions on the ray (analytic outer hit)
  int face = -1;
  vec3 Na = vec3(0.0);
  float ta = 1e9;
  if (fFast) {
    vec2 sb = fSphHit(ro, rd, vec3(0.0), r0);
    if (sb.x <= sb.y && sb.x > 0.0) { ta = sb.x; Na = (ro + ta * rd) / r0; }
    float tj = 1e9, tjx = -1e9;
    for (int l = 0; l < fN; l++) {
      vec3 nb = fNb(l), ao = fOff(l);
      float L = length(nb), hl = 0.5 * L, rl = fLr(l);
      vec3 u = nb / L;
      vec2 cy = fCylHit(ro - ao, rd, u, rl);
      if (cy.x <= cy.y && cy.x > 0.0 && cy.x < ta) {
        vec3 q = ro - ao + cy.x * rd;
        float s = dot(q, u);
        if (s >= 0.0 && s <= hl + uFSp[l].z * max(1e-3, 2.0 * eps)) { ta = cy.x; vec3 w = q - s * u; Na = w / length(w); face = -1; }
      }
      float dn = dot(rd, u);
      if (dn < -1e-6) {
        float tp = (hl - dot(ro, u)) / dn;
        vec3 q = ro - ao + tp * rd - hl * u;
        if (tp > 0.0 && tp < ta && dot(q, q) - dot(q, u) * dot(q, u) <= rl * rl) { ta = tp; Na = u; face = l; }
      }
      vec2 sj = fEndHit(ro, rd, ao, u, r0, rl, fKa);
      if (sj.x <= sj.y && sj.y > 0.0) { tj = min(tj, sj.x); tjx = max(tjx, sj.y); }
    }
    tjEnd = tjx;
    if (tj < ta) {
      t = max(t, tj); t1 = min(t1, ta < 1e8 ? ta + eps : tjx);
    } else if (ta < 1e8) { trace = false; hit = true; analytic = true; t = ta; }
    else discard;
  } else {
    float g = 0.5 * fKmax + 1e-3;
    vec2 iv = fSphHit(ro, rd, vec3(0.0), r0 + g);
    for (int l = 0; l < fN; l++) {
      vec3 nb = fNb(l);
      float hl = 0.5 * length(nb);
      vec3 u = nb / (2.0 * hl), qo = ro - fOff(l);
      vec2 a = fCylHit(qo, rd, u, fLr(l) + g);
      float o0 = dot(qo, u), dn = dot(rd, u);
      vec2 sl = abs(dn) > 1e-9 ? vec2((-g - o0) / dn, (hl + g - o0) / dn) : vec2(-1e9, 1e9);
      if (sl.x > sl.y) sl = sl.yx;
      a = vec2(max(a.x, sl.x), min(a.y, sl.y));
      if (a.x <= a.y) iv = vec2(min(iv.x, a.x), max(iv.y, a.y));
      if (fNr(l) + g > hl - 1e-3) { a = fSphHit(ro, rd, nb, fNr(l) + g); iv = vec2(min(iv.x, a.x), max(iv.y, a.y)); }
    }
    if (iv.y < iv.x) discard;
    t = max(t, iv.x); t1 = min(t1, iv.y + 1e-3);
  }
  if (trace) {
    float d = 1e9, dmin = 1e9, tmin = t;
    float tp = t, mstep = uOrtho == 1 ? pxs : pxs / max(-C.z, 1e-4);
    for (int i = 0; i < 256; i++) {
      if (i >= uFusedSteps) break;
      d = fusedMap(ro + t * rd, false, true, base0);
      if (d < 0.0 && t > tp) {
        float lo = tp, hi = t;
        for (int b = 0; b < 6; b++) { float m = 0.5 * (lo + hi); if (fusedMap(ro + m * rd, false, true, base0) > 0.0) lo = m; else hi = m; }
        t = hi; hit = true; break;
      }
      if (d < dmin) { dmin = d; tmin = t; }
      if (d < eps) { hit = true; break; }
      tp = t;
      t += max(0.95 * d, uOrtho == 1 ? mstep : mstep * t);
      if (t > t1) break;
    }
    if (!hit && t <= t1 && dmin < 4.0 * eps) { hit = true; t = tmin; }   // budget spent at a grazing silhouette
    if (!hit && ta < 1e8) { hit = true; analytic = true; t = ta; }       // traced to the plain hit
    if (!hit) discard;
    if (!analytic) for (int i = 0; i < 4; i++) t += fusedMap(ro + t * rd, false, true, base0);
  }
  vec3 P = ro + t * rd, Pv = P + C;
  vec3 V = uOrtho == 1 ? vec3(0.0, 0.0, 1.0) : -rd;
  gl_FragDepth = windowDepth(Pv);
  float hN = max(2e-4, 0.25 * pxs);
  fusedMap(P, true, true, base0);
  bool iface = analytic ? face >= 0 : gIface >= 0;
  vec3 base = gCol;
  float beadW = gBeadOwn, stickW = gStickW;
  vec3 N = iface ? -rd : (analytic ? Na : fusedNormal(P, false, hN, base0));
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float ow = lkOutW > 0.0 ? lkOutW : lkOutPx * pixelWorld(C.z);
  bool rim = false;
  if (!iface && ow > 0.0 && nv < 0.6 && analytic) {
    float dep = r0 - sqrt(max(rho2, 0.0));
    for (int l = 0; l < fN; l++) {
      vec3 nb = fNb(l), q = ro - nb;
      dep = max(dep, fNr(l) - sqrt(max(dot(q, q) - dot(q, rd) * dot(q, rd), 0.0)));
      float L = length(nb);
      vec3 u = nb / L, w0 = ro - fOff(l), n = cross(rd, u);
      float nn = length(n);
      if (nn > 1e-5) {
        float sa = (dot(u, w0) - dot(rd, u) * dot(rd, w0)) / (nn * nn);
        float dl = abs(dot(w0, n)) / nn;
        if (sa >= 0.0 && sa <= L) dep = max(dep, fLr(l) - dl);
      }
    }
    rim = dep < ow;
  }
  if (!iface && ow > 0.0 && nv < 0.6 && (!analytic || (rim && tjEnd > t))) {
    float s = 0.3 * ow;
    rim = true;
    bool left = false;
    for (int i = 0; i < 48; i++) {
      float dd = fusedMap(P + s * rd, false, false, base0);
      if (dd >= 0.0) { left = true; break; }
      if (dd < -ow) { rim = false; break; }
      s += max(-0.5 * dd, 0.3 * ow);
    }
    float reach = s + 1.5 * fKmax + ow;
    for (int i = 0; i < 24; i++) {
      if (!rim || !left || s > reach) break;
      float dd = fusedMap(P + s * rd, false, false, base0);
      if (dd < 0.0) rim = false;
      s += max(dd, 0.2 * ow);
    }
  }
  float gc = fusedGrid(normalize(P), C, r0, Pv) * smoothstep(0.75, 0.99, beadW);
  float selT = vSel == 1 && uSelTint > 0.0 ? uSelTint * smoothstep(0.3, 0.9, beadW) : 0.0;
#ifndef GLASS
  vec3 col = iface ? base : mix(shadeAtom(base, N, V), fusedShadeStick(base, N, V), stickW);
  col = mix(col, lkGridCol, gc);
  if (rim) col = lkOutCol;
  col = mix(col, uSelColor, selT);
  col = fogMix(col, fogLinear(Pv.z));
  float alpha = gFogKeep;
#ifdef HALO_ONLY
  discard;
#endif
  oColor = vec4(col * alpha, alpha);
#else
  if (iface) discard;
  vec2 fc = gl_FragCoord.xy;
  float rloc = mix(r0, gSrad, stickW);
  float jit = glassNoise(fc), rpx = rloc / pixelWorld(Pv.z) * uPxRatio, rb = uGlassP.y * 0.35 * rpx;
  float ior = uGlassL.y, epsI = 4e-4;
  vec3 dir = iface ? rd : refract(rd, N, 1.0 / ior);
  vec3 o = P - (iface ? -rd : N) * 2.0 * epsI;
  vec3 logT = vec3(0.0), Nb1 = -N, T1 = vec3(1.0), Tk = vec3(1.0);
  vec4 Sacc = vec4(0.0);
  float X = 0.0, X1 = 0.0, wgt = 1.0, xmax = 1.5;
  if (uGlassL.x < 0.5) {
    Nb1 = fusedInner(o, dir, logT, X, hN, base0);
    T1 = exp(uGlassP.x * (X > xmax ? logT * (xmax / X) : logT)); X1 = X;
    vec4 S0 = texelFetch(uGlassBg, ivec2(fc), 0);
    Sacc = glassMagnify(Pv, N, t / lr0, lr0, rloc, rpx, S0, jit);
    Sacc.rgb *= T1;
  } else {
    for (int k = 0; k < 3; k++) {
      vec3 Nq = fusedInner(o, dir, logT, X, hN, base0);
      Tk = exp(uGlassP.x * (X > xmax ? logT * (xmax / X) : logT));
      if (k == 0) { Nb1 = Nq; T1 = Tk; X1 = X; }
      vec3 d2 = refract(dir, -Nq, ior), sd = vec3(0.0);
      float wk = 0.0;
      bool lastK = k == 2;
      if (dot(d2, d2) > 0.0) {
        float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(d2, Nq), 0.0, 1.0), 5.0);
        float real = lastK ? 0.0 : smoothstep(0.4, 0.6, F);
        sd = d2; wk = wgt * ((1.0 - F) + F * (1.0 - real) * dot(Tk, vec3(1.0 / 3.0))); wgt *= F * real;
        if (wgt < 0.02) { wk += wgt; wgt = 0.0; }
      } else if (lastK) { sd = reflect(dir, -Nq); wk = wgt; wgt = 0.0; }   // still reflecting: look on along it
      if (wk > 0.0) { vec4 Se = glassSee(o + C, sd, jit, rb); Sacc += wk * vec4(Tk * Se.rgb, Se.a); }
      if (wgt <= 0.0) break;
      dir = reflect(dir, -Nq);
      o += dir * 2.0 * epsI;
    }
  }
  vec4 S = vec4(Sacc.rgb / max(T1, vec3(1e-4)), Sacc.a);
  vec3 Tv = T1, col;
  if (iface) col = T1 * S.rgb;
  else {
    col = fusedGlassSurface(base, N, V, Nb1, min(X1, 1.0), T1, S, Tv);
    col = mix(col, lkGridCol, gc); Tv *= 1.0 - gc;
    if (rim) { col = lkOutCol; Tv = vec3(0.0); }
    col = mix(col, uSelColor, selT); Tv *= 1.0 - selT;
  }
#ifdef HALO_ONLY
  discard;
#endif
  oColor = glassOut(col, Tv, S, Pv.z);   // no blending: S holds what is behind (GLASS_GLSL)
#endif
}
`;
