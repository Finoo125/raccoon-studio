import { describe, expect, test } from 'vitest'
import { bakeTable, defaultGrade } from './grade'
import { parseCube, sampleCube } from './cube'

/** A size-2 cube from a per-node function, red fastest. */
const cube2 = (f: (r: number, g: number, b: number) => [number, number, number], head = '') => {
  const rows: string[] = []
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) rows.push(f(r, g, b).join(' '))
  return `${head}LUT_3D_SIZE 2\n${rows.join('\n')}\n`
}
const identity = cube2((r, g, b) => [r, g, b])
const invert = cube2((r, g, b) => [1 - r, 1 - g, 1 - b])

describe('imported .cube LUTs', () => {
  test('parses a 2³ cube with comments, blank lines and CRLF', () => {
    const text = `# made by a camera\r\nTITLE "Kodak"\r\n\r\n${identity.replace(/\n/g, '\r\n')}`
    const lut = parseCube(text)
    expect(lut.size).toBe(2)
    expect(sampleCube(lut, 255, 0, 255)).toEqual([255, 0, 255])
    expect(sampleCube(lut, 128, 64, 0).map(Math.round)).toEqual([128, 64, 0])
  })

  test('honours DOMAIN_MIN/MAX', () => {
    const lut = parseCube(cube2((r, g, b) => [r, g, b], 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 0.5 0.5 0.5\n'))
    expect(sampleCube(lut, 64, 0, 0)[0]).toBeCloseTo(255 * (64 / 255 / 0.5), 0)
    expect(sampleCube(lut, 200, 0, 0)[0]).toBe(255)
  })

  test('LUT_3D_INPUT_RANGE 0 2 scales the input', () => {
    const lut = parseCube(cube2((r, g, b) => [r, g, b], 'LUT_3D_INPUT_RANGE 0 2\n'))
    // 255 is half way through 0..2, so the identity gives back half of it.
    expect(sampleCube(lut, 255, 0, 0)[0]).toBeCloseTo(127.5, 0)
  })

  test('a 1D shaper plus a 3D table applies the shaper first', () => {
    // The shaper squares nothing but doubles the input (clipped by the 3D domain); the 3D table inverts.
    const text = `LUT_1D_SIZE 2\nLUT_1D_INPUT_RANGE 0 1\nLUT_3D_SIZE 2\n0 0 0\n2 2 2\n${cube2((r, g, b) => [1 - r, 1 - g, 1 - b]).replace('LUT_3D_SIZE 2\n', '')}`
    const lut = parseCube(text)
    expect(sampleCube(lut, 64, 0, 0)[0]).toBeCloseTo(255 - 128, 0)
    expect(sampleCube(lut, 200, 0, 0)[0]).toBe(0)
  })

  test('a 1D-only cube becomes a per-channel table', () => {
    const lut = parseCube('LUT_1D_SIZE 2\n0 0 1\n1 1 0\n')
    expect(sampleCube(lut, 255, 0, 64).map(Math.round)).toEqual([255, 0, 191])
  })

  test('refuses a file with too few lines', () => {
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1\n')).toThrow('This .cube file is cut short')
    expect(() => parseCube('hello')).toThrow('This is not a .cube LUT')
  })

  test('an identity cube at strength 1 changes nothing', () => {
    const g = { ...defaultGrade(), look: { id: 'vivid', intensity: 1 } }
    const withLut = bakeTable({ ...g, lut: { file: 'id.cube', name: 'id', strength: 1 } }, 9, parseCube(identity))
    expect(Array.from(withLut)).toEqual(Array.from(bakeTable(g, 9, null)))
  })

  test('a LUT at strength 0.5 lands half way', () => {
    const t = bakeTable({ ...defaultGrade(), lut: { file: 'inv.cube', name: 'inv', strength: 0.5 } }, 3, parseCube(invert))
    expect(new Set(t)).toEqual(new Set([128]))
  })
})
