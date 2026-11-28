import { describe, expect, it } from 'vitest'
import { beforeBox, fitView, pan, wheelFactor, zoomAt, zoomCentered } from './canvas-view'

describe('canvas view', () => {
  it('fits a huge picture inside the stage, centred', () => {
    const v = fitView({ w: 4000, h: 6000 }, { w: 800, h: 700 })
    expect(v.scale).toBeCloseTo((700 - 48) / 6000)
    expect(v.x).toBeCloseTo((800 - 4000 * v.scale) / 2)
    expect(v.y).toBeCloseTo(24)
  })
  it('never fits above 100%', () => expect(fitView({ w: 300, h: 200 }, { w: 1000, h: 900 }).scale).toBe(1))
  it('keeps the point under the cursor fixed', () => {
    const v = zoomAt({ scale: 1, x: 100, y: 50 }, 2, { x: 300, y: 250 })
    expect(v).toEqual({ scale: 2, x: -100, y: -150 })
  })
  it('clamps zoom to 10–800%', () => {
    expect(zoomAt({ scale: 6, x: 0, y: 0 }, 2, { x: 0, y: 0 }).scale).toBe(8)
    expect(zoomAt({ scale: 0.12, x: 0, y: 0 }, 0.5, { x: 0, y: 0 }).scale).toBe(0.1)
  })
  it('one wheel event zooms at most 2x either way', () => {
    expect(wheelFactor(-5000)).toBe(2)
    expect(wheelFactor(5000)).toBe(0.5)
    expect(wheelFactor(0)).toBe(1)
  })
  it('zooms the buttons about the stage centre', () => {
    expect(zoomCentered({ scale: 1, x: 0, y: 0 }, 2, { w: 400, h: 200 })).toEqual({ scale: 2, x: -200, y: -100 })
  })
  it('pans by the drag', () => expect(pan({ scale: 1, x: 5, y: 5 }, 10, -5)).toEqual({ scale: 1, x: 15, y: 0 }))
  it('Fit goes below 10% when the stage is small, and zooming from there never jumps up', () => {
    const v = fitView({ w: 4000, h: 6000 }, { w: 800, h: 526 })
    expect(6000 * v.scale).toBeLessThanOrEqual(526 - 48 + 1e-9)
    expect(v.scale).toBeLessThan(0.1)
    expect(zoomAt(v, 0.5, { x: 0, y: 0 }).scale).toBeCloseTo(v.scale)
    expect(zoomAt(v, 1.25, { x: 0, y: 0 }).scale).toBeCloseTo(v.scale * 1.25)
  })
})

// 3b final review #2: Before / After of an Expand or New shape step shows picture 1 where it sits in the result.
describe('beforeBox', () => {
  it('places picture 1 inside the bordered result, as fractions of it', () => {
    const expand = beforeBox({ left: 144, top: 208, right: 144, bottom: 208 }, { w: 575, h: 840 })
    expect(expand.left).toBeCloseTo(144 / 863); expect(expand.width).toBeCloseTo(575 / 863)
    expect(expand.top).toBeCloseTo(208 / 1256); expect(expand.height).toBeCloseTo(840 / 1256)
    expect(beforeBox({ left: 456, top: 0, right: 464, bottom: 0 }, { w: 575, h: 840 })).toEqual({ left: 456 / 1495, top: 0, width: 575 / 1495, height: 1 })
  })
})
