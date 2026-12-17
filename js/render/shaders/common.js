export const PRELUDE = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;

uniform sampler2D uPos;
uniform sampler2D uMode;
uniform sampler2D uCol;
uniform usampler2D uFlags;
uniform float uVib;

uniform mat4 uView;
uniform mat4 uProj;
uniform int uOrtho;
uniform float uPixelScale;
uniform float uPxRatio;
uniform float uNear;

ivec2 atomTc(int i) { return ivec2(i & 2047, i >> 11); }
vec4 atomData(int i) {
  vec4 p = texelFetch(uPos, atomTc(i), 0);
  if (uVib != 0.0) p.xyz += uVib * texelFetch(uMode, atomTc(i), 0).xyz;
  return p;
}
vec4 atomColor(int i) { return texelFetch(uCol, atomTc(i), 0); }
uint atomFlags(int i) { return texelFetch(uFlags, atomTc(i), 0).r; }

float pixelWorld(float viewZ) { return uOrtho == 1 ? uPixelScale : uPixelScale * max(-viewZ, 1e-4); }

vec2 sphereBounds(float cx, float cz, float r) {
  float t = sqrt(max(cx * cx + cz * cz - r * r, 1e-8));
  return vec2((cx * t - r * cz) / (cz * t + r * cx), (cx * t + r * cz) / (cz * t - r * cx));
}

const vec4 OFFSCREEN = vec4(2.0, 2.0, 2.0, 1.0);
`;

export const FRAG_CAMERA = /* glsl */ `
void viewRay(vec3 v, out vec3 ro, out vec3 rd) {
  if (uOrtho == 1) { ro = vec3(v.xy, 0.0); rd = vec3(0.0, 0.0, -1.0); }
  else { ro = vec3(0.0); rd = v; }
}
float windowDepth(vec3 p) {
  vec4 c = uProj * vec4(p, 1.0);
  return clamp(0.5 * (c.z / c.w) + 0.5, 0.0, 1.0);
}
`;

export const SHADING = /* glsl */ `
uniform int uShading;          // 0 lit, 1 xyzrender, 2 flat, 3 toon
uniform vec3 uLightDir;        // view space, normalised
uniform float uAmbient, uDiffuse, uSpecular, uShininess;
uniform int uFogMode;          // 0 off, 1 linear, 2 xyzrender
uniform vec3 uFogColor;
uniform vec3 uFogLab;          // CIELAB of uFogColor (xyzrender legibility cap)
uniform float uFogStart, uFogStrength;
uniform float uZFront, uZBack; // view-space z of the front / back of the scene (front > back)
uniform int uFogToAlpha;       // 1: the depth cue fades toward transparency (export on a transparent background)
float gFogKeep = 1.0;          // opacity kept by fogMix in this fragment (uFogToAlpha == 1)
uniform vec3 uSelColor;
uniform float uSelTint;        // 0 = no tint

vec3 shadeLit(vec3 base, vec3 N, vec3 V) {
  if (uShading == 2) return base;
  float nd = max(dot(N, uLightDir), 0.0);
  vec3 H = normalize(uLightDir + V);
  float sp = pow(max(dot(N, H), 0.0), uShininess);
  if (uShading == 3) {
    nd = nd > 0.55 ? 1.0 : (nd > 0.2 ? 0.62 : 0.3);
    sp = sp > 0.5 ? 1.0 : 0.0;
  }
  return base * (uAmbient + uDiffuse * nd) + uSpecular * sp;
}

float fogDepth(float z) { return clamp((uZFront - z) / max(uZFront - uZBack, 1e-6), 0.0, 1.0); }

float fogLinear(float z) {
  if (uFogMode != 1 || uFogStart >= 1.0) return 0.0;
  return uFogStrength * smoothstep(uFogStart, 1.0, fogDepth(z));
}
vec3 fogMix(vec3 c, float f) {
  if (uFogToAlpha == 1) { gFogKeep *= 1.0 - clamp(f, 0.0, 1.0); return c; }
  return mix(c, uFogColor, f);
}
float fogXyzrKeep(float a) { return uFogToAlpha == 1 ? 1.0 - clamp(a, 0.0, 1.0) : 1.0; }

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 labOf(vec3 c) {
  vec3 l = srgbToLinear(clamp(c, 0.0, 1.0));
  vec3 xyz = vec3(dot(vec3(0.4124564, 0.3575761, 0.1804375), l) / 0.95047,
                  dot(vec3(0.2126729, 0.7151522, 0.0721750), l),
                  dot(vec3(0.0193339, 0.1191920, 0.9503041), l) / 1.08883);
  vec3 f = mix(xyz * (841.0 / 108.0) + 4.0 / 29.0, pow(max(xyz, 0.0), vec3(1.0 / 3.0)), step(vec3(216.0 / 24389.0), xyz));
  return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}
float legibleCap(vec3 base) {
  if (distance(labOf(base), uFogLab) <= 10.0) return 0.0;
  float lo = 0.0, hi = 1.0;
  for (int k = 0; k < 8; k++) {
    float mid = 0.5 * (lo + hi);
    if (distance(labOf(mix(base, uFogColor, mid)), uFogLab) >= 10.0) lo = mid; else hi = mid;
  }
  return lo;
}
float fogXyzrAlpha(float z) {
  if (uFogMode != 2) return 0.0;
  float d = clamp((uZFront - z - 1.0) / max(uZFront - uZBack, 1e-6), 0.0, 1.0);
  return min(uFogStrength * d * d, 0.70);
}
vec3 fogXyzr(vec3 c, float a) { return a <= 0.0 || uFogToAlpha == 1 ? c : mix(c, uFogColor, min(a, legibleCap(c))); }
vec3 fogCue(vec3 c, float z) {
  if (uFogMode == 2) { float a = fogXyzrAlpha(z); gFogKeep *= fogXyzrKeep(a); return fogXyzr(c, a); }
  return fogMix(c, fogLinear(z));
}
float fogAmount(float z) { return clamp(uFogMode == 2 ? fogXyzrAlpha(z) : fogLinear(z), 0.0, 1.0); }

vec3 rgb2hls(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = 0.5 * (mx + mn);
  if (mx - mn < 1e-7) return vec3(0.0, l, 0.0);
  float d = mx - mn;
  float s = l <= 0.5 ? d / (mx + mn) : d / (2.0 - mx - mn);
  vec3 rc = (vec3(mx) - c) / d;
  float h;
  if (c.r >= mx) h = rc.b - rc.g;
  else if (c.g >= mx) h = 2.0 + rc.r - rc.b;
  else h = 4.0 + rc.g - rc.r;
  return vec3(fract(h / 6.0), l, s);
}
float hlsV(float m1, float m2, float h) {
  h = fract(h);
  if (h < 1.0 / 6.0) return m1 + (m2 - m1) * h * 6.0;
  if (h < 0.5) return m2;
  if (h < 2.0 / 3.0) return m1 + (m2 - m1) * (2.0 / 3.0 - h) * 6.0;
  return m1;
}
vec3 hls2rgb(vec3 x) {
  if (x.z <= 0.0) return vec3(x.y);
  float m2 = x.y <= 0.5 ? x.y * (1.0 + x.z) : x.y + x.z - x.y * x.z;
  float m1 = 2.0 * x.y - m2;
  return vec3(hlsV(m1, m2, x.x + 1.0 / 3.0), hlsV(m1, m2, x.x), hlsV(m1, m2, x.x - 1.0 / 3.0));
}
vec3 xyzrDarken(vec3 c, float st, vec3 sh) {
  vec3 x = rgb2hls(c);
  float H = x.x * 360.0;
  float L = clamp(x.y * (1.0 - sh.y * st * 3.0), 0.0, 1.0);
  float d = mod(240.0 - H + 180.0, 360.0) - 180.0;
  float nh = mod(H + d * sh.x * st, 360.0);
  float S = clamp(x.z + (1.0 - x.z) * sh.z * st, 0.0, 1.0);
  return floor(hls2rgb(vec3(nh / 360.0, L, S)) * 255.0 + 1e-4) / 255.0;
}
vec3 xyzrLighten(vec3 c, float st, vec3 sh) {
  vec3 x = rgb2hls(c);
  float H = x.x * 360.0;
  float L = clamp(x.y + sh.y * st * (1.0 - x.y), 0.0, 1.0);
  float d = mod(60.0 - H + 180.0, 360.0) - 180.0;
  float nh = mod(H + d * sh.x * st, 360.0);
  float S = clamp(x.z * (1.0 - sh.z * st), 0.0, 1.0);
  return floor(hls2rgb(vec3(nh / 360.0, L, S)) * 255.0 + 1e-4) / 255.0;
}
`;

export const LOOKS = /* glsl */ `
uniform int uLooks;
uniform vec4 uLookLight[4];       // ambient, diffuse, specular, shininess
uniform vec4 uLookDir[4];         // light direction (view space, unit), shading (0 lit, 1 xyzrender, 2 flat, 3 toon)
uniform vec4 uLookLine[4];        // outline px, outline Å, bond shade, bond gloss
uniform vec4 uLookLineColor[4];   // outline colour
uniform vec4 uLookGrid[4];        // grid lines, width px, frame (0 molecule, 1 view), -
uniform vec4 uLookGridColor[4];
uniform vec4 uLookGridTilt[4];    // x, y turns (radians)
int gLook = 0;
bool lookOwn() { return uLooks == 1 && gLook > 0; }
int atomLook(int i) { return int((atomFlags(i) >> 5u) & 3u); }
vec3 shadeLook(vec3 base, vec3 N, vec3 V) {
  if (!lookOwn()) return shadeLit(base, N, V);
  vec4 L = uLookLight[gLook], D = uLookDir[gLook];
  int sh = int(D.w + 0.5);
  if (sh == 2) return base;
  float nd = max(dot(N, D.xyz), 0.0);
  float sp = pow(max(dot(N, normalize(D.xyz + V)), 0.0), L.w);
  if (sh == 3) {
    nd = nd > 0.55 ? 1.0 : (nd > 0.2 ? 0.62 : 0.3);
    sp = sp > 0.5 ? 1.0 : 0.0;
  }
  return base * (L.x + L.y * nd) + L.z * sp;
}
vec4 lookLight() { return lookOwn() ? uLookLight[gLook] : vec4(uAmbient, uDiffuse, uSpecular, uShininess); }
vec3 lookDir() { return lookOwn() ? uLookDir[gLook].xyz : uLightDir; }
int lookShading() { return lookOwn() ? int(uLookDir[gLook].w + 0.5) : uShading; }
`;

export const PICK_OUT = /* glsl */ `
vec4 packPick(int kind, int index) {
  int v = index + 1;
  return vec4(float(v & 255), float((v >> 8) & 255), float((v >> 16) & 255), float(kind | (((v >> 24) & 31) << 3))) / 255.0;
}
`;

export const MATERIALS = /* glsl */ `
vec3 matEnv(vec3 R, float sharp, float skyLo, float skyHi, float gndHi, float gndLo) {
  vec3 up = vec3(uLightDir.xy, 0.0) + vec3(0.0, 1.0, 0.0);
  up = dot(up, up) > 1e-4 ? normalize(up) : vec3(0.0, 1.0, 0.0);
  float y = dot(R, up);
  vec3 sky = vec3(mix(skyLo, skyHi, smoothstep(0.0, 0.7, y))) * vec3(0.975, 0.985, 1.0);
  vec3 gnd = vec3(mix(gndHi, gndLo, smoothstep(0.0, 0.6, -y)));
  return mix(gnd, sky, smoothstep(-sharp, sharp, y));
}
#ifdef NO_DERIV
float aaStep(float a, float b, float x) { return smoothstep(a - 0.002, b + 0.002, x); }
#else
float aaStep(float a, float b, float x) { float w = fwidth(x); return smoothstep(a - w, b + w, x); }
#endif

vec3 shadeMat(int m, vec3 base, vec3 N, vec3 V, float sh, float gs) {
  vec3 L = uLightDir, H = normalize(L + V), R = reflect(-V, N);
  float nd = max(dot(N, L), 0.0), nv = clamp(dot(N, V), 0.0, 1.0), nh = max(dot(N, H), 0.0);
  float fr = pow(1.0 - nv, 5.0);                                   // Schlick
  float kd = uDiffuse * sh;
  vec3 lit = base * (uAmbient + kd * nd);
  if (m == 5) {                                                    // glossy: the scheme's colours, a tighter, brighter
    vec3 c = min(lit + gs * 0.85 * pow(nh, 60.0), vec3(1.0));     // highlight and a crisp core
    return mix(c, vec3(1.0), gs * 0.6 * aaStep(0.985, 0.995, nh));
  }
  if (m == 1) {                                                    // lacquer: clear coat over the lit colour
    float F = gs * (0.06 + 0.94 * fr);
    vec3 c = mix(0.95 * lit, matEnv(R, 0.2, 0.70, 0.90, 0.50, 0.30), F);
    c += gs * 0.25 * (1.0 - F) * smoothstep(0.55, 0.75, dot(R, L));   // soft window reflection around the light
    c += gs * (1.0 - F) * 0.25 * pow(nh, 18.0);                       // broad sheen
    return mix(min(c, vec3(1.0)), vec3(1.0), gs * aaStep(0.975, 0.990, nh));   // crisp clear-coat highlight
  }
  if (m == 2) {                                                    // glazed: pale polished ball, deeper centre
    vec3 deep = mix(base, 0.9 * pow(base, vec3(2.6)), 0.45), rim = mix(base, vec3(1.0), 0.55);
    vec3 c = mix(rim, deep, smoothstep(0.0, 1.0, nv)) * mix(1.0, uAmbient + kd * nd, 0.3);
    vec3 Lc = normalize(vec3(-L.xy, 0.3));                         // inner glow, away from the light
    c += 0.5 * nv * smoothstep(0.2, 0.9, dot(N, Lc)) * mix(base, vec3(1.0), 0.5);
    float F = gs * 0.8 * (0.06 + 0.94 * pow(1.0 - nv, 4.0));
    c = mix(c, min(matEnv(R, 0.25, 0.80, 1.0, 0.50, 0.24), vec3(0.85)), F);   // rim never paler than 0.85
    vec3 L2 = normalize(vec3(-L.xy, L.z));                         // secondary glint: light leaving the far side
    float n2 = max(dot(N, normalize(L2 + V)), 0.0);
    c = min(c + gs * 0.25 * smoothstep(0.96, 0.985, n2) * mix(base, vec3(1.0), 0.6), vec3(1.0));
    c = mix(c, vec3(1.0), gs * min(0.15 * pow(nh, 50.0), 1.0));    // halo
    return mix(c, vec3(1.0), gs * aaStep(0.990, 0.997, nh));       // key highlight
  }
  if (m == 3) {                                                    // satin: wrapped diffuse, broad sheen, soft rim
    float w = clamp((dot(N, L) + 0.2) / 1.2, 0.0, 1.0);
    vec3 c = base * (uAmbient + kd * w);
    return c + gs * (0.28 * pow(nh, 6.0) * mix(base, vec3(1.0), 0.6) + 0.08 * pow(1.0 - nv, 2.5) * mix(base, vec3(1.0), 0.5));
  }
  vec3 tint = mix(base, vec3(1.0), 0.7 * fr);                      // metal: reflection tinted by the colour
  vec3 c = 0.40 * lit + 0.65 * tint * matEnv(R, 0.35, 0.80, 1.0, 0.60, 0.40);
  return min(c + gs * 0.9 * pow(nh, 90.0) * mix(base, vec3(1.0), 0.5), vec3(1.0));
}
`;

export const GLASS_GLSL = /* glsl */ `
uniform sampler2D uGlassBg;          // snapshot of the scene drawn so far (colour, premultiplied; linear filter)
uniform highp sampler2D uGlassDepth; // its depth
uniform vec4 uGlassP;                // absorption (tint), frost (0..1), magnify shift (fraction of the radius), rim band
uniform vec4 uGlassL;                // lens (0 magnify, 1 exact), index of refraction, march steps, hit thickness (Å)
uniform vec4 uGlassBgCol;            // the background (premultiplied): what an exit ray that meets nothing sees
uniform float uGlassReach;           // Å: longest exit ray marched
uniform int uGlassTaps;              // frosted: taps per pixel (fewer while moving)
uniform int uGlassOne;               // atoms: the atom drawn (one instance per draw)
uniform vec4 uGlassX;                // background luminance (0..1, also behind a transparent export), body floor, -,

#ifdef FUSED
bool fusedOwnPoint(vec3 pv);
float gNoSide = 0.0;
#define GLASS_SKIN mix(uGlassX.w, -1.0, gNoSide)
#else
#define GLASS_SKIN uGlassX.w
#endif
#ifdef BUBBLE
bool bubbleReject(vec3 pv);
int gBubbleChecks = 0;            // bubbleReject calls made by this fragment (capped in glassMarch)
#endif

float glassZ(float d) {
  float n = 2.0 * d - 1.0;
  return uOrtho == 1 ? (n - uProj[3][2]) / uProj[2][2] : -uProj[3][2] / (n + uProj[2][2]);
}
vec2 glassPx(vec3 p) {
  vec4 c = uProj * vec4(p, 1.0);
  return (c.xy / c.w * 0.5 + 0.5) * vec2(textureSize(uGlassDepth, 0));
}
float glassNoise(vec2 fc) { return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))); }
float glassMeet(vec2 px, float rz, float zp, float lim) {
  vec2 q = px - 0.5, f = fract(q);
  ivec2 i0 = ivec2(floor(q)), mx = textureSize(uGlassDepth, 0) - 1;
  float v = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    float sd = texelFetch(uGlassDepth, clamp(i0 + o, ivec2(0), mx), 0).r;
    if (sd >= 1.0) continue;
    float sz_ = glassZ(sd), diff = sz_ - rz;
    if (diff > 0.0 && (lim < 0.0 || diff < (zp >= sz_ - 0.02 ? lim : GLASS_SKIN)))
      v += (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
  }
  return v;
}

vec3 glassMarch(vec3 Q, vec3 d, float jit) {
  float smax = uGlassReach;
  if (uOrtho == 0 && d.z > 1e-5) smax = min(smax, (-1.05 * uNear - Q.z) / d.z);   // stays in front of the eye
  if (smax <= 1e-4) return vec3(glassPx(Q), 0.0);
  vec3 E = Q + smax * d;
  vec2 sz = vec2(textureSize(uGlassDepth, 0));
  vec2 s0 = glassPx(Q), s1 = glassPx(E), dv = s1 - s0;
  float k1 = 1.0;
  if (dv.x > 1e-6) k1 = min(k1, (sz.x - 0.5 - s0.x) / dv.x); else if (dv.x < -1e-6) k1 = min(k1, (0.5 - s0.x) / dv.x);
  if (dv.y > 1e-6) k1 = min(k1, (sz.y - 0.5 - s0.y) / dv.y); else if (dv.y < -1e-6) k1 = min(k1, (0.5 - s0.y) / dv.y);
  if (k1 <= 0.0) return vec3(s0, 0.0);
  float iz0 = 1.0 / Q.z, iz1 = 1.0 / E.z;
  int n = int(clamp(ceil(max(0.35 * k1 * length(dv), 5.0 * k1 * smax)), 4.0, uGlassL.z));
  float kp = 0.0, zp = Q.z;
  for (int i = 1; i <= 128; i++) {
    if (i > n) break;
    float k = k1 * pow((float(i) - jit) / float(n), 1.5);
    float rz = uOrtho == 1 ? mix(Q.z, E.z, k) : 1.0 / mix(iz0, iz1, k);
    float hv = glassMeet(mix(s0, s1, k), rz, zp, uGlassL.w + abs(rz - zp));
#ifdef FUSED
    if (hv >= 0.5 && fusedOwnPoint(uOrtho == 1 ? mix(Q, E, k) : rz * mix(Q / Q.z, E / E.z, k))) {
      gNoSide = 1.0;
      hv = glassMeet(mix(s0, s1, k), rz, zp, uGlassL.w + abs(rz - zp));
      gNoSide = 0.0;
    }
#endif
#ifdef BUBBLE
    if (hv >= 0.5 && gBubbleChecks < 4) {
      gBubbleChecks++;
      if (bubbleReject(uOrtho == 1 ? mix(Q, E, k) : rz * mix(Q / Q.z, E / E.z, k))) hv = 0.0;
    }
#endif
    if (hv >= 0.5) {
      float lo = kp, hi = k;
      for (int j = 0; j < 8; j++) {
        float m = 0.5 * (lo + hi);
        float mz = uOrtho == 1 ? mix(Q.z, E.z, m) : 1.0 / mix(iz0, iz1, m);
        if (glassMeet(mix(s0, s1, m), mz, mz, -1.0) >= 0.5) hi = m; else lo = m;
      }
      return vec3(mix(s0, s1, hi), 1.0);
    }
    kp = k; zp = rz;
  }
  return vec3(mix(s0, s1, k1), 0.0);
}

vec4 glassBox(vec2 px, float w) {
  vec2 sz = vec2(textureSize(uGlassBg, 0)), o = vec2(0.25 * w, -0.25 * w);
  return 0.25 * (textureLod(uGlassBg, (px + o.xx) / sz, 0.0) + textureLod(uGlassBg, (px + o.yy) / sz, 0.0)
               + textureLod(uGlassBg, (px + o.xy) / sz, 0.0) + textureLod(uGlassBg, (px + o.yx) / sz, 0.0));
}
vec4 glassQuad(vec4 c) {
#ifdef NO_DERIV
  return c;
#else
  vec2 qs = vec2((int(gl_FragCoord.x) & 1) == 0 ? 1.0 : -1.0, (int(gl_FragCoord.y) & 1) == 0 ? 1.0 : -1.0);
  return clamp(c + (qs.x * dFdx(c) + qs.y * dFdy(c)) / 3.0, 0.0, 1.0);
#endif
}

#ifdef NO_DERIV
vec4 glassSee1(vec3 h, float w, float jit, float rb);
#endif
vec4 glassSee(vec3 Q, vec3 d, float jit, float rb) {
  vec3 h = glassMarch(Q, d, jit);
#ifdef NO_DERIV
  vec3 h2 = glassMarch(Q, d, fract(jit + 0.5));
  return 0.5 * (glassSee1(h, 3.0, jit, rb) + glassSee1(h2, 3.0, fract(jit + 0.5), rb));
}
vec4 glassSee1(vec3 h, float w, float jit, float rb) {
#else
  vec2 g = max(abs(dFdx(h.xy)), abs(dFdy(h.xy)));
  float w = clamp(0.7 * max(g.x, g.y), 2.0, 16.0);            // spread of the hits, target pixels (capped: silhouettes)
#endif
  vec4 S = vec4(0.0);
  if (h.z < 0.5) S = uGlassBgCol;
  else if (rb <= 0.5) S = glassBox(h.xy, w);
  else {
    vec2 sz = vec2(textureSize(uGlassBg, 0));
    float rot = 6.2831853 * jit;
    int nt = uGlassTaps;
    for (int k = 0; k < 12; k++) {
      if (k >= nt) break;
      float ang = rot + 2.39996 * float(k), rr = rb * sqrt((float(k) + 0.5) / float(nt));
      S += textureLod(uGlassBg, clamp(h.xy + rr * vec2(cos(ang), sin(ang)), vec2(0.5), sz - 0.5) / sz, 0.0);
    }
    S /= float(nt);
  }
  return glassQuad(S);
}

void glassBallExit(vec3 P, vec3 N, vec3 v, vec3 C, float r, out vec3 o, out vec3 d, out float path, out vec3 Nq) {
  float ior = uGlassL.y;
  d = refract(v, N, 1.0 / ior); o = P;
  path = 0.0; Nq = -N;
  for (int k = 0; k < 3; k++) {
    float t = max(-2.0 * dot(o - C, d), 0.0);
    o += t * d; path += t;
    Nq = normalize(o - C);
    vec3 d2 = refract(d, -Nq, ior);
    if (dot(d2, d2) > 0.0) { d = d2; return; }
    d = reflect(d, -Nq);   // total internal reflection
  }
}

float glassCylExit(vec3 o, vec3 d, vec3 A, vec3 u, float s0, float s1, float r, vec4 Bi, vec4 Bj, out vec3 Nx,
                   out bool ball) {
  vec3 oa = o - A;
  float so = dot(oa, u), sd = dot(d, u);
  vec3 dp = d - sd * u, op = oa - so * u;
  float a = dot(dp, dp), t = 1e9;
  Nx = d;
  if (a > 1e-9) {
    float b = dot(dp, op), c = dot(op, op) - r * r;
    t = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
    Nx = (op + t * dp) / r;
  }
  if (sd > 1e-6) { float tc = (s1 - so) / sd; if (tc < t) { t = tc; Nx = u; } }
  else if (sd < -1e-6) { float tc = (s0 - so) / sd; if (tc < t) { t = tc; Nx = -u; } }
  ball = false;
  for (int e = 0; e < 2; e++) {
    vec4 Bs = e == 0 ? Bi : Bj;
    if (Bs.w <= 0.0) continue;
    vec3 oc = o - Bs.xyz;
    float qb = dot(oc, d), qc = dot(oc, oc) - Bs.w * Bs.w, qd = qb * qb - qc;
    if (qd <= 0.0) continue;
    float tn = -qb - sqrt(qd);
    if (tn > 1e-4 && tn < t) { t = tn; Nx = Bs.xyz - (o + tn * d); ball = true; }
  }
  Nx = normalize(Nx);
  return max(t, 0.0);
}

void glassCylExitRay(vec3 P, vec3 N, vec3 v, vec3 A, vec3 u, float s0, float s1, float r, vec4 Bi, vec4 Bj,
                     out vec3 o, out vec3 d, out float path, out vec3 Nq) {
  float ior = uGlassL.y;
  d = refract(v, N, 1.0 / ior); o = P;
  path = 0.0; Nq = -N;
  for (int k = 0; k < 3; k++) {
    bool ball;
    float t = glassCylExit(o, d, A, u, s0, s1, r, Bi, Bj, Nq, ball);
    o += t * d; path += t;
    if (ball) return;
    vec3 d2 = refract(d, -Nq, ior);
    if (dot(d2, d2) > 0.0) { d = d2; return; }
    d = reflect(d, -Nq);   // total internal reflection (an end disc)
  }
}

vec4 glassSample(vec2 px, float dF, vec4 S0) {
  vec2 sz = vec2(textureSize(uGlassBg, 0));
  ivec2 ip = ivec2(clamp(px, vec2(0.0), sz - 1.0));
  if (texelFetch(uGlassDepth, ip, 0).r < dF) return S0;
  return textureLod(uGlassBg, px / sz, 0.0);
}
float glassDepthFrac(vec2 px, float tF, float lr, float r) {
  vec2 q = px - 0.5, f = fract(q);
  ivec2 i0 = ivec2(floor(q)), mx = textureSize(uGlassDepth, 0) - 1;
  float a = texelFetch(uGlassDepth, clamp(i0, ivec2(0), mx), 0).r;
  float b = texelFetch(uGlassDepth, clamp(i0 + ivec2(1, 0), ivec2(0), mx), 0).r;
  float c = texelFetch(uGlassDepth, clamp(i0 + ivec2(0, 1), ivec2(0), mx), 0).r;
  float e = texelFetch(uGlassDepth, clamp(i0 + ivec2(1, 1), ivec2(0), mx), 0).r;
  float tq = -glassZ(mix(mix(a, b, f.x), mix(c, e, f.x), f.y));
  return clamp((tq - tF) * lr / (2.0 * r), 0.0, 1.0);
}
vec4 glassMagnify(vec3 P, vec3 N, float ta, float lr, float r, float rpx, vec4 S0, float jit) {
  vec2 fc = gl_FragCoord.xy;
  float dF = windowDepth(P), frost = uGlassP.y;
  vec2 sh = uGlassP.z * rpx * N.xy;
  float dd = glassDepthFrac(fc, ta, lr, r);
  dd = min(dd, glassDepthFrac(fc - sh * dd, ta, lr, r));
  vec2 q = fc - sh * dd;
  vec4 S = vec4(0.0);
  if (frost <= 0.0) S = glassSample(q, dF, S0);
  else {
    float rb = frost * 0.35 * rpx, rot = 6.2831853 * jit;
    int nt = uGlassTaps;
    for (int k = 0; k < 12; k++) {
      if (k >= nt) break;
      float ang = rot + 2.39996 * float(k), rr = rb * sqrt((float(k) + 0.5) / float(nt));
      S += glassSample(q + rr * vec2(cos(ang), sin(ang)), dF, S0);
    }
    S /= float(nt);
  }
  return glassQuad(S);
}

vec3 glassSurfaceA(vec3 base, vec3 N, vec3 V, vec3 Nb, bool backWall, float x, vec3 Tabs, inout vec4 S, out vec3 Tv) {
  vec3 L = uLightDir, H = normalize(L + V), R = reflect(-V, N);
  float nv = clamp(dot(N, V), 0.0, 1.0), nh = max(dot(N, H), 0.0), nd = max(dot(N, L), 0.0);
  float tint = uGlassP.x, frost = uGlassP.y, rimK = uGlassP.w;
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
  if (backWall) {
    float wb = 0.10 * pow(1.0 - nv, 1.5);
    c += Tr * Tabs * (wb * 0.4 * base + 0.45 * pow(max(dot(Nb, -L), 0.0), 6.0) * mix(base, vec3(1.0), 0.5));
    Tr *= 1.0 - wb;
  }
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
vec3 glassSurface(vec3 base, vec3 N, vec3 V, vec3 Nb, bool backWall, float x, inout vec4 S, out vec3 Tv) {
  vec3 Tabs = pow(max(base, vec3(0.08)), vec3(uGlassP.x * x));
  return glassSurfaceA(base, N, V, Nb, backWall, x, Tabs, S, Tv);
}

vec4 glassOut(vec3 col, vec3 Tv, vec4 S, float viewZ) {

  float fg = fogLinear(viewZ), tv = dot(Tv, vec3(1.0 / 3.0));
  vec3 TS = Tv * S.rgb;
  float a = 1.0 - tv + tv * S.a;
  if (uFogToAlpha == 0) col = TS + (col - TS) * (1.0 - fg) + fg * (1.0 - tv) * uFogColor;
  else { float k = 1.0 - clamp(fg, 0.0, 1.0); col = TS + (col - TS) * k; a = (1.0 - tv) * k + tv * S.a; }
  return vec4(col, a);
}
`;
