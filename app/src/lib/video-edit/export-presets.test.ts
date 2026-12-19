import { describe, expect, test } from 'vitest'
import { EXPORT_EXT, EXPORT_PRESETS, crfFor, exportSize, listedInGallery } from './export-presets'
import { VIDEO_RE } from '@/lib/gallery/scanner'

describe('export presets', () => {
  test('the presets and their labels', () => {
    expect(EXPORT_PRESETS.map((p) => [p.id, p.label])).toEqual([
      ['project', 'As the project'], ['youtube', 'YouTube'], ['reels', 'Reels / TikTok'],
      ['square', 'Square post'], ['gif', 'GIF'], ['keep', 'Keep editing'],
    ])
    expect(EXPORT_PRESETS.find((p) => p.id === 'reels')!.shape).toBe('9:16')
    expect(EXPORT_PRESETS.find((p) => p.id === 'project')!.shape).toBeNull()
    expect(EXPORT_PRESETS.find((p) => p.id === 'keep')!.format).toBe('prores')
  })

  test('exportSize gives even sizes for every shape', () => {
    expect(exportSize('16:9', 1080)).toEqual({ width: 1920, height: 1080 })
    expect(exportSize('9:16', 1080)).toEqual({ width: 1080, height: 1920 })
    expect(exportSize('1:1', 720)).toEqual({ width: 720, height: 720 })
    expect(exportSize('4:5', 1080)).toEqual({ width: 1080, height: 1350 })
    expect(exportSize('16:9', 2160)).toEqual({ width: 3840, height: 2160 })
    for (const s of ['16:9', '9:16', '1:1', '4:5'] as const) for (const h of [720, 1080, 2160] as const) {
      const { width, height } = exportSize(s, h)
      expect(width % 2 + height % 2).toBe(0)
    }
  })

  test('crfFor maps the slider ends', () => {
    expect(crfFor(100)).toBe(16)
    expect(crfFor(0)).toBe(30)
    expect(crfFor(50)).toBe(23)
  })

  test('the dialog says "in the Gallery" only for file types the Gallery lists (review I8)', () => {
    for (const f of ['mp4', 'webm', 'prores', 'gif'] as const) expect(listedInGallery(f), f).toBe(VIDEO_RE.test(`x.${EXPORT_EXT[f]}`))
  })
})
