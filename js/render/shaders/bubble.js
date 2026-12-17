import { MAX_CLIP } from "./mesh.js";

export const BUBBLE_DATA = /* glsl */ `
uniform highp sampler2D uCells;  // texel 0 (centre, r), 1 (atom, walls, empty, whole), 2 + 2m (u, a), 3 + 2m (row, rho, a, -)
uniform int uCellRows;
const int CELL_MAX_WALLS = 64;    // walls per cell (render/cells.js maxWalls: more = a whole ball)
const int CELL_MAX_ROWS = 4096;   // cells looped over per pixel (bubble glass: at most 400 objects)
vec4 cellT(int row, int k) { return texelFetch(uCells, ivec2(k, row), 0); }
vec4 cellBall(int row) { vec4 a = cellT(row, 0); return vec4((uView * vec4(a.xyz, 1.0)).xyz, a.w); }
int cellWalls(int row) { return clamp(int(cellT(row, 1).y + 0.5), 0, CELL_MAX_WALLS); }
int cellAtom(int row) { return int(cellT(row, 1).x + 0.5); }
vec4 cellPlane(int row, int m, vec3 C) {
  vec4 p = cellT(row, 2 + 2 * m);
  vec3 u = mat3(uView) * p.xyz;
  return vec4(u, dot(u, C) + p.w);
}
vec4 cellWall(int row, int m) { return cellT(row, 3 + 2 * m); }
float cellCircleDist(int row, int m, vec3 C, vec3 p) {
  vec4 pl = cellPlane(row, m, C), ex = cellWall(row, m);
  vec3 v = p - (C + ex.z * pl.xyz);
  float hh = dot(v, pl.xyz), q = length(v - hh * pl.xyz) - ex.y;
  return sqrt(hh * hh + q * q);
}
float cellCrease(int row, vec3 C, int nf, vec3 p) {
  float e = 1e9;
  for (int m = 0; m < CELL_MAX_WALLS; m++) {
    if (m >= nf) break;
    e = min(e, cellCircleDist(row, m, C, p));
  }
  return e;
}
float cellWallEdge(int row, int face, int nf, vec3 C, vec4 pl, vec4 ex, vec3 p) {
  float e = ex.y - length(p - (C + ex.z * pl.xyz));
  for (int m = 0; m < CELL_MAX_WALLS; m++) {
    if (m >= nf) break;
    if (m == face) continue;
    vec4 q = cellPlane(row, m, C);
    float cs = dot(q.xyz, pl.xyz), sn = sqrt(max(1.0 - cs * cs, 1e-6));
    e = min(e, (q.w - dot(q.xyz, p)) / sn);
  }
  return e;
}
`;

export const BUBBLE_GLASS = /* glsl */ `
uniform int uCellRow;            // the cell drawn
uniform vec4 uFilm;              // wall film reflectance, its tint, crease line width (logical px), border width (Å)
uniform vec4 uBorder;            // Plateau borders seen through: darkening, bright core; crease darkening; -
const int BUBBLE_STEPS = 24;     // most cells walked per pixel

bool bubbleReject(vec3 p) {
  float best = 1e9;
  for (int k = 0; k < CELL_MAX_ROWS; k++) {
    if (k >= uCellRows) break;
    vec4 B = cellBall(k);
    best = min(best, length(p - B.xyz) - B.w);
    if (best < 0.05) return false;
  }
  return best < uGlassL.w + 0.1;
}
float tubeDark(float e) { return 1.0 - smoothstep(0.5, 1.0, e); }

vec3 bubbleGlass(vec3 ro, vec3 rdIn, vec3 C, float r, float ta, float tb, vec3 P, vec3 N, vec3 V, out vec3 Tv, out vec4 S) {
  float lr = length(rdIn);
  vec3 rd = rdIn / lr;
  int i0 = uCellRow, nf = cellWalls(i0);
  float tin = ta * lr, tout = tb * lr;
  bool wallIn = false, miss = false;
  for (int m = 0; m < CELL_MAX_WALLS; m++) {
    if (m >= nf) break;
    vec4 pl = cellPlane(i0, m, C);
    float dn = dot(pl.xyz, rd), s = pl.w - dot(pl.xyz, ro);
    if (abs(dn) < 1e-9) { if (s < 0.0) miss = true; continue; }
    float t = s / dn;
    if (dn > 0.0) tout = min(tout, t);
    else if (t > tin) { tin = t; wallIn = true; }
  }
  if (miss || tin >= tout || wallIn) discard;
  vec2 fc = gl_FragCoord.xy;
  float jit = glassNoise(fc), rpx = r / pixelWorld(C.z) * uPxRatio;
  float ior = uGlassL.y, tint = uGlassP.x, wB = uFilm.w;
  vec3 d = refract(rd, N, 1.0 / ior), o = P, T = vec3(1.0), add = vec3(0.0), Nq = -N, logA = vec3(0.0);
  float X = 0.0, Bt = 1.0, eMin = 1e3;
  vec3 coreT = vec3(0.0), coreCol = vec3(1.0);
  int cell = i0;
  float bgDark = 1.0 - 0.5 * uGlassX.x;
  bool exact = uGlassL.x > 0.5;
  vec3 dX = rd;
  if (exact) { vec3 oB, NB; float pB; glassBallExit(P, N, rd, C, r, oB, dX, pB, NB); }
  bool reIn = false;
  for (int s = 0; s < BUBBLE_STEPS; s++) {
    vec4 Bc = cellBall(cell), Ic = cellT(cell, 1);
    vec3 Cc = Bc.xyz;
    float rc = Bc.w;
    int nc = clamp(int(Ic.y + 0.5), 0, CELL_MAX_WALLS);
    vec3 col = cell == i0 ? vColor.rgb : atomColor(int(Ic.x + 0.5)).rgb;
    vec3 oc = o - Cc;
    float bb = dot(oc, d), cc = dot(oc, oc) - rc * rc;
    float tw = -bb + sqrt(max(bb * bb - cc, 0.0));
    int face = -1;
    for (int m = 0; m < CELL_MAX_WALLS; m++) {
      if (m >= nc) break;
      vec4 pl = cellPlane(cell, m, Cc);
      float dn = dot(pl.xyz, d);
      if (dn > 1e-7) { float t = (pl.w - dot(pl.xyz, o)) / dn; if (t < tw) { tw = t; face = m; } }
    }
    tw = max(tw, 0.0);
    logA += log(max(col, vec3(0.08))) * (tw / (2.0 * rc));
    X += tw / (2.0 * rc);
    o += tw * d;
    if (face < 0) {
      float e = cellCrease(cell, Cc, nc, o) / wB;
      Bt *= 1.0 - uBorder.x * tubeDark(e);
      if (e < eMin) { eMin = e; coreT = T; coreCol = col; }
      Nq = normalize(o - Cc);
      if (!exact || reIn) break;
      float tRe = 1e9;
      int qRe = -1;
      for (int q = 0; q < CELL_MAX_ROWS; q++) {
        if (q >= uCellRows) break;
        vec4 Bq = cellBall(q);
        vec3 oq = o - Bq.xyz;
        float bq = dot(oq, dX), cq = dot(oq, oq) - Bq.w * Bq.w, dq = bq * bq - cq;
        if (dq > 0.0) { float t = -bq - sqrt(dq); if (t > 1e-3 && t < tRe) { tRe = t; qRe = q; } }
      }
      if (qRe < 0) break;
      reIn = true;
      vec4 Bq = cellBall(qRe);
      vec3 Pq = o + tRe * dX, Nr = normalize(Pq - Bq.xyz), vq = dX;
      vec3 oB, NB;
      float pB;
      glassBallExit(Pq, Nr, vq, Bq.xyz, Bq.w, oB, dX, pB, NB);
      d = refract(vq, Nr, 1.0 / ior);
      o = Pq;
      cell = qRe;
      continue;
    }
    vec4 pl = cellPlane(cell, face, Cc), ex = cellWall(cell, face);
    int k = int(ex.x + 0.5);
    float ci = abs(dot(d, pl.xyz));
    float Fw = uFilm.x * (0.15 + 0.85 * pow(1.0 - ci, 4.0));
    vec3 Rw = reflect(d, dot(d, pl.xyz) > 0.0 ? -pl.xyz : pl.xyz);
    vec3 colK = atomColor(cellAtom(k)).rgb;
    add += T * Fw * matEnv(Rw, 0.3, 0.85, 1.0, 0.60, 0.40) * bgDark;
    T *= (1.0 - Fw) * mix(vec3(1.0), 0.5 * (col + colK), uFilm.y);
    float e = cellWallEdge(cell, face, nc, Cc, pl, ex, o) / wB;
    Bt *= 1.0 - uBorder.x * tubeDark(e);
    if (e < eMin) { eMin = e; coreT = T; coreCol = mix(vec3(1.0), 0.5 * (col + colK), 0.3); }
    cell = k;
  }
  float bpx = 2.0 / max(fwidth(eMin), 1e-3);
  float fade = 1.0 - 0.6 * smoothstep(8.0, 24.0, bpx);
  T *= mix(1.0, Bt, fade);
  add += coreT * uBorder.y * (1.0 - smoothstep(0.0, 0.35, eMin)) * smoothstep(3.0, 5.0, bpx) * coreCol * bgDark;
  vec3 Tabs = exp(tint * logA * min(1.0, 1.0 / max(X, 1e-4)));
  add *= Tabs; T *= Tabs;
  vec4 S0 = texelFetch(uGlassBg, ivec2(fc), 0);
  if (exact) S = glassSee(o, dX, jit, uGlassP.y * 0.35 * rpx);   // from where the walk leaves the union
  else S = glassMagnify(P, N, ta, lr, r, rpx, S0, jit);       // the cheaper lens (moving, many objects)
  vec3 col = glassSurfaceA(vColor.rgb, N, V, Nq, true, clamp(X, 0.0, 1.0), T, S, Tv);
  col += Tv * add / max(T, vec3(1e-3));
  float e = cellCrease(i0, C, nf, P), fw = max(fwidth(e), 1e-6);
  float lw = max(uFilm.z * uPxRatio, wB / fw);
  float ln = uBorder.z * clamp(0.5 * lw - e / fw + 0.5, 0.0, 1.0);
  col = mix(col, 0.35 * vColor.rgb * (uAmbient + uDiffuse * max(dot(N, uLightDir), 0.0)), ln);
  Tv *= 1.0 - ln;
  return col;
}
`;

export const BUBBLE_VDW = /* glsl */ `
uniform vec4 uVdwLook;           // strength (the opacity slider), border width (Å), crease line width (logical px), -
float vdwViewZ(float d) {
  float n = 2.0 * d - 1.0;
  return uOrtho == 1 ? (n - uProj[3][2]) / uProj[2][2] : -uProj[3][2] / (n + uProj[2][2]);
}
float vdwLine(float e, float w, float aa) { return clamp((0.5 * w - e) / aa + 0.5, 0.0, 1.0); }
vec4 vdwOver(vec4 front, vec4 back) { return front + (1.0 - front.a) * back; }
vec4 vdwPremul(vec3 c, float a) { return vec4(c * a, a); }

void bubbleVdw(vec3 ro, vec3 rdIn) {
  vec3 rd = normalize(rdIn);
  vec3 C = vC.xyz;
  float r = vC.w;
  vec3 oc = ro - C;
  float b = dot(oc, rd), rho = sqrt(max(dot(oc, oc) - b * b, 0.0));
  float aaC = pixelWorld(C.z) / max(uPxRatio, 1e-3);    // Å per target pixel at the centre
  if (rho > r + 0.5 * aaC) discard;
  float cov = clamp((r - rho) / aaC + 0.5, 0.0, 1.0);    // antialiased silhouette
  float hq = sqrt(max(r * r - rho * rho, 0.0));
  float tin = -b - hq, tout = -b + hq;
  int kin = -1, kout = -1;                                 // -1 sphere, m wall, 100 + k clip plane, -2 eye, -3 opaque
  int row = vCell, nf = cellWalls(row);
  bool miss = false;
  for (int m = 0; m < CELL_MAX_WALLS; m++) {
    if (m >= nf) break;
    vec4 pl = cellPlane(row, m, C);
    float dn = dot(pl.xyz, rd), s = pl.w - dot(pl.xyz, ro);
    if (abs(dn) < 1e-9) { if (s < 0.0) miss = true; continue; }
    float t = s / dn;
    if (dn > 0.0) { if (t < tout) { tout = t; kout = m; } }
    else if (t > tin) { tin = t; kin = m; }
  }
  for (int k = 0; k < ${MAX_CLIP}; k++) {
    if (k >= uClipN) break;
    vec4 q = uClip[k];
    float s0 = dot(ro, q.xyz) + q.w, dn = dot(rd, q.xyz);
    if (abs(dn) < 1e-9) { if (s0 < 0.0) miss = true; continue; }
    float t = -s0 / dn;
    if (dn > 0.0) { if (t > tin) { tin = t; kin = 100 + k; } }
    else if (t < tout) { tout = t; kout = 100 + k; }
  }
  if (miss) discard;
  if (uOrtho == 0 && tin < uNear) { tin = uNear; kin = -2; }
  float dO = texelFetch(uOpaqueDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (dO < 1.0) {
    float tO = (vdwViewZ(dO) - ro.z) / rd.z;
    if (tO < tout) { tout = tO; kout = -3; }
  }
  if (tin >= tout) discard;
  float K = uVdwLook.x, wB = uVdwLook.y;
  vec3 base = vColor.rgb, L = uLightDir;
  vec3 pIn = ro + tin * rd, pOut = ro + tout * rd;
  gl_FragDepth = windowDepth(pIn);
  vec4 back = vec4(0.0);
  float aaO = pixelWorld(pOut.z) / max(uPxRatio, 1e-3);
  if (kout == -1) {
    vec3 Nb = (pOut - C) / r;
    float rim = pow(1.0 - abs(dot(Nb, rd)), 2.8);
    float a = min(0.9, K * 0.4 * mix(0.22, 2.2, rim));
    back = vdwPremul(base * (uAmbient + uDiffuse * max(dot(-Nb, L), 0.0)), a);
    float ln = min(0.9, 1.2 * K) * vdwLine(cellCrease(row, C, nf, pOut), max(wB, uVdwLook.z * pixelWorld(pOut.z)), aaO);
    back = vdwOver(vdwPremul(0.3 * base, ln), back);
  } else if (kout >= 100) {
    vec3 n = uClip[kout - 100].xyz;
    float a = min(0.9, K * 0.5);
    back = vdwPremul(base * (uAmbient + uDiffuse * abs(dot(n, L))), a);
    float ln = min(0.9, 2.0 * K) * vdwLine(r - length(pOut - C), max(wB, uVdwLook.z * pixelWorld(pOut.z)), aaO);
    back = vdwOver(vdwPremul(0.3 * base, ln), back);
  } else if (kout >= 0) {
    vec4 pl = cellPlane(row, kout, C), ex = cellWall(row, kout);
    vec3 colK = atomColor(cellAtom(int(ex.x + 0.5))).rgb;
    vec3 mid = 0.5 * (base + colK);
    float ci = abs(dot(rd, pl.xyz));
    float a = min(0.9, K * (0.10 + 0.9 * pow(1.0 - ci, 4.0)));
    back = vdwPremul(mix(mid, vec3(1.0), 0.45) * (uAmbient + uDiffuse * abs(dot(pl.xyz, L))), a);
    float e = cellWallEdge(row, kout, nf, C, pl, ex, pOut);
    float ln = min(0.85, 1.6 * K) * vdwLine(abs(e), max(wB, uVdwLook.z * pixelWorld(pOut.z)), aaO);
    back = vdwOver(vdwPremul(0.25 * mid, ln), back);
  }
  float seg = (tout - tin) / (2.0 * r);
  float aT = 1.0 - exp(-K * 0.5 * seg);
  vec4 body = vdwPremul(base * (uAmbient + 0.5 * uDiffuse), aT);
  vec4 front = vec4(0.0);
  vec3 hl = vec3(0.0);
  float aaI = pixelWorld(pIn.z) / max(uPxRatio, 1e-3);
  if (kin == -1) {
    vec3 N = (pIn - C) / r, V = -rd;
    float ndv = clamp(dot(N, V), 0.0, 1.0), rim = pow(1.0 - ndv, 2.8);
    float a = min(0.92, K * mix(0.22, 2.2, rim));
    vec3 c = base * (uAmbient + uDiffuse * max(dot(N, L), 0.0));
    c *= mix(0.12, 1.0, smoothstep(0.126, 0.18, ndv));   // the dark contour at the silhouette
    front = vdwPremul(c, a);
    float ln = min(0.9, 2.0 * K) * vdwLine(cellCrease(row, C, nf, pIn), max(wB, uVdwLook.z * pixelWorld(pIn.z)), aaI);
    front = vdwOver(vdwPremul(0.3 * base, ln), front);
    vec3 H = normalize(L + V), L2 = normalize(vec3(-0.55, -0.45, 0.70));
    float sp = 0.45 * pow(max(dot(N, H), 0.0), 60.0) + 0.12 * pow(max(dot(N, normalize(L2 + V)), 0.0), 36.0);
    hl = vec3(min(1.0, 2.0 * K) * sp * (1.0 - ln));
  } else if (kin >= 100) {
    vec3 n = uClip[kin - 100].xyz;
    float a = min(0.9, K * 0.5);
    front = vdwPremul(base * (uAmbient + uDiffuse * abs(dot(n, L))), a);
    float ln = min(0.9, 2.0 * K) * vdwLine(r - length(pIn - C), max(wB, uVdwLook.z * pixelWorld(pIn.z)), aaI);
    front = vdwOver(vdwPremul(0.3 * base, ln), front);
  }
  vec4 res = vdwOver(front, vdwOver(body, back));
  float fg = fogAmount(pIn.z);
  if (res.a > 0.0) res.rgb = fogCue(res.rgb / res.a, pIn.z) * res.a;
  res.rgb += hl * (1.0 - fg);
  res.a = max(res.a, max(res.r, max(res.g, res.b)));
  res.rgb = min(res.rgb, vec3(res.a));
  oColor = res * cov * gFogKeep;
}
`;
