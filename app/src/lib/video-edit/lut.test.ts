import { describe, expect, test } from 'vitest'
import { applyEdit } from '@/lib/photo-edit/pipeline'
import { defaultEditState, type EditState } from '@/lib/photo-edit/types'
import { bakeCube } from './lut'

/** The cube's entries in file order (red fastest), as 0..1 triples. */
function entries(cube: string): number[][] {
  return cube.split('\n').filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l)).map((l) => l.split(' ').map(Number))
}

describe('bakeCube', () => {
  test('cube header', () => {
    const cube = bakeCube(defaultEditState(), 33)
    expect(cube).toContain('LUT_3D_SIZE 33\n')
    expect(cube).toContain('DOMAIN_MIN 0 0 0\n')
    expect(cube).toContain('DOMAIN_MAX 1 1 1\n')
    expect(entries(cube)).toHaveLength(33 ** 3)
  })

  test('identity state bakes an identity cube', () => {
    const N = 17
    const e = entries(bakeCube(defaultEditState(), N))
    e.forEach(([r, g, b], i) => {
      const c = [i % N, Math.floor(i / N) % N, Math.floor(i / (N * N))].map((k) => k / (N - 1))
      // The Photo Editor works on 8-bit values (a grid point is rounded to one of 256 steps); the file keeps 6 decimals.
      expect(Math.abs(r - c[0])).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
      expect(Math.abs(g - c[1])).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
      expect(Math.abs(b - c[2])).toBeLessThanOrEqual(0.5 / 255 + 1e-6)
    })
  })

  test('bake matches the Photo Editor pipeline on grid points', () => {
    const N = 9
    const state: EditState = { ...defaultEditState(), filter: { id: 'vivid', intensity: 1 } }
    const e = entries(bakeCube(state, N))
    const data = new Uint8ClampedArray(N ** 3 * 4)
    for (let i = 0; i < N ** 3; i++) {
      data[i * 4] = Math.round(((i % N) / (N - 1)) * 255)
      data[i * 4 + 1] = Math.round(((Math.floor(i / N) % N) / (N - 1)) * 255)
      data[i * 4 + 2] = Math.round((Math.floor(i / (N * N)) / (N - 1)) * 255)
      data[i * 4 + 3] = 255
    }
    applyEdit({ data, width: N ** 3, height: 1 }, state)
    let maxDiff = 0
    e.forEach(([r, g, b], i) => {
      maxDiff = Math.max(maxDiff, Math.abs(r * 255 - data[i * 4]), Math.abs(g * 255 - data[i * 4 + 1]), Math.abs(b * 255 - data[i * 4 + 2]))
    })
    expect(maxDiff).toBeLessThanOrEqual(1)
  })

  test('spatial settings never reach the cube', () => {
    const plain = bakeCube(defaultEditState(), 9)
    const spatial = bakeCube({ ...defaultEditState(), adjustments: { ...defaultEditState().adjustments, vignette: -60, grain: 50, sharpness: 80, clarity: 40, texture: 40, dehaze: 40 } }, 9)
    expect(spatial).toBe(plain)
  })
})
