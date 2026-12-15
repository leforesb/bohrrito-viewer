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
