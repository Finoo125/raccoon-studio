import type { TransitionKind } from '@/types/movie'

/**
 * The compositor's fragment shader. Every transition mirrors `lib/video-edit/xfade-ref.ts` (itself ffmpeg's
 * `vf_xfade.c`) line for line; change the two together. Coordinates are output pixels with the origin top-left, the
 * same integer pixel indices ffmpeg loops over, and `uProgress` keeps ffmpeg's convention: 1 = all A, 0 = all B.
 */

export const KIND_INDEX: Record<TransitionKind, number> = {
  fade: 0, fadeblack: 1, fadewhite: 2, wipeleft: 3, slideleft: 4, zoomin: 5, circleopen: 6, hblur: 7,
}

export const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform highp sampler3D uLutA; // the clip's colour table (spec §4.1), trilinear like ffmpeg's lut3d/haldclut
uniform highp sampler3D uLutB;
uniform bool uHasLutA;
uniform bool uHasLutB;
uniform float uLutSizeA;
uniform float uLutSizeB;
uniform float uSplit;    // Before/After: output x left of which colour tables are skipped; -1 = off
uniform sampler2D uPA;   // a layer's finished picture from its grade passes (grade-pass.ts), at its box size
uniform sampler2D uPB;
uniform bool uHasPA;
uniform bool uHasPB;
uniform float uGrainA;   // 0..1: the Photo Editor's grain, ±24·g, new every frame
uniform float uGrainB;
uniform float uFrameNo;
uniform vec4 uBoxA;      // picture size and offset in output pixels: dw, dh, ox, oy
uniform vec4 uBoxB;
uniform bool uHasA;
uniform bool uHasB;
uniform int uTurnA;      // clockwise quarter turns from the stored frame to the picture (the file's own and the user's)
uniform int uTurnB;
uniform vec4 uCropA;     // a hand crop as fractions of the turned picture: x, y, w, h (0, 0, 1, 1 = all of it)
uniform vec4 uCropB;
uniform bool uMirrorA;   // left-right, after the turn
uniform bool uMirrorB;
uniform int uKind;       // -1 = no transition (A only)
uniform float uProgress; // ffmpeg's: 1 = all A, 0 = all B
uniform vec2 uSize;      // output frame in output pixels
uniform float uScale;    // canvas pixels per output pixel (Half preview = 0.5)
uniform float uCanvasH;
uniform mat3 uColorFix;  // YUV matrix correction for untagged video (identity unless measured otherwise)
out vec4 outColor;

const float BLACK = -16.0 / 219.0;
const float WHITE = 239.0 / 219.0;

vec3 ffmix(vec3 a, vec3 b, float m) { return a * m + b * (1.0 - m); }
float ffmix1(float a, float b, float m) { return a * m + b * (1.0 - m); }

// The table's grid point for colour c sits at the centre of texel c·(N−1), as in .cube / Hald order. Only the
// picture is graded, never the bars around it (the export grades before its pad).
vec3 graded(vec3 c, vec4 box, highp sampler3D lut, bool hasLut, float n, vec2 px) {
  vec2 uv = (px - box.zw) / box.xy;
  if (!hasLut || px.x < uSplit || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return c;
  return texture(lut, (clamp(c, 0.0, 1.0) * (n - 1.0) + 0.5) / n).rgb;
}

vec3 layerAt(sampler2D t, vec4 box, bool has, int turn, vec4 crop, bool mirror, vec2 px) {
  if (!has) return vec3(0.0);
  vec2 uv = (px - box.zw) / box.xy;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  // uv is in what shows: its crop of the mirrored, turned picture. Undo the crop and the mirror, then find the same
  // point in the stored frame (turned clockwise by 90° x turn to get here).
  uv = crop.xy + uv * crop.zw;
  if (mirror) uv.x = 1.0 - uv.x;
  if (turn == 1) uv = vec2(uv.y, 1.0 - uv.x);
  else if (turn == 2) uv = vec2(1.0 - uv.x, 1.0 - uv.y);
  else if (turn == 3) uv = vec2(1.0 - uv.y, uv.x);
  return uColorFix * texture(t, uv).rgb;
}
float hash(vec2 p, float f) { return fract(sin(dot(vec3(floor(p), f), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

// A layer at output pixel p: its finished picture when it has grade passes, else the frame through its table; grain
// last. Left of the Before/After split it is the plain frame.
vec3 shade(sampler2D raw, sampler2D proc, bool hasP, vec4 box, bool has, int turn, vec4 crop, bool mirror, highp sampler3D lut, bool hasLut, float n, float grain, vec2 p) {
  vec2 uv = (p - box.zw) / box.xy;
  bool inPic = has && uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0;
  bool after = p.x >= uSplit;
  vec3 c;
  if (inPic && after && hasP) c = texelFetch(proc, clamp(ivec2(floor((p - box.zw) * uScale)), ivec2(0), textureSize(proc, 0) - 1), 0).rgb;
  else c = graded(layerAt(raw, box, has, turn, crop, mirror, p), box, lut, hasLut && has, n, p);
  if (inPic && after && grain > 0.0) c = clamp(c + (hash(p * uScale, uFrameNo) - 0.5) * (48.0 / 255.0) * grain, 0.0, 1.0);
  return c;
}
// Pixel (x, y) by its integer index, sampled at its centre.
vec3 A(float x, float y) { return shade(uA, uPA, uHasPA, uBoxA, uHasA, uTurnA, uCropA, uMirrorA, uLutA, uHasLutA, uLutSizeA, uGrainA, vec2(x + 0.5, y + 0.5)); }
vec3 B(float x, float y) { return shade(uB, uPB, uHasPB, uBoxB, uHasB, uTurnB, uCropB, uMirrorB, uLutB, uHasLutB, uLutSizeB, uGrainB, vec2(x + 0.5, y + 0.5)); }

// ffmpeg's hblur box: the mean of [x, min(x + size, W)); approximated with 32 linear taps.
vec3 boxRow(bool useA, float x, float y, float size, float w) {
  float len = min(size, w - x);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 32; i++) {
    float sx = x - 0.5 + (float(i) + 0.5) * len / 32.0;
    sum += useA ? A(sx, y) : B(sx, y);
  }
  return sum / 32.0;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uCanvasH - gl_FragCoord.y) / uScale;
  float x = floor(p.x);
  float y = floor(p.y);
  float W = uSize.x;
  float H = uSize.y;
  float prog = uProgress;
  vec3 c;
  if (uKind < 0) {
    c = A(x, y);
  } else if (uKind == 0) {
    c = ffmix(A(x, y), B(x, y), prog);
  } else if (uKind == 1 || uKind == 2) {
    float bg = uKind == 1 ? BLACK : WHITE;
    float m0 = smoothstep(0.8, 1.0, prog);
    float m1 = smoothstep(0.2, 1.0, prog);
    c = ffmix(ffmix(A(x, y), vec3(bg), m0), ffmix(vec3(bg), B(x, y), m1), prog);
  } else if (uKind == 3) {
    float z = float(int(W * prog));
    c = x > z ? B(x, y) : A(x, y);
  } else if (uKind == 4) {
    float z = float(int(-prog * W));
    float zx = z + x;
    float zz = zx < 0.0 ? zx + W : (zx >= W ? zx - W : zx);
    c = (zx >= 0.0 && zx < W) ? B(zz, y) : A(zz, y);
  } else if (uKind == 5) {
    float zf = smoothstep(0.5, 1.0, prog);
    float u = 0.5 + (x / W - 0.5) * zf;
    float v = 0.5 + (y / H - 0.5) * zf;
    vec3 zv = A(ceil(u * (W - 1.0)), ceil(v * (H - 1.0)));
    c = ffmix(zv, B(x, y), smoothstep(0.0, 0.5, prog));
  } else if (uKind == 6) {
    float hw = floor(W / 2.0);
    float hh = floor(H / 2.0);
    float z = length(vec2(hw, hh));
    float m = smoothstep(0.0, 1.0, length(vec2(x - hw, y - hh)) / z + (prog - 0.5) * 3.0);
    c = ffmix(A(x, y), B(x, y), m);
  } else {
    float p2 = prog <= 0.5 ? prog * 2.0 : (1.0 - prog) * 2.0;
    float size = 1.0 + floor(floor(W / 2.0) * p2);
    c = ffmix(boxRow(true, x, y, size, W), boxRow(false, x, y, size, W), prog);
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`
