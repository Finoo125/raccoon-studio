import type { TransitionKind } from '@/types/movie'
import type { FrameBox } from '@/lib/video-edit/frame-box'
import type { Spatial } from '@/lib/video-edit/spatial'
import { FRAGMENT_SHADER, KIND_INDEX, VERTEX_SHADER } from './transitions'
import { createGradePass, needsPasses } from './grade-pass'
import { createTitlePass, type TitleLayer } from './title-pass'

/**
 * One WebGL2 canvas that draws a frame of the render plan: one clip, or two clips mid-transition. Pictures are placed
 * with ffmpeg's rounding (`frameBox`) and transitions use ffmpeg's formulas (`transitions.ts`), so the preview lands on
 * the export's pixels.
 */

/**
 * `box` is where the picture lands (`pictureBox`); `turns` turns the stored frame clockwise to the picture (the file's
 * own turn and the user's), `mirror` flips it left-right after that, `crop` is the hand crop of the result as fractions
 * (absent = all of it). `lut` is the clip's colour table (RGB bytes, red fastest), read with the GPU's trilinear filter
 * as the export's `lut3d`/`haldclut` do.
 */
export interface DrawLayer {
  frame: TexImageSource; turns?: number; box: FrameBox; mirror?: boolean; crop?: [number, number, number, number] | null
  lut?: { key: string; size: number; data: Uint8Array } | null
  /** Texture, clarity, sharpening, vignette, grain (`grade-pass.ts`); absent or all zero for an ungraded clip. */
  spatial?: Spatial | null
}
export interface Output { width: number; height: number }

const IDENTITY = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])

/**
 * The export delivers 4:2:0 (D10, part 7): BT.709 chroma averaged over 2×2 blocks of the frame, then interpolated back
 * between block centres; luma stays the pixel's own. Without it, colour edges previewed sharper than any export: a
 * strong sharpened grade 32.7 dB, red letters on a blue box 27.9 dB.
 */
const CHROMA420_VS = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`
const CHROMA420 = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uSrc;
const vec3 K = vec3(0.2126, 0.7152, 0.0722);
vec2 chroma(vec3 c) { float y = dot(c, K); return vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748); }
vec2 block(ivec2 b, ivec2 last) {
  vec3 s = vec3(0.0);
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) s += texelFetch(uSrc, clamp(b * 2 + ivec2(i, j), ivec2(0), last), 0).rgb;
  return chroma(s / 4.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(uSrc, 0) - 1, lastB = last / 2;
  vec3 c = texelFetch(uSrc, p, 0).rgb;
  vec2 q = (vec2(p) + 0.5) / 2.0 - 0.5;
  ivec2 q0 = ivec2(floor(q));
  vec2 f = q - vec2(q0);
  vec2 a = block(clamp(q0, ivec2(0), lastB), last), b = block(clamp(q0 + ivec2(1, 0), ivec2(0), lastB), last);
  vec2 d = block(clamp(q0 + ivec2(0, 1), ivec2(0), lastB), last), e = block(clamp(q0 + ivec2(1, 1), ivec2(0), lastB), last);
  vec2 cc = mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
  float y = dot(c, K);
  float r = y + 1.5748 * cc.y, bl = y + 1.8556 * cc.x;
  o = vec4(clamp(vec3(r, (y - K.r * r - K.b * bl) / K.g, bl), 0.0, 1.0), 1.0);
}`

export interface Compositor {
  /** `frame` seeds the grain, which is new every frame. */
  draw(out: Output, a: DrawLayer | null, b?: DrawLayer & { kind: TransitionKind; progress: number }, frame?: number, titles?: TitleLayer[]): void
  /** The canvas as RGBA rows, top row first. */
  readPixels(): Uint8Array
  /** The canvas size in pixels: the output size times the preview scale (1 or 0.5). */
  resize(width: number, height: number): void
  /** A 3×3 matrix applied to every sampled colour (column-major), for untagged-video colour correction. */
  setColorFix(m: Float32Array | null): void
  /** Before/After: output pixels left of x (output pixels) are drawn without their colour table; null = off. */
  setSplit(x: number | null): void
  dispose(): void
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Preview shader: ${gl.getShaderInfoLog(s)}`)
  return s
}

export function createCompositor(canvas: HTMLCanvasElement): Compositor {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false })
  if (!gl) throw new Error('This browser cannot draw the preview (no WebGL2)')
  const prog = gl.createProgram()!
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER))
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER))
  gl.bindAttribLocation(prog, 0, 'aPos') // the grade passes draw the same quad through location 0
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Preview shader: ${gl.getProgramInfoLog(prog)}`)
  gl.useProgram(prog)

  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(prog, 'aPos')
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

  const textures = [gl.createTexture()!, gl.createTexture()!]
  for (const t of textures) {
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  const u = (name: string) => gl.getUniformLocation(prog, name)
  gl.uniform1i(u('uA'), 0)
  gl.uniform1i(u('uB'), 1)
  gl.uniform1i(u('uLutA'), 2)
  gl.uniform1i(u('uLutB'), 3)
  gl.uniform1i(u('uPA'), 4)
  gl.uniform1i(u('uPB'), 5)
  const passes = createGradePass(gl, (type, src) => compile(gl, type, src))
  const p420 = gl.createProgram()!
  gl.attachShader(p420, compile(gl, gl.VERTEX_SHADER, CHROMA420_VS))
  gl.attachShader(p420, compile(gl, gl.FRAGMENT_SHADER, CHROMA420))
  gl.bindAttribLocation(p420, 0, 'aPos')
  gl.linkProgram(p420)
  if (!gl.getProgramParameter(p420, gl.LINK_STATUS)) throw new Error(`Preview shader: ${gl.getProgramInfoLog(p420)}`)
  // The frame before its 4:2:0, at the canvas size; made on unit 6 (the passes' own: the frames sit on units 0 and 1).
  const whole = { w: 0, h: 0, tex: null as WebGLTexture | null, fbo: null as WebGLFramebuffer | null }
  const wholeTarget = () => {
    if (whole.tex && whole.w === canvas.width && whole.h === canvas.height) return whole.fbo
    if (whole.tex) gl.deleteTexture(whole.tex)
    if (whole.fbo) gl.deleteFramebuffer(whole.fbo)
    gl.activeTexture(gl.TEXTURE6)
    whole.tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, whole.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    }
    whole.fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, whole.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, whole.tex, 0)
    whole.w = canvas.width
    whole.h = canvas.height
    return whole.fbo
  }
  const titlePass = createTitlePass(gl, (type, src) => compile(gl, type, src))
  let colorFix: Float32Array = IDENTITY
  let split = -1

  // One colour table per layer slot, uploaded again only when its key changes.
  const luts = [gl.createTexture()!, gl.createTexture()!]
  const lutKeys: (string | null)[] = [null, null]
  for (const [i, t] of luts.entries()) {
    gl.activeTexture(gl.TEXTURE2 + i)
    gl.bindTexture(gl.TEXTURE_3D, t)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE)
  }
  const bindLut = (slot: 0 | 1, lut: DrawLayer['lut']) => {
    if (!lut || lutKeys[slot] === lut.key) return
    gl.activeTexture(gl.TEXTURE2 + slot)
    gl.bindTexture(gl.TEXTURE_3D, luts[slot])
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, lut.size, lut.size, lut.size, 0, gl.RGB, gl.UNSIGNED_BYTE, lut.data)
    lutKeys[slot] = lut.key
  }

  const upload = (unit: number, layer: DrawLayer) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, textures[unit])
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.frame)
  }
  const FULL: [number, number, number, number] = [0, 0, 1, 1]
  const box = (_out: Output, l: DrawLayer) => [l.box.dw, l.box.dh, l.box.ox, l.box.oy] as const

  return {
    draw(out, a, b, frame = 0, titles = []) {
      const scale = canvas.width / out.width
      if (a) upload(0, a)
      if (b) upload(1, b)
      bindLut(0, a?.lut)
      bindLut(1, b?.lut)
      // Texture, clarity, sharpening, vignette: each layer's own passes, at its picture size, before the final pass.
      const processed = ([a, b] as const).map((l, slot) => {
        if (!l?.spatial || !needsPasses(l.spatial)) return null
        const [dw, dh, ox, oy] = box(out, l)
        // The part inside the frame (a fill picture is cropped), in output pixels from the picture's top left.
        const vx = Math.max(0, -ox), vy = Math.max(0, -oy)
        const visible = { x: vx, y: vy, w: Math.min(dw - vx, out.width - Math.max(0, ox)), h: Math.min(dh - vy, out.height - Math.max(0, oy)) }
        return passes.run(slot as 0 | 1, {
          turns: l.turns ?? 0, colorFix, lutSize: l.lut?.size ?? null, spatial: l.spatial, size: { w: dw * scale, h: dh * scale }, scale, visible,
          crop: l.crop ?? FULL, mirror: !!l.mirror,
        })
      })
      // ponytail: 4:2:0 only at full size; at half size one canvas pixel already spans a 2×2 block of the export.
      const deliver420 = scale >= 1
      gl.bindFramebuffer(gl.FRAMEBUFFER, deliver420 ? wholeTarget() : null)
      gl.useProgram(prog)
      gl.viewport(0, 0, canvas.width, canvas.height)
      for (const [slot, t] of processed.entries()) {
        const name = slot === 0 ? 'A' : 'B'
        const l = slot === 0 ? a : b
        gl.uniform1i(u(`uHasP${name}`), t ? 1 : 0)
        gl.uniform1i(u(`uHasLut${name}`), l?.lut && !t ? 1 : 0)
        if (l?.lut) gl.uniform1f(u(`uLutSize${name}`), l.lut.size)
        gl.uniform1f(u(`uGrain${name}`), l?.spatial?.grain ?? 0)
        if (t) { gl.activeTexture(gl.TEXTURE4 + slot); gl.bindTexture(gl.TEXTURE_2D, t) }
      }
      gl.uniform1f(u('uFrameNo'), frame)
      gl.uniform2f(u('uSize'), out.width, out.height)
      gl.uniform1f(u('uScale'), scale)
      gl.uniform1f(u('uCanvasH'), canvas.height)
      gl.uniformMatrix3fv(u('uColorFix'), false, colorFix)
      gl.uniform1f(u('uSplit'), split)
      gl.uniform1i(u('uHasA'), a ? 1 : 0)
      gl.uniform1i(u('uHasB'), b ? 1 : 0)
      if (a) {
        gl.uniform4f(u('uBoxA'), ...box(out, a)); gl.uniform1i(u('uTurnA'), a.turns ?? 0)
        gl.uniform4f(u('uCropA'), ...(a.crop ?? FULL)); gl.uniform1i(u('uMirrorA'), a.mirror ? 1 : 0)
      }
      if (b) {
        gl.uniform4f(u('uBoxB'), ...box(out, b))
        gl.uniform1i(u('uTurnB'), b.turns ?? 0)
        gl.uniform4f(u('uCropB'), ...(b.crop ?? FULL)); gl.uniform1i(u('uMirrorB'), b.mirror ? 1 : 0)
        gl.uniform1i(u('uKind'), KIND_INDEX[b.kind])
        gl.uniform1f(u('uProgress'), b.progress)
      } else {
        gl.uniform1i(u('uKind'), -1)
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      titlePass.draw(titles, out)
      if (deliver420) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.useProgram(p420)
        gl.activeTexture(gl.TEXTURE6)
        gl.bindTexture(gl.TEXTURE_2D, whole.tex)
        gl.uniform1i(gl.getUniformLocation(p420, 'uSrc'), 6)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    },
    readPixels() {
      const w = canvas.width, h = canvas.height
      const raw = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw)
      const out = new Uint8Array(raw.length)
      for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4)
      return out
    },
    resize(width, height) {
      // Assigning a canvas size clears it, even the same size: every plan change (each edit) blanked the picture.
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
    },
    setColorFix(m) { colorFix = m ?? IDENTITY },
    setSplit(x) { split = x ?? -1 },
    dispose() {
      textures.forEach((t) => gl.deleteTexture(t))
      luts.forEach((t) => gl.deleteTexture(t))
      passes.dispose()
      titlePass.dispose()
      if (whole.tex) gl.deleteTexture(whole.tex)
      if (whole.fbo) gl.deleteFramebuffer(whole.fbo)
      gl.deleteProgram(p420)
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(prog)
      // Give the context back once the canvas has left the page: the browser keeps only ~16, and every Simple / Advanced
      // switch makes a new view. Not before: in development React mounts the editor twice on one canvas, and a lost
      // context cannot be drawn on again.
      setTimeout(() => { if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext() }, 0)
    },
  }
}
