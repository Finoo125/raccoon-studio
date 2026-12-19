import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import path from 'path'
import os from 'os'
import { NextRequest } from 'next/server'
import { spawnSync } from 'child_process'
import fs from 'fs'
import { beatsFor, cacheKey, envelopeFor, envelopeFromPcm, peaksFor, peaksFromPcm, stripFor } from './media-cache'
import { PROJECTS_DIR } from '@/lib/movies/projects'
// The routes' unlock is the Photo Editing add-on (Media Editing, sold): no private switch opens it, so the guard is passed.
vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
import { GET as peaksRoute } from '@/app/api/movies/media/peaks/route'
import { GET as stripRoute } from '@/app/api/movies/media/strip/route'

describe('peaksFromPcm', () => {
  test('peaks pick the loudest sample per bucket', () => {
    const pcm = Int16Array.from([0, 100, -32767, 5, 16384, -2, 0, 0])
    expect([...peaksFromPcm(pcm, 4)]).toEqual([1, 255, 128, 0])
  })

  test('silence gives zeros', () => {
    expect([...peaksFromPcm(new Int16Array(1000), 10)]).toEqual(new Array(10).fill(0))
  })

  test('more buckets than samples still gives the asked count', () => {
    expect(peaksFromPcm(Int16Array.from([32767]), 3)).toHaveLength(3)
  })
})

describe('envelopeFromPcm', () => {
  test('the envelope is RMS in dBFS per hop, silence at -90', () => {
    const pcm = Int16Array.from({ length: 150 }, (_v, i) => (i < 50 ? (i % 2 ? 16384 : -16384) : i < 100 ? 0 : 3277))
    expect(envelopeFromPcm(pcm, 1000, 0.05)).toEqual([-6, -90, -20])
  })
})

describe('cacheKey', () => {
  test('cache key changes with mtime, kind and size', () => {
    const k = cacheKey('/o/a.mp4', 1, 'peaks', 400)
    expect(cacheKey('/o/a.mp4', 2, 'peaks', 400)).not.toBe(k)
    expect(cacheKey('/o/a.mp4', 1, 'strip', 400)).not.toBe(k)
    expect(cacheKey('/o/a.mp4', 1, 'peaks', 401)).not.toBe(k)
    expect(cacheKey('/o/a.mp4', 1, 'peaks', 400)).toBe(k)
    expect(k).toMatch(/^[0-9a-f]{40}\.json$/)
    expect(cacheKey('/o/a.mp4', 1, 'strip', 400)).toMatch(/\.jpg$/)
  })
})

describe.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('peaksFor', () => {
  test('a sound ffmpeg can not read is an error, never silence, and is not cached (B-14)', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'peaks-')), 'not-media.txt')
    fs.writeFileSync(file, 'no sound in here')
    await expect(peaksFor(file, 10)).rejects.toThrow()
    await expect(envelopeFor(file)).rejects.toThrow()
    await expect(beatsFor(file)).rejects.toThrow()
    expect(fs.existsSync(path.join(PROJECTS_DIR, '.cache', cacheKey(file, fs.statSync(file).mtimeMs, 'peaks', 10)))).toBe(false)
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test('a clip without sound is silent, not an error (B-14)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peaks-'))
    const mute = path.join(dir, 'mute.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.5', '-pix_fmt', 'yuv420p', mute]).status).toBe(0)
    expect(await peaksFor(mute, 10)).toEqual([])
    expect(await envelopeFor(mute)).toEqual([])
    expect(await beatsFor(mute)).toEqual([])
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test('a cached file cut short is made again, not read as broken JSON for good', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peaks-'))
    const wav = path.join(dir, 'tone.wav')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=0.5', wav]).status).toBe(0)
    const cache = path.join(PROJECTS_DIR, '.cache', cacheKey(wav, fs.statSync(wav).mtimeMs, 'peaks', 10))
    fs.mkdirSync(path.dirname(cache), { recursive: true })
    fs.writeFileSync(cache, '[12,40,')
    expect(await peaksFor(wav, 10)).toHaveLength(10)
    expect(JSON.parse(fs.readFileSync(cache, 'utf8'))).toHaveLength(10)
    fs.rmSync(cache, { force: true })
    fs.rmSync(dir, { recursive: true, force: true })
  })
})

describe.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('a GIF on the timeline (part 7)', () => {
  test('its strip is its first frame (it used to fail: Option not found)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gif-strip-'))
    const gif = path.join(dir, 'rgb.gif')
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=0.5[a];color=green:s=64x64:d=0.5[b];[a][b]concat=n=2:v=1:a=0', '-r', '2', gif])
    expect(r.status, String(r.stderr)).toBe(0)
    const jpg = await stripFor(gif, 0, 4, 32)
    expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8])
    fs.rmSync(dir, { recursive: true, force: true })
  })
})

describe('media analysis routes', () => {
  beforeAll(() => {
    process.env.COMFYUI_OUTPUT_DIR = path.join(os.tmpdir(), 'video-edit-out')
  })
  afterAll(() => { delete process.env.COMFYUI_OUTPUT_DIR })

  test('a path outside the media roots is refused', async () => {
    const outside = encodeURIComponent('C:/Windows/win.ini')
    expect((await peaksRoute(new NextRequest(`http://x/api/movies/media/peaks?path=${outside}`))).status).toBe(403)
    expect((await stripRoute(new NextRequest(`http://x/api/movies/media/strip?path=${outside}`))).status).toBe(403)
  })

  test('a sound that can not be read is a 500 the browser does not keep (B-14)', async () => {
    const dir = path.join(os.tmpdir(), 'video-edit-out')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'broken.mp4')
    fs.writeFileSync(file, 'not a clip')
    for (const what of ['peaks', 'envelope', 'beats']) {
      const res = await peaksRoute(new NextRequest(`http://x/api/movies/media/peaks?path=${encodeURIComponent(file)}&what=${what}`))
      expect(res.status, what).toBe(500)
      expect(res.headers.get('cache-control')).toBeNull()
      expect((await res.json()).error).toBeTruthy()
    }
    fs.rmSync(file, { force: true })
  })

  test('a missing path is a 400', async () => {
    expect((await peaksRoute(new NextRequest('http://x/api/movies/media/peaks'))).status).toBe(400)
  })
})
