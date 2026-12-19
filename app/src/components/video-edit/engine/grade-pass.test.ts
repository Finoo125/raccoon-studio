import { describe, expect, test } from 'vitest'
import { NO_SPATIAL } from '@/lib/video-edit/spatial'
import { createGradePass } from './grade-pass'

/** A WebGL2 stand-in that tracks texture units and records draws and uniforms. */
function fakeGl() {
  let unit = 0
  const bound = new Map<number, unknown>()
  const draws: { program: unknown; unit0: unknown; unit1: unknown }[] = []
  const uniforms = new Map<string, number[]>()
  let program: unknown = null
  let n = 0
  const gl: Record<string, unknown> = {
    TEXTURE0: 0x84c0, TEXTURE6: 0x84c6, TEXTURE_2D: 1, FRAMEBUFFER: 2, COLOR_ATTACHMENT0: 3, VERTEX_SHADER: 4, FRAGMENT_SHADER: 5,
    LINK_STATUS: 6, RGBA8: 7, RGBA: 8, UNSIGNED_BYTE: 9, TEXTURE_MIN_FILTER: 10, TEXTURE_MAG_FILTER: 11, NEAREST: 12,
    TEXTURE_WRAP_S: 13, TEXTURE_WRAP_T: 14, CLAMP_TO_EDGE: 15, TRIANGLE_STRIP: 16,
    createProgram: () => ({ id: n++ }), attachShader: () => {}, bindAttribLocation: () => {}, linkProgram: () => {},
    getProgramParameter: () => true, getProgramInfoLog: () => '',
    getUniformLocation: (_p: unknown, name: string) => name,
    useProgram: (p: unknown) => { program = p },
    createTexture: () => ({ tex: n++ }), deleteTexture: () => {}, createFramebuffer: () => ({ fbo: n++ }), deleteFramebuffer: () => {},
    activeTexture: (u: number) => { unit = u - 0x84c0 },
    bindTexture: (_t: number, tex: unknown) => { bound.set(unit, tex) },
    texImage2D: () => {}, texParameteri: () => {}, bindFramebuffer: () => {}, framebufferTexture2D: () => {}, viewport: () => {},
    drawArrays: () => { draws.push({ program, unit0: bound.get(0), unit1: bound.get(1) }) },
  }
  const record = (loc: string, ...v: unknown[]) => { uniforms.set(loc, (v.flat() as number[]).filter((x) => typeof x === 'number')) }
  for (const k of ['uniform1i', 'uniform1f', 'uniform2f', 'uniform2i', 'uniform4f', 'uniformMatrix3fv']) gl[k] = record
  return { gl: gl as unknown as WebGL2RenderingContext, bound, draws, uniforms, setUnit: (u: number) => { unit = u } }
}

const run = (f: ReturnType<typeof fakeGl>, slot: 0 | 1, extra: object) => {
  const pass = createGradePass(f.gl, () => ({}) as WebGLShader)
  return pass.run(slot, { turns: 0, crop: [0, 0, 1, 1], mirror: false, colorFix: new Float32Array(9), lutSize: null, spatial: { ...NO_SPATIAL, vignette: 0.3 }, size: { w: 1280, h: 1871 }, scale: 1, ...extra })
}

describe('grade pass', () => {
  test("making its textures never rebinds the frame's texture unit (the first pass would sample an empty texture)", () => {
    const f = fakeGl()
    const FRAME = { frame: 'b' }
    // The compositor uploads the frame on unit 1 and leaves unit 1 active.
    f.gl.activeTexture(f.gl.TEXTURE0 + 1)
    f.gl.bindTexture(f.gl.TEXTURE_2D, FRAME)
    run(f, 1, {})
    expect(f.draws[0].unit1).toBe(FRAME)
  })

  test('the vignette is centred on the visible part of a fill picture, as the export grades the cropped frame', () => {
    const f = fakeGl()
    // 832×1216 filled into 1280×720: the box is 1280×1871, 576 px cut off the top.
    run(f, 0, { visible: { x: 0, y: 576, w: 1280, h: 720 } })
    expect(f.uniforms.get('uVigCtr')).toEqual([639.5, 576 + 359.5])
    expect(f.uniforms.get('uVigR')![0]).toBeCloseTo(Math.hypot(639.5, 359.5), 3)
  })

  test('without a visible rectangle (fit) the whole picture is the vignette’s frame', () => {
    const f = fakeGl()
    run(f, 0, { size: { w: 1058, h: 720 } })
    expect(f.uniforms.get('uVigCtr')).toEqual([528.5, 359.5])
  })
})
