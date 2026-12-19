import { describe, expect, test } from 'vitest'
import { estimateExport } from './export-estimate'

describe('estimateExport', () => {
  test('a 15 s 1080p mp4 at 72 is about 15 MB', () => {
    const { mb } = estimateExport(15, { width: 1920, height: 1080 }, 72, 'mp4')
    expect(mb).toBeGreaterThan(15 * 0.75)
    expect(mb).toBeLessThan(15 * 1.25)
  })

  test('estimate grows with size and quality', () => {
    expect(estimateExport(15, { width: 3840, height: 2160 }, 72, 'mp4').mb).toBeGreaterThan(estimateExport(15, { width: 1920, height: 1080 }, 72, 'mp4').mb)
    expect(estimateExport(15, { width: 1920, height: 1080 }, 72, 'mp4').mb).toBeGreaterThan(estimateExport(15, { width: 1280, height: 720 }, 72, 'mp4').mb)
    expect(estimateExport(15, { width: 1920, height: 1080 }, 100, 'mp4').mb).toBeGreaterThan(estimateExport(15, { width: 1920, height: 1080 }, 40, 'mp4').mb)
  })

  test('ProRes is far bigger, a GIF ignores the size setting', () => {
    expect(estimateExport(15, { width: 1920, height: 1080 }, 72, 'prores').mb).toBeGreaterThan(10 * estimateExport(15, { width: 1920, height: 1080 }, 72, 'mp4').mb)
    expect(estimateExport(3, { width: 3840, height: 2160 }, 72, 'gif').mb).toBe(estimateExport(3, { width: 1280, height: 720 }, 72, 'gif').mb)
  })
})

describe('the estimate reads the real output size, as the finishing tiles do (part 7 review)', () => {
  test('a 1:1 1080 export is 1080 x 1080: not the pixels of a 16:9 1080p', () => {
    expect(estimateExport(10, { width: 1080, height: 1080 }, 72, 'mp4', { rife: true, upscale: false }).sec).toBe(Math.round((0.13 + 1.25) * 10 * (1080 * 1080) / (1280 * 720)))
    expect(estimateExport(10, { width: 1080, height: 1080 }, 72, 'mp4').mb).toBeLessThan(estimateExport(10, { width: 1920, height: 1080 }, 72, 'mp4').mb)
  })
})

describe('how long an export takes (part 7, Results #27)', () => {
  test('a 5 s 720p export estimates about 1 s (the ffmpeg pass: 0.65 s measured)', () => {
    expect(estimateExport(5, { width: 1280, height: 720 }, 72, 'mp4').sec).toBe(1)
  })
  test('the pass scales with the pixels: 10 s at 1080p is about 3 s', () => {
    expect(estimateExport(10, { width: 1920, height: 1080 }, 72, 'mp4').sec).toBe(3)
  })
  test('Smoother motion and Upscale each add 1.25 s per second at 720p', () => {
    expect(estimateExport(5, { width: 1280, height: 720 }, 72, 'mp4', { rife: true, upscale: false }).sec).toBe(7)
    expect(estimateExport(5, { width: 1280, height: 720 }, 72, 'mp4', { rife: true, upscale: true }).sec).toBe(13)
  })
  test('a finished 20 s 720p film on the graphics card: 56 MB measured (B-42: the dialog said 9)', () => {
    const { mb } = estimateExport(20, { width: 1280, height: 720 }, 72, 'mp4', { rife: true, upscale: true, look: true, nvenc: true })
    expect(mb).toBeGreaterThan(56 * 0.75)
    expect(mb).toBeLessThan(56 * 1.25)
  })
})
