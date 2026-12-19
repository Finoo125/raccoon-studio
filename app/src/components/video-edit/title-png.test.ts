import { afterEach, describe, expect, test, vi } from 'vitest'
import type { RenderPlan } from '@/lib/video-edit/plan'
import { DEFAULT_TITLE } from '@/lib/video-edit/title'
import { drawTitle, titlePngs } from './title-png'

/** A stand-in for the DOM: fonts that load, canvases that draw, everything recorded in order. */
function fakeDom() {
  const events: string[] = []
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, lineJoin: '', textAlign: '', textBaseline: '',
    shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    measureText: (t: string) => ({ width: t.length * 10 }),
    fillText: (t: string) => events.push(`fill:${t}:${ctx.font}`),
    strokeText: () => events.push('stroke'),
    save: () => {}, restore: () => {}, translate: () => {}, clearRect: () => {},
  }
  const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,iVBORw0KGgoXYZ' }
  vi.stubGlobal('document', {
    documentElement: {},
    fonts: { load: async (f: string) => { await Promise.resolve(); events.push(`load:${f}`) } },
    createElement: () => canvas,
  })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (v: string) => (v === '--font-display' ? "'Chakra', 'Chakra Fallback'" : '') }))
  return events
}

const plan = { width: 1920, height: 1080, fps: 24, titles: [{ clipId: 'T', spec: { ...DEFAULT_TITLE, text: 'ROOFTOP' }, startFrame: 0, frames: 24, fadeInFrames: 0, fadeOutFrames: 0 }] } as unknown as RenderPlan

describe('titlePngs', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('waits for the title fonts before drawing a letter (a title never exports in a fallback font)', async () => {
    const events = fakeDom()
    const out = await titlePngs(plan, 1920, 1080)
    const load = events.findIndex((e) => e.startsWith('load:'))
    const fill = events.findIndex((e) => e.startsWith('fill:'))
    expect(load).toBeGreaterThanOrEqual(0)
    expect(load).toBeLessThan(fill)
    expect(events[load]).toContain("'Chakra', 'Chakra Fallback'")
    expect(events[fill]).toBe("fill:ROOFTOP:italic 700 97.2px 'Chakra', 'Chakra Fallback'")
    expect(out).toEqual([{ clipId: 'T', x: expect.any(Number), y: expect.any(Number), png: 'iVBORw0KGgoXYZ' }])
  })

  test('no titles: nothing drawn, nothing loaded', async () => {
    const events = fakeDom()
    expect(await titlePngs({ ...plan, titles: [] }, 1920, 1080)).toEqual([])
    expect(events).toEqual([])
  })
})

describe('drawTitle with a box (part 7 review: no test drew the box behind the text)', () => {
  afterEach(() => vi.unstubAllGlobals())

  test("the box is drawn first, without the letters' shadow, then the letters on it", () => {
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
    vi.stubGlobal('document', { documentElement: {} })
    const events: string[] = []
    const ctx = {
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, lineJoin: '', textAlign: '', textBaseline: '', globalAlpha: 1,
      shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
      measureText: (t: string) => ({ width: t.length * 10 }),
      fillRect: () => events.push(`box:${ctx.fillStyle}:${ctx.globalAlpha}:shadow=${ctx.shadowColor}`),
      fillText: (t: string) => events.push(`text:${t}`),
      strokeText: () => events.push('stroke'),
      save: () => {}, restore: () => {}, translate: () => {},
    }
    drawTitle(ctx as unknown as CanvasRenderingContext2D, { ...DEFAULT_TITLE, text: 'ROOFTOP', edge: 'shadow', box: { color: '#112233', opacity: 0.5 } }, 1920, 1080)
    expect(events).toEqual(['box:#112233:0.5:shadow=', 'text:ROOFTOP'])
  })
})
