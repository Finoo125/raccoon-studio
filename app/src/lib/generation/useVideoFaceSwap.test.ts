import { afterEach, describe, expect, it, vi } from 'vitest'
import { swapCapabilities } from './useVideoFaceSwap'

const mockFetch = (body: unknown, ok = true) =>
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })))

afterEach(() => vi.unstubAllGlobals())

describe('swapCapabilities', () => {
  it('reads models and occluders off the file node', async () => {
    mockFetch({ RaccoonVideoFaceSwapFile: { input: { required: { occlusion: [['off', 'xseg_1.onnx']] }, optional: { swap_model: [['alphaface_256.onnx']] } } } })
    expect(await swapCapabilities('RaccoonVideoFaceSwapFile')).toEqual({ available: true, swapModels: ['alphaface_256.onnx'], occluders: ['xseg_1.onnx'], restorers: null })
  })

  it('reads the installed restorers, and none installed apart from a node that has no restore input yet', async () => {
    const node = (optional: Record<string, unknown>) => ({ RaccoonVideoFaceSwapFile: { input: { required: { occlusion: [['off']] }, optional } } })
    mockFetch(node({ swap_model: [['a.onnx']], restore: [['off', 'GPEN-BFR-1024.onnx'], { default: 'off' }] }))
    expect((await swapCapabilities('RaccoonVideoFaceSwapFile')).restorers).toEqual(['GPEN-BFR-1024.onnx'])
    mockFetch(node({ swap_model: [['a.onnx']], restore: [['off'], { default: 'off' }] }))
    expect((await swapCapabilities('RaccoonVideoFaceSwapFile')).restorers).toEqual([])
  })

  it('reports a node ComfyUI does not list as unavailable', async () => {
    mockFetch({})
    expect(await swapCapabilities('RaccoonVideoFaceSwapFile')).toEqual({ available: false, swapModels: [], occluders: [], restorers: null })
  })
})
