export const DASH_GLSL = /* glsl */ `
const int DASH_MAX = 24;
const float DASH_EPS = 1e-4;   // Å
vec4 dashPattern(vec4 spec, float unit, float Lt, float v0, float v1, float cap) {
  float on = spec.x * unit, off = spec.y * unit;
  if (spec.z < 0.5) return vec4(0.5 * Lt, max(on + off, 1e-4), on, 0.0);
  float n = max(floor(spec.w + 0.5), 1.0);
  v0 = clamp(v0, 0.0, Lt); v1 = clamp(v1, 0.0, Lt);
  if (v1 - v0 < 1e-4) { v0 = 0.0; v1 = Lt; }
  float per = max((v1 - v0) / n, 1e-4);
  float frac = on + off > 1e-9 ? on / (on + off) : 0.0;
  return vec4(v0 + 0.5 * per, per, max(per * frac - cap, 0.0), n);
}
float dashToBond(float f, float wA, float wB) { return f * wA / max((1.0 - f) * wB + f * wA, 1e-9); }
float dashToScreen(float t, float wA, float wB) { return t * wB / max((1.0 - t) * wA + t * wB, 1e-9); }
float dashDistance(float along, float across, float L2, float Lt, float wA, float wB, vec4 pat, float R, float shrink) {
  float L2s = max(L2, 1e-9), Lts = max(Lt, 1e-6);
  float sLo = Lt * dashToBond(clamp((along - R) / L2s, 0.0, 1.0), wA, wB);
  float sHi = Lt * dashToBond(clamp((along + R) / L2s, 0.0, 1.0), wA, wB);
  float kLo = ceil((sLo - pat.x - 0.5 * pat.z - DASH_EPS) / pat.y), kHi = floor((sHi - pat.x + 0.5 * pat.z + DASH_EPS) / pat.y);
  if (pat.w > 0.5) { kLo = max(kLo, 0.0); kHi = min(kHi, pat.w - 1.0); }
  if (kHi - kLo > float(DASH_MAX)) return length(vec2(along - clamp(along, 0.0, L2), across));
  float d = 1e9;
  for (int q = 0; q <= DASH_MAX; q++) {
    float k = kLo + float(q);
    if (k > kHi) break;
    float c = pat.x + k * pat.y;
    float s0 = max(c - 0.5 * pat.z, 0.0), s1 = min(c + 0.5 * pat.z, Lt);
    if (s1 < s0 - DASH_EPS) continue;
    s0 = min(s0, s1);
    float a0 = L2 * dashToScreen(s0 / Lts, wA, wB), a1 = L2 * dashToScreen(s1 / Lts, wA, wB);
    if (shrink > 0.0) { float m = 0.5 * (a0 + a1); a0 = min(a0 + shrink, m); a1 = max(a1 - shrink, m); }
    d = min(d, length(vec2(along - clamp(along, a0, a1), across)));
  }
  return d;
}
`;
