import { describe, expect, test } from 'vitest'
import { DEFAULT_TITLE, TITLE_SAFE, titleLayout } from './title'

// A fake font: every letter is 0.6 of the size wide.
const measure = (text: string, px: number) => text.length * px * 0.6

describe('a title placed by hand, with a box behind (part 7)', () => {
  const spec = { ...DEFAULT_TITLE, text: 'THE LAST ROOFTOP' }

  test("at puts the text block's top-left at that fraction of the frame", () => {
    const L = titleLayout({ ...spec, at: { x: 0.25, y: 0.5 } }, 1920, 1080, measure)
    expect(L.block.x).toBeCloseTo(0.25 * 1920, 6)
    expect(L.block.y).toBeCloseTo(0.5 * 1080, 6)
    expect(L.box.x % 2).toBe(0)
    expect(L.box.y % 2).toBe(0)
  })

  test('a block dragged past the edge stays inside the frame, also after a shape change', () => {
    for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
      const L = titleLayout({ ...spec, at: { x: 0.97, y: 0.98 } }, w, h, measure)
      expect(L.block.x + L.block.w).toBeLessThanOrEqual(w + 1e-6)
      expect(L.block.y + L.block.h).toBeLessThanOrEqual(h + 1e-6)
      expect(L.block.x).toBeGreaterThanOrEqual(0)
    }
  })

  test("a box behind is inside the title's picture (it grows it where the edge reaches less far)", () => {
    // No edge: the picture's margin (2 px + a quarter of the size) is less than the box's third.
    const bare = { ...spec, edge: 'none' as const }
    const plain = titleLayout(bare, 1920, 1080, measure)
    const boxed = titleLayout({ ...bare, box: { color: '#000000', opacity: 0.6 } }, 1920, 1080, measure)
    expect(boxed.box.w).toBeGreaterThan(plain.box.w)
    expect(boxed.box.x).toBeLessThanOrEqual(boxed.block.x - boxed.boxPad)
    expect(boxed.box.y + boxed.box.h).toBeGreaterThanOrEqual(boxed.block.y + boxed.block.h + boxed.boxPad - 1)
  })
})

describe('titleLayout', () => {
  test('the default title sits bottom-left inside the title-safe area', () => {
    const L = titleLayout({ ...DEFAULT_TITLE, text: 'THE LAST ROOFTOP' }, 1920, 1080, measure)
    expect(L.px).toBeCloseTo(0.09 * 1080, 6)
    expect(L.align).toBe('left')
    expect(L.x).toBeCloseTo(1920 * TITLE_SAFE, 6)
    expect(L.y + L.lineHeight).toBeCloseTo(1080 * (1 - TITLE_SAFE), 6)
    expect(L.box.x).toBeGreaterThanOrEqual(0)
    expect(L.box.y + L.box.h).toBeLessThanOrEqual(1080)
  })

  test('a title too wide for the safe width shrinks to fit it (a 9:16 project)', () => {
    const text = 'A'.repeat(60)
    const L = titleLayout({ ...DEFAULT_TITLE, text }, 1080, 1920, measure)
    expect(L.px).toBeLessThan(0.09 * 1920)
    expect(measure(text, L.px)).toBeCloseTo(1080 * (1 - 2 * TITLE_SAFE), 6)
  })

  test('middle centres the block; lines stack', () => {
    const L = titleLayout({ ...DEFAULT_TITLE, text: 'ONE\nTWO', place: 'middle' }, 1920, 1080, measure)
    expect(L.lines).toEqual(['ONE', 'TWO'])
    expect(L.align).toBe('center')
    expect(L.x).toBe(960)
    expect(L.y + L.lineHeight).toBeCloseTo(540, 6)
    expect(Math.abs(L.box.x + L.box.w / 2 - 960)).toBeLessThanOrEqual(1) // the box's corner snaps to even pixels
  })

  test('the box is whole pixels inside the frame', () => {
    const L = titleLayout({ ...DEFAULT_TITLE, place: 'top-right' }, 1280, 720, measure)
    for (const v of Object.values(L.box)) expect(Number.isInteger(v)).toBe(true)
    expect(L.box.x + L.box.w).toBeLessThanOrEqual(1280)
    expect(L.box.y).toBeGreaterThanOrEqual(0)
  })
})

describe('the title box (final review #7)', () => {
  test('room for an italic letter leaning past its advance, whatever the edge', () => {
    const L = titleLayout({ ...DEFAULT_TITLE, text: 'ROOFTOP', edge: 'none' }, 1920, 1080, measure)
    expect(L.box.x + L.box.w).toBeGreaterThanOrEqual(L.x + measure('ROOFTOP', L.px) + 0.2 * L.px)
    expect(L.box.y).toBeLessThanOrEqual(L.y - 0.2 * L.px)
  })

  test('a title with many lines shrinks to the safe height too', () => {
    const L = titleLayout({ ...DEFAULT_TITLE, text: Array.from({ length: 12 }, () => 'LINE').join('\n'), place: 'top-left' }, 1920, 1080, measure)
    expect(L.lineHeight * 12).toBeLessThanOrEqual(1080 * (1 - 2 * TITLE_SAFE) + 1e-6)
    expect(L.y).toBeGreaterThanOrEqual(1080 * TITLE_SAFE - 1e-6)
  })
})

describe('the box lands where ffmpeg puts it', () => {
  test("its corner is on even pixels: overlay on 4:2:0 video rounds x and y down to even", () => {
    for (const place of ['top-left', 'middle', 'bottom-right', 'bottom-left'] as const) {
      for (const [w, h] of [[1280, 720], [1080, 1920], [1920, 1080]]) {
        const L = titleLayout({ ...DEFAULT_TITLE, text: 'THE LAST ROOFTOP', place }, w, h, measure)
        expect([L.box.x % 2, L.box.y % 2]).toEqual([0, 0])
      }
    }
  })
})
