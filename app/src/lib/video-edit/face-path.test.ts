import { describe, expect, test } from 'vitest'
import { boxesFromGray, facePath, facePart, faceRate, faceUncovered } from './face-path'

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

  test('two people at opposite sides: the box stays on one, the biggest, never on the middle between them (B-37)', () => {
    const w = 120, h = 40, gray = new Uint8Array(w * h * 4)
    const face = (f: number, x0: number, size: number) => {
      for (let y = 5; y < 5 + size; y++) for (let x = x0; x < x0 + size; x++) gray[f * w * h + y * w + x] = 255
    }
    face(0, 8, 18); face(0, 92, 20)
    face(1, 8, 21); face(1, 92, 20) // the other one a little bigger for a moment: the box does not jump to it
    face(2, 92, 20)
    face(3, 8, 30); face(3, 94, 12) // far bigger now: that one
    const centres = boxesFromGray(gray, w, h, 4).map((b) => Math.round(((b!.x0 + b!.x1) / 2) * w))
    expect(centres).toEqual([102, 102, 102, 23])
  })

  test('a path read at fewer frames a second keeps a point about six times a second', () => {
    expect(facePath(Array.from({ length: 61 }, () => box(0.3, 0.4)), 6)).toHaveLength(61)
    expect(facePath(Array.from({ length: 61 }, () => box(0.3, 0.4)), 24)).toHaveLength(16)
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

describe('how much of a clip a face is looked for in (B-55)', () => {
  test('a short file whole; of a long one the part in the film and 5 s around it', () => {
    expect(facePart(20, 4, 8)).toEqual({ fromSec: 0, toSec: 20 })
    expect(facePart(600, 100, 110)).toEqual({ fromSec: 95, toSec: 115 })
    expect(facePart(600, 2, 599)).toEqual({ fromSec: 0, toSec: 600 })
    for (const bad of [undefined, NaN, '5', -1]) expect(facePart(600, bad, 110)).toEqual({ fromSec: 0, toSec: 600 })
    expect(facePart(600, 110, 100)).toEqual({ fromSec: 0, toSec: 600 })
  })

  test('every frame up to a minute, then fewer a second, never under 6', () => {
    expect(faceRate(60, 24)).toBe(24)
    expect(faceRate(120, 24)).toBe(12)
    expect(faceRate(600, 24)).toBe(6)
  })

  test('a long clip trimmed past its face path needs a new one', () => {
    const path = [{ atSec: 95, x: 0.5, y: 0.5 }, { atSec: 115, x: 0.5, y: 0.5 }]
    const c = (inSec: number, outSec: number) => ({ id: 'c', assetId: 'a', startSec: 0, inSec, outSec, volume: 1, frame: { mode: 'fill' as const, followFace: { path } } })
    expect(faceUncovered(c(100, 110), 600)).toBe(false)
    expect(faceUncovered(c(90, 110), 600)).toBe(true)
    expect(faceUncovered(c(100, 130), 600)).toBe(true)
    expect(faceUncovered(c(90, 130), 20)).toBe(false) // a short file's path is the whole file
    expect(faceUncovered({ ...c(90, 110), frame: { mode: 'fill', followFace: {} } }, 600)).toBe(false) // still being found
  })
})
