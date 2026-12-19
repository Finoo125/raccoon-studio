import { describe, expect, test, vi } from 'vitest'
import { createCompositor } from './compositor'

/** A WebGL2 context that answers every call (objects for create*, true for status queries) and counts loseContext. */
function fakeGl(loseContext: () => void) {
  const ext = { loseContext }
  return new Proxy({}, {
    get: (_, k) => {
      if (k === 'getExtension') return (name: string) => (name === 'WEBGL_lose_context' ? ext : null)
      if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) return 1
      if (k === 'drawingBufferWidth' || k === 'drawingBufferHeight') return 16
      return () => ({})
    },
  })
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('the compositor (part 6)', () => {
  test('dispose loses the WebGL context once its canvas has left the page, so new editor views do not pile them up', async () => {
    const lose = vi.fn()
    const gl = fakeGl(lose)
    const canvas = { width: 16, height: 16, isConnected: false, getContext: () => gl } as unknown as HTMLCanvasElement
    createCompositor(canvas).dispose()
    await tick()
    expect(lose).toHaveBeenCalledTimes(1)
  })

  test('a canvas still on the page keeps its context (React mounts the editor twice on one canvas in development)', async () => {
    const lose = vi.fn()
    const gl = fakeGl(lose)
    const canvas = { width: 16, height: 16, isConnected: true, getContext: () => gl } as unknown as HTMLCanvasElement
    createCompositor(canvas).dispose()
    await tick()
    expect(lose).not.toHaveBeenCalled()
  })
})

/** A WebGL2 context that records which program each draw used and the framebuffer it drew into. */
function recordingGl() {
  const sources = new Map<object, string>()
  const programs = new Map<object, string[]>()
  let program: object | null = null
  let fbo: unknown = null
  const draws: { source: string; fbo: unknown }[] = []
  const gl = new Proxy({}, {
    get: (_, k) => {
      if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) return 1
      if (k === 'shaderSource') return (s: object, src: string) => { sources.set(s, src) }
      if (k === 'attachShader') return (p: object, s: object) => { programs.set(p, [...(programs.get(p) ?? []), sources.get(s) ?? '']) }
      if (k === 'useProgram') return (p: object) => { program = p }
      if (k === 'bindFramebuffer') return (_t: number, f: unknown) => { fbo = f }
      if (k === 'drawArrays') return () => { draws.push({ source: (programs.get(program!) ?? []).join('\n'), fbo }) }
      if (k === 'getExtension') return () => null
      return () => ({})
    },
  })
  return { gl, draws }
}

describe('the 4:2:0 delivery (part 7, D10)', () => {
  const drawOnce = (canvasWidth: number) => {
    const { gl, draws } = recordingGl()
    const canvas = { width: canvasWidth, height: canvasWidth, isConnected: true, getContext: () => gl } as unknown as HTMLCanvasElement
    createCompositor(canvas).draw({ width: 16, height: 16 }, null)
    return draws
  }

  test('the frame is drawn off-screen, then delivered to the canvas through 4:2:0, as the export delivers it', () => {
    const draws = drawOnce(16)
    expect(draws.at(-1)).toMatchObject({ fbo: null })
    expect(draws.at(-1)!.source).toContain('vec2 block(')
    expect(draws.at(-2)!.fbo).not.toBeNull()
  })

  test('a half-size preview skips it (one canvas pixel already spans a 2×2 block)', () => {
    const draws = drawOnce(8)
    expect(draws.at(-1)).toMatchObject({ fbo: null })
    expect(draws.at(-1)!.source).not.toContain('vec2 block(')
  })
})

describe('resizing (long-film round)', () => {
  test('resize to the size the canvas has does not touch it (assigning clears the picture)', () => {
    const sets: string[] = []
    const size = { width: 16, height: 16 }
    const canvas = {
      isConnected: true, getContext: () => fakeGl(() => {}),
      get width() { return size.width }, set width(v: number) { sets.push(`w${v}`); size.width = v },
      get height() { return size.height }, set height(v: number) { sets.push(`h${v}`); size.height = v },
    } as unknown as HTMLCanvasElement
    const c = createCompositor(canvas)
    sets.length = 0
    c.resize(16, 16)
    expect(sets).toEqual([])
    c.resize(32, 16)
    expect(sets).toEqual(['w32'])
  })
})
