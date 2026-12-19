import type { Spatial } from '@/lib/video-edit/spatial'

/**
 * The filters a colour table cannot hold (spec §4.1), on one layer's picture at its own size: texture and clarity,
 * the table and the vignette, sharpening — the export's order, the Photo Editor's box-blur unsharp mask. Every pass
 * writes an 8-bit texture, as each Photo Editor and ffmpeg step stores 8 bits. Texel (x, y) is picture pixel (x, y)
 * counted from the top. Grain is the final pass's (it changes every frame).
 */

const VS = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`
const HEAD = `#version 300 es
precision highp float;
out vec4 o;
`
/** The picture at its box size, sampled from the frame as the final pass would (crop, mirror, turns, colour fix). */
const PICTURE = `${HEAD}uniform sampler2D uSrc; uniform int uTurn; uniform vec2 uSize; uniform mat3 uColorFix; uniform vec4 uCrop; uniform bool uMirror;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  uv = uCrop.xy + uv * uCrop.zw;
  if (uMirror) uv.x = 1.0 - uv.x;
  if (uTurn == 1) uv = vec2(uv.y, 1.0 - uv.x);
  else if (uTurn == 2) uv = vec2(1.0 - uv.x, 1.0 - uv.y);
  else if (uTurn == 3) uv = vec2(1.0 - uv.y, uv.x);
  o = vec4(clamp(uColorFix * texture(uSrc, uv).rgb, 0.0, 1.0), 1.0);
}`
/** One direction of the box blur, edges clamped (the Photo Editor's `boxBlur`, ffmpeg's `avgblur`). */
const BLUR = `${HEAD}uniform sampler2D uSrc; uniform int uR; uniform ivec2 uDir;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(uSrc, 0) - 1;
  vec3 s = vec3(0.0);
  for (int i = -uR; i <= uR; i++) s += texelFetch(uSrc, clamp(p + i * uDir, ivec2(0), last), 0).rgb;
  o = vec4(s / float(2 * uR + 1), 1.0);
}`
/** o + a·(o − blur), clamped: the unsharp mask (a negative amount softens). */
const COMBINE = `${HEAD}uniform sampler2D uSrc; uniform sampler2D uBlur; uniform float uA;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(uSrc, p, 0).rgb;
  o = vec4(clamp(c + uA * (c - texelFetch(uBlur, p, 0).rgb), 0.0, 1.0), 1.0);
}`
/**
 * The colour table (trilinear, as lut3d/haldclut) and the Photo Editor's vignette `1 − v·d²`, centred on the part of the
 * picture that shows (a fill picture's crop: the export grades the cropped frame).
 */
const POINT = `${HEAD}uniform sampler2D uSrc; uniform highp sampler3D uLut; uniform bool uHasLut; uniform float uN; uniform float uVig;
uniform vec2 uVigCtr; uniform float uVigR;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(uSrc, p, 0).rgb;
  if (uHasLut) c = texture(uLut, (c * (uN - 1.0) + 0.5) / uN).rgb;
  if (uVig != 0.0) {
    float d = length(vec2(p) - uVigCtr) / max(uVigR, 1.0);
    c = clamp(c * (1.0 - uVig * d * d), 0.0, 1.0);
  }
  o = vec4(c, 1.0);
}`

/** Filters that need the passes (grain alone does not). */
export const needsPasses = (s: Spatial): boolean => s.texture.a !== 0 || s.clarity.a !== 0 || s.sharpen.a !== 0 || s.vignette !== 0

export interface GradePass {
  /**
   * Run the layer in `slot` (its frame bound on texture unit `slot`, its table on unit 2 + slot) and return the
   * finished picture: `size` is the picture box in canvas pixels, `scale` canvas pixels per output pixel.
   */
  run(slot: 0 | 1, o: {
    turns: number; colorFix: Float32Array; lutSize: number | null; spatial: Spatial; size: { w: number; h: number }; scale: number
    /** A hand crop as fractions of the turned picture (x, y, w, h), and the left-right mirror (spec §4.5). */
    crop: [number, number, number, number]; mirror: boolean
    /** The part of the picture inside the frame, in output pixels from its top left (a fill picture's crop); all of it when absent. */
    visible?: { x: number; y: number; w: number; h: number }
  }): WebGLTexture
  dispose(): void
}

export function createGradePass(gl: WebGL2RenderingContext, compile: (type: number, src: string) => WebGLShader): GradePass {
  const program = (fs: string) => {
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(p, 0, 'aPos')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Preview shader: ${gl.getProgramInfoLog(p)}`)
    return { p, u: (n: string) => gl.getUniformLocation(p, n) }
  }
  const P = { picture: program(PICTURE), blur: program(BLUR), combine: program(COMBINE), point: program(POINT) }

  // Three 8-bit targets per slot, remade when the picture's size changes; the passes rotate through them.
  const slots = [0, 1].map(() => ({ w: 0, h: 0, tex: [] as WebGLTexture[], fbo: [] as WebGLFramebuffer[] }))
  const ensure = (slot: 0 | 1, w: number, h: number) => {
    const s = slots[slot]
    if (s.w === w && s.h === h && s.tex.length) return s
    s.tex.forEach((t) => gl.deleteTexture(t))
    s.fbo.forEach((f) => gl.deleteFramebuffer(f))
    s.tex = []
    s.fbo = []
    // On unit 6, the passes' own: the frames sit on units 0 and 1, and binding here would replace one.
    gl.activeTexture(gl.TEXTURE6)
    for (let i = 0; i < 3; i++) {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
        gl.texParameteri(gl.TEXTURE_2D, k, v)
      }
      const f = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      s.tex.push(t)
      s.fbo.push(f)
    }
    s.w = w
    s.h = h
    return s
  }
  /** Bind inputs on units 6 and 7 (the final pass owns 0–5). */
  const input = (unit: 6 | 7, t: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t) }

  return {
    run(slot, o) {
      const w = Math.max(1, Math.round(o.size.w))
      const h = Math.max(1, Math.round(o.size.h))
      const s = ensure(slot, w, h)
      gl.viewport(0, 0, w, h)
      const draw = (target: number) => { gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo[target]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4) }
      let cur = 0
      const others = () => [0, 1, 2].filter((i) => i !== cur)

      gl.useProgram(P.picture.p)
      gl.uniform1i(P.picture.u('uSrc'), slot)
      gl.uniform1i(P.picture.u('uTurn'), o.turns)
      gl.uniform4f(P.picture.u('uCrop'), ...o.crop)
      gl.uniform1i(P.picture.u('uMirror'), o.mirror ? 1 : 0)
      gl.uniform2f(P.picture.u('uSize'), w, h)
      gl.uniformMatrix3fv(P.picture.u('uColorFix'), false, o.colorFix)
      draw(cur)

      const unsharp = (r0: number, a: number) => {
        if (!a) return
        const r = Math.max(1, Math.round(r0 * o.scale))
        const [t1, t2] = others()
        gl.useProgram(P.blur.p)
        gl.uniform1i(P.blur.u('uSrc'), 6)
        gl.uniform1i(P.blur.u('uR'), r)
        input(6, s.tex[cur]); gl.uniform2i(P.blur.u('uDir'), 1, 0); draw(t1)
        input(6, s.tex[t1]); gl.uniform2i(P.blur.u('uDir'), 0, 1); draw(t2)
        gl.useProgram(P.combine.p)
        gl.uniform1i(P.combine.u('uSrc'), 6)
        gl.uniform1i(P.combine.u('uBlur'), 7)
        gl.uniform1f(P.combine.u('uA'), a)
        input(6, s.tex[cur]); input(7, s.tex[t2]); draw(t1)
        cur = t1
      }
      unsharp(o.spatial.texture.r, o.spatial.texture.a)
      unsharp(o.spatial.clarity.r, o.spatial.clarity.a)
      if (o.lutSize || o.spatial.vignette) {
        const [t1] = others()
        gl.useProgram(P.point.p)
        gl.uniform1i(P.point.u('uSrc'), 6)
        gl.uniform1i(P.point.u('uLut'), 2 + slot)
        gl.uniform1i(P.point.u('uHasLut'), o.lutSize ? 1 : 0)
        gl.uniform1f(P.point.u('uN'), o.lutSize ?? 2)
        gl.uniform1f(P.point.u('uVig'), o.spatial.vignette)
        // Texel y counts from the top, as `visible` does.
        const v = o.visible ? { x: o.visible.x * o.scale, y: o.visible.y * o.scale, w: o.visible.w * o.scale, h: o.visible.h * o.scale } : { x: 0, y: 0, w, h }
        const half = [(v.w - 1) / 2, (v.h - 1) / 2]
        gl.uniform2f(P.point.u('uVigCtr'), v.x + half[0], v.y + half[1])
        gl.uniform1f(P.point.u('uVigR'), Math.hypot(half[0], half[1]))
        input(6, s.tex[cur]); draw(t1)
        cur = t1
      }
      unsharp(o.spatial.sharpen.r, o.spatial.sharpen.a)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return s.tex[cur]
    },
    dispose() {
      for (const s of slots) { s.tex.forEach((t) => gl.deleteTexture(t)); s.fbo.forEach((f) => gl.deleteFramebuffer(f)) }
      for (const x of Object.values(P)) gl.deleteProgram(x.p)
    },
  }
}
