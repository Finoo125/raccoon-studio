import { describe, expect, test } from 'vitest'
import type { MovieProject } from '@/types/movie'
import { SCOPE_COLS, VECTOR_N, downsample, scopeBox, scopeData } from './scopes'
import { buildPlan } from './plan'
import { relayoutVideo } from './timeline'

/** RGBA frame from a per-pixel colour. */
const frame = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const d = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(x, y), 255], (y * w + x) * 4)
  return d
}

describe('what the scopes read (part 6)', () => {
  /** A landscape clip A (0–2 s) then a portrait clip B (2–4 s), both fit in 1280×720. */
  const project = (turnB = 0): MovieProject => relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [
      { id: 'l', kind: 'video', source: 'gallery', path: '/l.mp4', filename: 'l.mp4', durationSec: 9, width: 1280, height: 720, hasAudio: false },
      { id: 'p', kind: 'video', source: 'gallery', path: '/p.mp4', filename: 'p.mp4', durationSec: 9, width: 720, height: 1280, hasAudio: false },
    ],
    tracks: [{ id: 'v', kind: 'video', clips: [
      { id: 'A', assetId: 'l', startSec: 0, inSec: 0, outSec: 2, volume: 1 },
      { id: 'B', assetId: 'p', startSec: 0, inSec: 0, outSec: 2, volume: 1, ...(turnB ? { frame: { mode: 'fit' as const, turn: turnB as 1 } } : {}) },
    ] }],
  })

  test('the box is the picture of the clip on screen, not of the selected one', () => {
    const plan = buildPlan(project())
    expect(scopeBox(plan, 10)).toEqual({ x: 0, y: 0, w: 1280, h: 720 })
    const b = scopeBox(plan, 60)
    expect(b.h).toBe(720)
    expect(b.w).toBeLessThan(500) // the portrait clip's pillarbox, its bars left out
  })

  test("a turned clip's box is its turned picture", () => {
    expect(scopeBox(buildPlan(project(1)), 60)).toEqual({ x: 0, y: 0, w: 1280, h: 720 })
  })
})

describe('scopes', () => {
  test('a flat grey frame lands in one waveform row', () => {
    const s = scopeData(frame(64, 36, () => [128, 128, 128]), 64, 36)
    for (let level = 0; level < 256; level++) {
      let row = 0
      for (let c = 0; c < SCOPE_COLS; c++) row += s.waveform[level * SCOPE_COLS + c]
      expect(row).toBe(level === 128 ? 64 * 36 : 0)
    }
    expect(s.parade[0][128 * SCOPE_COLS]).toBeGreaterThan(0)
  })

  test("pure red lands on the vectorscope's R target", () => {
    const s = scopeData(frame(10, 10, () => [255, 0, 0]), 10, 10)
    // BT.709: Cb = −0.1146, Cr = +0.5 → top edge, left of centre.
    expect(s.vector[0 * VECTOR_N + 49]).toBe(100)
  })

  test('clipped counts pixels with a 255 channel, crushed pixels with every channel ≤ 2', () => {
    const px: [number, number, number][] = [[255, 0, 0], [2, 2, 2], [3, 2, 2], [100, 100, 100]]
    const s = scopeData(frame(4, 1, (x) => px[x]), 4, 1)
    expect([s.clippedPct, s.crushedPct]).toEqual([25, 25])
  })

  test('the scopes read only the region they are given (the picture, not its bars)', () => {
    // 10×4 frame: black bars in columns 0–1 and 8–9, grey picture between.
    const f = frame(10, 4, (x) => (x < 2 || x > 7 ? [0, 0, 0] : [128, 128, 128]))
    const all = downsample(f, 10, 4)
    expect(scopeData(all.data, all.w, all.h).crushedPct).toBe(40)
    const pic = downsample(f, 10, 4, 320, { x: 2, y: 0, w: 6, h: 4 })
    expect([pic.w, pic.h]).toEqual([6, 4])
    expect(scopeData(pic.data, pic.w, pic.h).crushedPct).toBe(0)
  })

  test('a flat 9:16 frame fills one vectorscope bin without wrapping (270×480 = 129,600 pixels)', () => {
    const d = downsample(frame(540, 960, () => [90, 120, 200]), 540, 960)
    const s = scopeData(d.data, d.w, d.h)
    expect(Math.max(...s.vector)).toBe(d.w * d.h)
    expect(d.w * d.h).toBeGreaterThan(65535)
  })

  test('it is cheap at the size the Colour workspace reads (logged)', () => {
    const f = frame(320, 180, (x, y) => [(x * 3) % 256, (y * 5) % 256, (x + y) % 256])
    const times: number[] = []
    for (let i = 0; i < 20; i++) { const t = performance.now(); scopeData(f, 320, 180); times.push(performance.now() - t) }
    times.sort((a, b) => a - b)
    console.log(`[scopes] 320×180 median ${times[10].toFixed(2)} ms`)
    expect(times[10]).toBeLessThan(50)
  })
})
