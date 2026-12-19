import { describe, expect, test } from 'vitest'
import { boxesFromGray, facePath } from './face-path'

const box = (cx: number, cy: number) => ({ x0: cx - 0.1, y0: cy - 0.1, x1: cx + 0.1, y1: cy + 0.1 })

describe('face path', () => {
  test('a still face is a still path', () => {
    const path = facePath(Array.from({ length: 48 }, () => box(0.3, 0.4)), 24)
    expect(path.length).toBeGreaterThan(10)
    for (const p of path) { expect(p.x).toBeCloseTo(0.3, 9); expect(p.y).toBeCloseTo(0.4, 9) }
    expect(path[path.length - 1].atSec).toBeCloseTo(47 / 24, 9)
  })

  test('smoothing takes the shake out', () => {
    const path = facePath(Array.from({ length: 96 }, (_, i) => box(0.5 + (i % 2 ? 0.02 : -0.02), 0.5)), 24)
    for (const p of path.slice(2, -2)) expect(Math.abs(p.x - 0.5)).toBeLessThan(0.005)
  })

  test('gaps hold the last face', () => {
    const boxes = [box(0.2, 0.5), box(0.2, 0.5), ...Array.from({ length: 30 }, () => null), box(0.2, 0.5)]
    for (const p of facePath(boxes, 24)) expect(p.x).toBeCloseTo(0.2, 9)
    const lead = [null, null, box(0.7, 0.5), box(0.7, 0.5)]
    expect(facePath(lead, 24)[0].x).toBeCloseTo(0.7, 9)
  })

  test('no face at all is an empty path', () => {
    expect(facePath([null, null, null], 24)).toEqual([])
  })

  test('boxesFromGray finds the white area', () => {
    const w = 10, h = 5, gray = new Uint8Array(w * h * 2)
    for (let y = 1; y <= 2; y++) for (let x = 3; x <= 6; x++) gray[y * w + x] = 255
    expect(boxesFromGray(gray, w, h, 2)).toEqual([{ x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.6 }, null])
  })

  test('a ponytail beside the face does not move its box (B-40)', () => {
    const w = 60, h = 40, gray = new Uint8Array(w * h)
    for (let y = 5; y < 25; y++) for (let x = 10; x < 26; x++) gray[y * w + x] = 255 // the face, 16 wide
    for (let y = 18; y < 38; y++) for (let x = 26; x < 34; x++) gray[y * w + x] = 255 // the hair, 8 wide
    const b = boxesFromGray(gray, w, h, 1)[0]!
    expect((b.x0 + b.x1) / 2).toBeCloseTo(18 / w, 1)
    expect(b.x1 * w).toBeLessThanOrEqual(27)
    expect(b.y1 * h).toBe(25)
  })
})
