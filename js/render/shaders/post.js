const FULLSCREEN_VS = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const POST_VS = FULLSCREEN_VS;

export const OIT_COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uAccum;
uniform sampler2D uWeight;
in vec2 vUv;
out vec4 oColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 acc = texelFetch(uAccum, p, 0);
  float reveal = acc.a;
  if (reveal >= 0.9999) discard;
  float wsum = texelFetch(uWeight, p, 0).r;
  vec3 avg = acc.rgb / max(wsum, 1e-5);
  oColor = vec4(avg * (1.0 - reveal), 1.0 - reveal);
}
`;

export const COPY_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 oColor;
void main() {
  oColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0);
}
`;

export const FADE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform float uOpacity;
in vec2 vUv;
out vec4 oColor;
void main() {
  oColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0) * uOpacity;
}
`;

const AO_COMMON = /* glsl */ `
uniform sampler2D uDepth;
uniform mat4 uInvProj;
vec2 depthUv(vec2 uv) { return uv - 0.5 / vec2(textureSize(uDepth, 0)); }
float depthAt(vec2 uv) { return texture(uDepth, depthUv(uv)).r; }
vec3 viewPos(vec2 uv) {
  uv = depthUv(uv);
  float d = texture(uDepth, uv).r;
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
`;

export const AO_FS = /* glsl */ `#version 300 es
precision highp float;
${AO_COMMON}
uniform vec2 uAoSize;
uniform float uRadius;
uniform float uProjScale;
uniform int uOrtho;
uniform float uIntensity;
uniform vec2 uAoOrigin;   // AO-texel offset of this target in the whole image (export tiles; 0 on screen)
in vec2 vUv;
out vec4 oColor;
const int N = 16;
void main() {
  vec2 uv = gl_FragCoord.xy / uAoSize;
  float d = depthAt(uv);
  if (d >= 1.0) { oColor = vec4(1.0); return; }
  vec3 P = viewPos(uv);
  vec2 tx = 1.0 / uAoSize;
  vec3 Px1 = viewPos(uv + vec2(tx.x, 0.0)), Px0 = viewPos(uv - vec2(tx.x, 0.0));
  vec3 Py1 = viewPos(uv + vec2(0.0, tx.y)), Py0 = viewPos(uv - vec2(0.0, tx.y));
  vec3 ddx = abs(Px1.z - P.z) < abs(P.z - Px0.z) ? Px1 - P : P - Px0;
  vec3 ddy = abs(Py1.z - P.z) < abs(P.z - Py0.z) ? Py1 - P : P - Py0;
  vec3 N3 = normalize(cross(ddx, ddy));
  float rPx = uRadius * uProjScale / (uOrtho == 1 ? 1.0 : max(-P.z, 1e-3));
  vec2 rUv = vec2(rPx) / (uAoSize * 2.0);      // AO texels are 2 scene texels
  if (rPx < 1.0) { oColor = vec4(1.0); return; }
  float spin = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + uAoOrigin, vec2(0.06711056, 0.00583715))));
  float r2 = uRadius * uRadius;
  float sum = 0.0;
  for (int k = 0; k < N; k++) {
    float a = (float(k) + 0.5) / float(N);
    float ang = a * 7.0 * 6.2831853 + spin;
    vec2 q = uv + vec2(cos(ang), sin(ang)) * a * rUv;
    if (depthAt(q) >= 1.0) continue;
    vec3 v = viewPos(q) - P;
    float vv = dot(v, v), vn = dot(v, N3);
    float f = max(r2 - vv, 0.0);
    sum += f * f * f * max((vn - 0.02 * uRadius) / (vv + 0.01 * r2), 0.0);
  }
  float ao = max(0.0, 1.0 - sum * uIntensity * 5.0 / (float(N) * r2 * r2 * r2));
  oColor = vec4(ao, ao, ao, 1.0);
}
`;

export const AO_BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
${AO_COMMON}
uniform sampler2D uAO;
uniform vec2 uAoSize;
uniform vec2 uDir;
uniform float uRadius;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uAoSize;
  float zc = viewPos(uv).z;
  float acc = 0.0, wsum = 0.0;
  for (int k = -6; k <= 6; k++) {
    vec2 q = uv + uDir * float(k) / uAoSize;
    float z = viewPos(q).z;
    float w = exp(-float(k * k) / 18.0) * exp(-abs(z - zc) / (0.4 * uRadius));
    acc += w * texture(uAO, q).r;
    wsum += w;
  }
  float ao = wsum > 1e-4 ? acc / wsum : texture(uAO, uv).r;
  oColor = vec4(ao, ao, ao, 1.0);
}
`;

export const RESOLVE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform int uSS;
uniform int uUp;               // > 1: the scene was drawn at 1/uUp of the output resolution (software tier while moving)
uniform ivec2 uSrcOffset;      // offset of this output tile inside the scene buffer (scene texels)
uniform float uEdgeStrength;   // 0 = off
uniform float uEdgePx;
uniform float uEdgeDepth;
uniform vec3 uEdgeColor;
uniform int uFxaa;
uniform sampler2D uAO;         // ambient occlusion (half resolution, linear filtering)
uniform float uAOStrength;     // 0 = off
uniform int uOrtho;
uniform float uNear, uFar;
in vec2 vUv;
out vec4 oColor;

float linDepth(float d) {
  if (d >= 1.0) return 1e9;
  if (uOrtho == 1) return uNear + d * (uFar - uNear);
  return uNear * uFar / (uFar - d * (uFar - uNear));
}

float aoAt(ivec2 p) {
  if (uAOStrength <= 0.0) return 1.0;
  float a = texture(uAO, (vec2(p) + 0.5) / vec2(textureSize(uColor, 0))).r;
  return mix(1.0, a, uAOStrength);
}

float edgeAt(ivec2 p) {
  if (uEdgeStrength <= 0.0) return 0.0;
  ivec2 sz = textureSize(uDepth, 0);
  float zc = linDepth(texelFetch(uDepth, p, 0).r);
  if (zc >= 1e8) return 0.0;
  int k = max(1, int(uEdgePx + 0.5));
  ivec2 o[4] = ivec2[4](ivec2(k, 0), ivec2(-k, 0), ivec2(0, k), ivec2(0, -k));
  for (int q = 0; q < 4; q++) {
    ivec2 pp = clamp(p + o[q], ivec2(0), sz - 1);
    float zn = linDepth(texelFetch(uDepth, pp, 0).r);
    if (zn - zc > uEdgeDepth) return 1.0;
  }
  return 0.0;
}

vec4 shadeTexel(vec4 c, ivec2 p, float e) {
  c.rgb *= aoAt(p);
  return e > 0.0 ? vec4(mix(c.rgb, uEdgeColor * c.a, e * uEdgeStrength), c.a) : c;
}

vec4 edged(ivec2 p) { return shadeTexel(texelFetch(uColor, p, 0), p, edgeAt(p)); }

float luma(vec4 c) { return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }

vec4 fxaa(ivec2 p) {
  ivec2 sz = textureSize(uColor, 0);
  float e = edgeAt(p);
  if (e > 0.0) return edged(p);
  vec4 cM = texelFetch(uColor, p, 0);
  float lM = luma(cM);
  float lN = luma(texelFetch(uColor, clamp(p + ivec2(0, 1), ivec2(0), sz - 1), 0));
  float lS = luma(texelFetch(uColor, clamp(p - ivec2(0, 1), ivec2(0), sz - 1), 0));
  float lE = luma(texelFetch(uColor, clamp(p + ivec2(1, 0), ivec2(0), sz - 1), 0));
  float lW = luma(texelFetch(uColor, clamp(p - ivec2(1, 0), ivec2(0), sz - 1), 0));
  float lMin = min(lM, min(min(lN, lS), min(lE, lW)));
  float lMax = max(lM, max(max(lN, lS), max(lE, lW)));
  if (lMax - lMin < max(0.0312, lMax * 0.125)) return shadeTexel(cM, p, 0.0);
  float lNW = luma(texelFetch(uColor, clamp(p + ivec2(-1, 1), ivec2(0), sz - 1), 0));
  float lNE = luma(texelFetch(uColor, clamp(p + ivec2(1, 1), ivec2(0), sz - 1), 0));
  float lSW = luma(texelFetch(uColor, clamp(p + ivec2(-1, -1), ivec2(0), sz - 1), 0));
  float lSE = luma(texelFetch(uColor, clamp(p + ivec2(1, -1), ivec2(0), sz - 1), 0));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) / vec2(sz);
  vec2 uv = (vec2(p) + 0.5) / vec2(sz);
  vec4 a = 0.5 * (texture(uColor, uv + dir * (1.0 / 3.0 - 0.5)) + texture(uColor, uv + dir * (2.0 / 3.0 - 0.5)));
  vec4 b = a * 0.5 + 0.25 * (texture(uColor, uv - dir * 0.5) + texture(uColor, uv + dir * 0.5));
  float lB = luma(b);
  vec4 r = (lB < lMin || lB > lMax) ? a : b;
  return shadeTexel(r, p, 0.0);
}

void main() {
  if (uUp > 1) {
    oColor = texture(uColor, gl_FragCoord.xy / (float(uUp) * vec2(textureSize(uColor, 0))));
    return;
  }
  ivec2 o = ivec2(gl_FragCoord.xy) * uSS + uSrcOffset;
  if (uSS == 1) {
    oColor = uFxaa == 1 ? fxaa(o) : edged(o);
    return;
  }
  vec4 acc = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    if (y >= uSS) break;
    for (int x = 0; x < 4; x++) {
      if (x >= uSS) break;
      acc += edged(o + ivec2(x, y));
    }
  }
  oColor = acc / float(uSS * uSS);
}
`;

const DOF_COMMON = /* glsl */ `
uniform sampler2D uDepth;
uniform float uSigmaMax;
uniform float uFocus;
uniform float uDepthRange;
uniform float uStart;           // fraction of uDepthRange behind the sharp plane where the blur begins (fog.blurStart)
uniform int uDF;                // scene texels per texel of this pass (1: the scene itself; the view's frames: 1…16)
uniform float uBase;            // the view's frames: the blur the reduced picture has by itself, in its texels (else 0)
uniform int uOrtho;
uniform float uNear, uFar;

float linDepth(float d) {
  if (d >= 1.0) return 1e9;
  if (uOrtho == 1) return uNear + d * (uFar - uNear);
  return uNear * uFar / (uFar - d * (uFar - uNear));
}
float blockDepth(ivec2 q) {
  ivec2 ds = textureSize(uDepth, 0) - 1, o = q * uDF;
  float d = 1.0;
  if (uDF <= 2) {
    for (int j = 0; j < 2; j++) {
      if (j >= uDF) break;
      for (int i = 0; i < 2; i++) {
        if (i >= uDF) break;
        d = min(d, texelFetch(uDepth, min(o + ivec2(i, j), ds), 0).r);
      }
    }
    return linDepth(d);
  }
  for (int j = 1; j < 16; j += 2) {
    if (j >= uDF) break;
    for (int i = 1; i < 16; i += 2) {
      if (i >= uDF) break;
      d = min(d, texelFetch(uDepth, min(o + ivec2(i, j), ds), 0).r);
    }
  }
  return linDepth(d);
}
float sigmaAt(float z) {
  if (z >= 1e8 || z <= uFocus) return 0.0;   // the background, and everything in front of the sharp plane, are sharp
  return uSigmaMax * smoothstep(uStart, 1.0, (z - uFocus) / max(uDepthRange, 1e-4));
}
float sigmaCode(float z) {
  if (z >= 1e8) return 1.0;
  float s = sigmaAt(z);
  return s > 0.0 ? max((254.0 / 255.0) * clamp(s / max(uSigmaMax, 1e-6), 0.0, 1.0), 2.0 / 255.0) : 0.0;
}
float codeSigma(float a) { return a * (255.0 / 254.0) * uSigmaMax; }
float sigmaPass(float z) {
  float s = sigmaAt(z);
  return uBase > 0.0 ? sqrt(max(s * s - uBase * uBase, 0.0)) : s;
}
`;

export const DOF_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uDir;
uniform float uStep;
uniform float uSMin;
uniform int uTaps;              // taps per side (≤ TAPS): 3 sigma of the widest blur
${DOF_COMMON}
in vec2 vUv;
out vec4 oColor;
const int TAPS = 16;

float depthAt(ivec2 q) { return linDepth(texelFetch(uDepth, q, 0).r); }

void main() {
  ivec2 sz = textureSize(uSrc, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  float zc = depthAt(p);
  float sc = sigmaPass(zc);
  vec4 c0 = texelFetch(uSrc, p, 0);
  if (sc <= 0.0 && zc < 1e8) {
    oColor = c0;
    return;
  }
  float smin = uSMin;
  ivec2 d = ivec2(uDir);
  if (zc >= 1e8) {
    for (int k = 1; k <= TAPS; k++) {
      if (k > uTaps) break;
      float x = float(k) * uStep;
      for (int side = -1; side <= 1; side += 2) {
        float zq = depthAt(clamp(p + d * int(x) * side, ivec2(0), sz - 1));
        if (zq < 1e8) {
          float sq = sigmaPass(zq);
          if (x < 3.0 * sq) sc = max(sc, sq);
        }
      }
    }
  }
  float s0 = max(sc, smin);
  vec4 acc = c0 / s0;
  float wsum = 1.0 / s0;
  for (int k = 1; k <= TAPS; k++) {
    if (k > uTaps) break;
    float x = float(k) * uStep;
    for (int side = -1; side <= 1; side += 2) {
      ivec2 q = clamp(p + d * int(x) * side, ivec2(0), sz - 1);
      float zq = depthAt(q);
      float sq = sigmaPass(zq);
      if (zq >= 1e8) sq = sc;
      else if (zq > zc + 1e-3) sq = min(sq, sc);
      float fade = clamp(sq / smin, 0.0, 1.0);
      sq = max(sq, smin);
      float w = fade * exp(-0.5 * x * x / (sq * sq)) / sq;
      acc += w * texelFetch(uSrc, q, 0);
      wsum += w;
    }
  }
  oColor = acc / wsum;
}
`;

export const DOF_DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
${DOF_COMMON}
in vec2 vUv;
out vec4 oColor;
void main() {
  vec2 sz = vec2(textureSize(uSrc, 0));
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec2 o = vec2(q) * float(uDF);
  vec3 acc = vec3(0.0);
  float k = 0.0;
  if (uDF == 1) {
    acc = texelFetch(uSrc, q, 0).rgb;
    k = 1.0;
  }
  for (int j = 0; j < 8; j++) {
    if (uDF == 1 || 2 * j >= uDF) break;   // uDF 1: the texel itself only (the taps below would mix in the next 2 × 2)
    for (int i = 0; i < 8; i++) {
      if (2 * i >= uDF) break;
      acc += texture(uSrc, (o + vec2(float(2 * i + 1), float(2 * j + 1))) / sz).rgb;
      k += 1.0;
    }
  }
  oColor = vec4(acc / k, sigmaCode(blockDepth(q)));
}
`;

export const DOF_MAX_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;         // the reduced picture (DOF_DOWN_FS): alpha = blur code
in vec2 vUv;
out vec4 oColor;
float atomCode(ivec2 q, ivec2 sz) {
  float a = texelFetch(uSrc, clamp(q, ivec2(0), sz), 0).a;
  return a > 254.5 / 255.0 || a < 1.5 / 255.0 ? 0.0 : a;
}
void main() {
  ivec2 sz = textureSize(uSrc, 0) - 1, p = ivec2(gl_FragCoord.xy);
  float mx = atomCode(p, sz), my = mx;
  for (int i = 1; i <= 2; i++) {
    mx = max(mx, max(atomCode(p - ivec2(i, 0), sz), atomCode(p + ivec2(i, 0), sz)));
    my = max(my, max(atomCode(p - ivec2(0, i), sz), atomCode(p + ivec2(0, i), sz)));
  }
  oColor = vec4(mx, my, 0.0, 1.0);
}
`;

export const DOF_FAST_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;         // the reduced picture: colour, alpha = blur code (sigmaCode)
uniform sampler2D uMax;         // DOF_MAX_FS: the most blurred atom's code of 5 texels, along x (r) and along y (g)
uniform vec2 uDir;
uniform float uSMin;
uniform int uTaps;              // taps per side (≤ TAPS): 3 sigma of the widest blur
#ifdef DOF_W
uniform sampler2D uRef;         // the reduced picture before the blur
#endif
${DOF_COMMON}
in vec2 vUv;
out vec4 oColor;
const int TAPS = 32;
const int WIN = 5;              // the windows of uMax: 5 distances (viewer.js DOF_FAST_WIN: no uMax below WIN + 1 taps)
const float BG = 254.5 / 255.0;

float passOf(float a) { float s = codeSigma(a); return sqrt(max(s * s - uBase * uBase, 0.0)); }
#ifdef DOF_W
float blurredness(float a) { return a > BG || uBase <= 0.0 ? 0.0 : min(codeSigma(a) / uBase, 1.0); }
#endif

void main() {
  ivec2 sz = textureSize(uSrc, 0) - 1;
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 d = ivec2(uDir);
  vec4 c0 = texelFetch(uSrc, p, 0);
  bool bg = c0.a > BG, sharp = c0.a < 1.5 / 255.0, kept = sharp && c0.a > 0.5 / 255.0;
  float sc = 0.0;
  if (bg || sharp) {
    bool edge = bg || kept;
    for (int side = -1; side <= 1; side += 2) {
      if (uTaps < 1) break;
      float a = texelFetch(uSrc, clamp(p + d * side, ivec2(0), sz), 0).a;
      edge = edge || a > 1.5 / 255.0;
      if (a <= BG) {
        float sq = passOf(a);
        if (1.0 < 3.0 * sq) sc = max(sc, sq);
      }
    }
    if (edge && uTaps < WIN + 1) {
      for (int k = 2; k <= WIN; k++) {
        if (k > uTaps) break;
        for (int side = -1; side <= 1; side += 2) {
          float a = texelFetch(uSrc, clamp(p + d * k * side, ivec2(0), sz), 0).a;
          if (a <= BG) {
            float s = passOf(a);
            if (float(k) < 3.0 * s) sc = max(sc, s);
          }
        }
      }
    } else if (edge) {
      for (int x = 4; x <= TAPS + 2; x += 5) {
        if (x - 2 > uTaps) break;
        float xf = float(x);
        for (int side = -1; side <= 1; side += 2) {
          vec2 m = texelFetch(uMax, clamp(p + d * x * side, ivec2(0), sz), 0).rg;
          float sq = passOf(d.x == 1 ? m.r : m.g);
          if (sq <= sc) continue;
          if (x + 2 <= uTaps && xf + 2.0 < 3.0 * sq) sc = sq;
          else if (xf - 2.0 < 3.0 * sq) {
            for (int y = x - 2; y <= x + 2; y++) {
              if (y > uTaps) break;
              float a = texelFetch(uSrc, clamp(p + d * y * side, ivec2(0), sz), 0).a;
              if (a <= BG) {
                float s = passOf(a);
                if (float(y) < 3.0 * s) sc = max(sc, s);
              }
            }
          }
        }
      }
    }
  } else sc = passOf(c0.a);
  vec3 rgb = c0.rgb;
  bool swapped = false;
  if (sc > 0.0) {
    float smin = uSMin, s0 = max(sc, smin);
    float cw = sharp && !kept ? 0.0 : 1.0 / s0;   // a sharp texel's own colour does not count
    vec3 acc = c0.rgb * cw;
    float wsum = cw;
    int n = min(uTaps, int(ceil(3.0 * sc)));
    for (int k = 1; k <= TAPS; k++) {
      if (k > n) break;
      float x = float(k);
      for (int side = -1; side <= 1; side += 2) {
        vec4 c = texelFetch(uSrc, clamp(p + d * k * side, ivec2(0), sz), 0);
        float sq = c.a > BG ? sc : min(passOf(c.a), sc);
        float fade = clamp(sq / smin, 0.0, 1.0);
        sq = max(sq, smin);
        float w = fade * exp(-0.5 * x * x / (sq * sq)) / sq;
        acc += w * c.rgb;
        wsum += w;
      }
    }
    if (wsum > 0.0) {
      rgb = acc / wsum;
      swapped = sharp;
    }
  }
#ifdef DOF_W
  vec3 dd = abs(rgb - texelFetch(uRef, p, 0).rgb);
  float bw = blurredness(c0.a);
  if (bg) {
    for (int j = -1; j <= 1; j++)
      for (int i = -1; i <= 1; i++) bw = max(bw, blurredness(texelFetch(uSrc, clamp(p + ivec2(i, j), ivec2(0), sz), 0).a));
  }
  oColor = vec4(rgb, max(smoothstep(0.004, 0.03, max(dd.r, max(dd.g, dd.b))), bw));
#else
  oColor = vec4(rgb, swapped ? 1.0 / 255.0 : c0.a);   // the alpha keeps the blur code for the next pass
#endif
}
`;

export const DOF_COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uBlur;
uniform sampler2D uCode;
${DOF_COMMON}
in vec2 vUv;
out vec4 oColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float z = linDepth(texelFetch(uDepth, p, 0).r);
  vec2 uv = gl_FragCoord.xy / (float(uDF) * vec2(textureSize(uBlur, 0)));
  float w;
  vec4 b;
  if (z < 1e8) {
    float s = sigmaAt(z);
    w = uBase > 0.0 ? min(s / (float(uDF) * uBase), 1.0) : step(1e-6, s);
    if (w <= 0.0) discard;
    vec2 f = gl_FragCoord.xy / float(uDF) - 0.5, t = fract(f);
    ivec2 q0 = ivec2(floor(f)), mx = textureSize(uBlur, 0) - 1;
    float lim = max(min(s, float(uDF) * uBase), 1e-6);
    vec4 m;
    for (int i = 0; i < 4; i++) {
      float a = texelFetch(uCode, clamp(q0 + ivec2(i & 1, i >> 1), ivec2(0), mx), 0).a;
      m[i] = a > 254.5 / 255.0 || (a > 0.5 / 255.0 && a < 1.5 / 255.0) ? 1.0 : clamp(codeSigma(a) / lim, 0.0, 1.0);
    }
    vec4 bw = vec4((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y) * m;
    float ws = bw.x + bw.y + bw.z + bw.w;
    if (min(min(m.x, m.y), min(m.z, m.w)) >= 1.0 || ws < 1e-4) b = texture(uBlur, uv);
    else {
      b = vec4(0.0);
      for (int i = 0; i < 4; i++) b += bw[i] * texelFetch(uBlur, clamp(q0 + ivec2(i & 1, i >> 1), ivec2(0), mx), 0);
      b /= ws;
    }
  } else {
    b = texture(uBlur, uv);
    w = b.a;
    if (w < 0.004) discard;
  }
  oColor = vec4(b.rgb * w, w);
}
`;
