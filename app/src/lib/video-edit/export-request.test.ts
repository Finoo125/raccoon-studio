import { describe, expect, test } from 'vitest'
import { finishMaxSec, parseExportRequest } from './export-request'

const ok = { presetId: 'project', height: 1080, fps: 24, format: 'mp4', quality: 72, download: false }

describe('the titles limit (part 6)', () => {
  const png = (bytes: number) => `iVBORw0KGgo${'A'.repeat(Math.ceil((bytes * 4) / 3) - 11)}`
  test('it counts the text sent, so the request stays under the 10 MB a proxy lets through', () => {
    // 7.6 MB of PNG is ~10.1 million characters of base64: past the 10 MB cut although under the old 8 MB byte cap.
    const titles = [0, 1].map((i) => ({ clipId: `t${i}`, x: 0, y: 0, png: png(3_800_000) }))
    expect(parseExportRequest({ ...ok, titles }, '16:9')).toEqual({ error: 'The titles are too big to export' })
    const fits = [0, 1].map((i) => ({ clipId: `t${i}`, x: 0, y: 0, png: png(3_300_000) }))
    expect('request' in parseExportRequest({ ...ok, titles: fits }, '16:9')).toBe(true)
  })
})

describe('parseExportRequest', () => {
  test('a valid request passes through', () => {
    expect(parseExportRequest(ok, '16:9')).toEqual({ request: ok })
  })

  test('unknown values are refused', () => {
    for (const bad of [{ height: 999 }, { fps: 60 }, { format: 'avi' }, { presetId: 'x' }, { quality: 'high' }, { quality: 101 }]) {
      expect('error' in parseExportRequest({ ...ok, ...bad }, '16:9')).toBe(true)
    }
    expect('error' in parseExportRequest(null, '16:9')).toBe(true)
  })

  test('a preset of another shape asks to switch the project first', () => {
    expect(parseExportRequest({ ...ok, presetId: 'reels' }, '16:9')).toEqual({ error: 'Switch the project to 9:16 first' })
    expect(parseExportRequest({ ...ok, presetId: 'reels' }, '9:16')).toEqual({ request: { ...ok, presetId: 'reels' } })
  })
})

describe('titles in the request', () => {
  const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes)]).toString('base64')
  const t = (extra = {}) => ({ clipId: 'T', x: 10, y: 20, png: png(100), ...extra })

  test('titles pass through', () => {
    const r = parseExportRequest({ ...ok, titles: [t()] }, '16:9')
    expect('request' in r && r.request.titles).toEqual([t()])
  })

  test('too many, too big, not a PNG or badly placed titles are refused', () => {
    for (const titles of [Array.from({ length: 65 }, (_, i) => t({ clipId: `T${i}` })), [t({ png: png(5_000_000) })],
      [t({ png: Buffer.from('hello').toString('base64') })], [t({ x: 'a' })], 'x']) {
      expect('error' in parseExportRequest({ ...ok, titles }, '16:9')).toBe(true)
    }
  })
})

describe('finishing (part 5)', () => {
  test('36 fps (Smoother motion) and the finishing switches pass for an MP4', () => {
    const fin = { upscale: true, sharpen: true, grain: false }
    expect(parseExportRequest({ ...ok, fps: 36, finish: fin }, '16:9')).toEqual({ request: { ...ok, fps: 36, finish: fin } })
  })
  test('Smoother motion and Upscale only make MP4s; Upscale is not for 4K', () => {
    expect(parseExportRequest({ ...ok, fps: 36, format: 'webm' }, '16:9')).toEqual({ error: 'Smoother motion and Upscale make MP4 files' })
    expect(parseExportRequest({ ...ok, format: 'gif', finish: { upscale: true, sharpen: false, grain: false } }, '16:9')).toEqual({ error: 'Smoother motion and Upscale make MP4 files' })
    expect(parseExportRequest({ ...ok, height: 2160, finish: { upscale: true, sharpen: false, grain: false } }, '16:9')).toEqual({ error: 'Upscale is for 720p and 1080p' })
    expect('error' in parseExportRequest({ ...ok, finish: { upscale: 'yes' } }, '16:9')).toBe(true)
  })
})

describe('how much ComfyUI finishes at once (part 7: the length of a chunk)', () => {
  const p1080 = { width: 1920, height: 1080 }
  const p720 = { width: 1280, height: 720 }
  test('Smoother motion holds every frame in and out, and the copy that drops its overlap: about 6 s at 1080p, 15 s at 720p', () => {
    expect(finishMaxSec(p1080, 24, { rife: true, upscale: false })).toBe(6)
    expect(finishMaxSec(p720, 24, { rife: true, upscale: false })).toBe(15)
  })
  test('Upscale holds its 1.5x frames too', () => {
    expect(finishMaxSec(p1080, 24, { rife: false, upscale: true })).toBe(8)
  })
  test('Sharpen and Film grain each hold another copy of the finished frames (review)', () => {
    expect(finishMaxSec(p1080, 24, { rife: false, upscale: true, sharpen: true, grain: true })).toBe(3)
  })
  test('a 30 fps pass holds 30 frames a second (review: the chunk was sized for 24)', () => {
    expect(finishMaxSec(p1080, 30, { rife: false, upscale: true })).toBe(6)
  })
})

describe('a chunk is never shorter than a second (part 7 review)', () => {
  test('4K with Smoother motion, Sharpen and Film grain still finishes in 1 s chunks', () => {
    expect(finishMaxSec({ width: 3840, height: 2160 }, 24, { rife: true, upscale: false, sharpen: true, grain: true })).toBe(1)
  })
})
