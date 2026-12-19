/**
 * Titles over the finished frame (spec §4.3): each title's picture (straight alpha, as the canvas drew it) blended at
 * its box with its fade, `out = frame·(1 − a) + title·a`, as ffmpeg's `overlay` does with the same PNG. Drawn last, so
 * readPixels, the scopes and the parity check see them. Its texture lives on unit 7 (the grade passes use 6).
 */
export interface TitleLayer {
  /** What the picture is (its look and size): uploaded again only when it changes. */
  key: string
  image: TexImageSource
  /** Where it sits, in output pixels. */
  box: { x: number; y: number; w: number; h: number }
  alpha: number
}

const UNIT = 7

const VERTEX = `#version 300 es
in vec2 aPos;
uniform vec4 uRect; // x, y, w, h in clip space (y up)
out vec2 vUv;
void main() {
  vec2 t = aPos * 0.5 + 0.5;
  vUv = vec2(t.x, 1.0 - t.y);
  gl_Position = vec4(uRect.xy + t * uRect.zw, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTitle;
uniform float uAlpha;
out vec4 outColor;
void main() {
  vec4 c = texture(uTitle, vUv);
  outColor = vec4(c.rgb, c.a * uAlpha);
}`

export function createTitlePass(gl: WebGL2RenderingContext, compile: (type: number, src: string) => WebGLShader) {
  const prog = gl.createProgram()!
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAGMENT))
  gl.bindAttribLocation(prog, 0, 'aPos')
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Preview shader: ${gl.getProgramInfoLog(prog)}`)
  const tex = gl.createTexture()!
  let loaded: string | null = null
  const u = (name: string) => gl.getUniformLocation(prog, name)

  return {
    /** Blend these titles onto the canvas, which shows an out.width × out.height frame. */
    draw(titles: TitleLayer[], out: { width: number; height: number }) {
      if (titles.length === 0) return
      gl.useProgram(prog)
      gl.uniform1i(u('uTitle'), UNIT)
      gl.activeTexture(gl.TEXTURE0 + UNIT)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      for (const t of titles) {
        if (loaded !== t.key) {
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, t.image)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
          loaded = t.key
        }
        const { x, y, w, h } = t.box
        gl.uniform4f(u('uRect'), (x / out.width) * 2 - 1, 1 - ((y + h) / out.height) * 2, (w / out.width) * 2, (h / out.height) * 2)
        gl.uniform1f(u('uAlpha'), t.alpha)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      gl.disable(gl.BLEND)
    },
    dispose() {
      gl.deleteTexture(tex)
      gl.deleteProgram(prog)
    },
  }
}
