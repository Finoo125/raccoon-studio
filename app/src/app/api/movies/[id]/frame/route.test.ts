import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import type { MovieProject } from '@/types/movie'
import { defaultGrade, gradeTableKey } from '@/lib/video-edit/grade'
import { gradeCacheDir } from '@/lib/video-edit/grade-files'
import { DEFAULT_TITLE } from '@/lib/video-edit/title'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
// The clips are made in the temp folder: it stands in for ComfyUI's output (a path outside the media folders is offline).
process.env.COMFYUI_OUTPUT_DIR = os.tmpdir()

const { createProject, deleteProject } = await import('@/lib/movies/projects')
const { POST } = await import('./route')
const { ensureDerived } = await import('@/lib/video-edit/derive')
const { clipNeeds } = await import('@/lib/video-edit/derive-spec')

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
const post = (id: string, body: unknown) =>
  POST(new NextRequest(`http://localhost/api/movies/${id}/frame`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })

describe.skipIf(!HAS_FFMPEG)('POST /api/movies/[id]/frame', () => {
  const made: string[] = []
  afterEach(() => made.splice(0).forEach(deleteProject))

  it('answers a PNG for a frame of a saved project, at the project size', { timeout: 60_000 }, async () => {
    const clip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'frame-')), 'c.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', clip]).status).toBe(0)
    const base = createProject('Frame')
    made.push(base.id)
    const project: MovieProject = {
      ...base, assets: [{ id: 'a', kind: 'video', source: 'imported', path: clip, filename: 'c.mp4', durationSec: 2, width: 320, height: 180, hasAudio: false }],
      tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [{ id: 'C', assetId: 'a', startSec: 0, inSec: 0, outSec: 2, volume: 1 }] })),
    }
    const res = await post(base.id, { project, frame: 10 })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    const png = Buffer.from(await res.arrayBuffer())
    expect(png.subarray(0, 4).toString('hex')).toBe('89504e47')
    expect(png.readUInt32BE(16)).toBe(1280)
    expect(png.readUInt32BE(20)).toBe(720)
    // Browsers colour-manage a PNG: a BT.709 gAMA chunk darkened its midtones ~6 levels against the preview. sRGB
    // shows the values as they are, as the preview's canvas does.
    const chunks = new Map<string, Buffer>()
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) chunks.set(png.toString('latin1', at + 4, at + 8), png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
    expect(chunks.has('sRGB')).toBe(true)
    // The gAMA the PNG spec pairs with sRGB (1/2.2), never BT.709's; a cICP, if any, says transfer 13 (sRGB).
    if (chunks.has('gAMA')) expect(chunks.get('gAMA')!.readUInt32BE(0)).toBe(45455)
    if (chunks.has('cICP')) expect(chunks.get('cICP')![1]).toBe(13)
    fs.rmSync(path.dirname(clip), { recursive: true, force: true })
  })

  it('overlays the titles the browser drew, only on their frames', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-'))
    const clip = path.join(dir, 'c.mp4')
    const red = path.join(dir, 'red.png')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x202020:s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', clip]).status).toBe(0)
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=200x80', '-frames:v', '1', red]).status).toBe(0)
    const base = createProject('Frame')
    made.push(base.id)
    const project: MovieProject = {
      ...base, assets: [{ id: 'a', kind: 'video', source: 'imported', path: clip, filename: 'c.mp4', durationSec: 2, width: 320, height: 180, hasAudio: false }],
      tracks: [{ id: 't', kind: 'text', clips: [{ id: 'T', assetId: '', startSec: 1, inSec: 0, outSec: 1, volume: 1, title: DEFAULT_TITLE, linkedTo: 'C' }] },
        ...base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [{ id: 'C', assetId: 'a', startSec: 0, inSec: 0, outSec: 2, volume: 1 }] }))],
    }
    const titles = [{ clipId: 'T', x: 100, y: 100, png: fs.readFileSync(red).toString('base64') }]
    const pixel = async (frame: number) => {
      const res = await post(base.id, { project, frame, titles })
      expect(res.status).toBe(200)
      const out = path.join(dir, `f${frame}.png`)
      fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()))
      const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 }).stdout
      const at = (140 * 1280 + 200) * 3
      return [raw[at], raw[at + 1], raw[at + 2]]
    }
    const [r, g] = await pixel(36)
    expect(r).toBeGreaterThan(200)
    expect(g).toBeLessThan(60)
    expect((await pixel(10))[0]).toBeLessThan(60)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("bakes only the tables of the clips in the frame's window, not every clip's", { timeout: 60_000 }, async () => {
    const clip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'frame-')), 'c.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', clip]).status).toBe(0)
    const base = createProject('Frame')
    made.push(base.id)
    // Clip 2 has a colour-mixer grade of its own (a 256³ table, ~3 s to bake) that frame 10 does not show.
    const later = { ...defaultGrade(), look: { id: 'sepia', intensity: Math.random() } }
    later.hsl.red.sat = 20
    const project: MovieProject = {
      ...base, assets: [{ id: 'a', kind: 'video', source: 'imported', path: clip, filename: 'c.mp4', durationSec: 2, width: 320, height: 180, hasAudio: false }],
      tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [
        { id: 'C', assetId: 'a', startSec: 0, inSec: 0, outSec: 2, volume: 1 },
        { id: 'D', assetId: 'a', startSec: 2, inSec: 0, outSec: 2, volume: 1, grade: later },
      ] })),
    }
    expect((await post(base.id, { project, frame: 10 })).status).toBe(200)
    expect(fs.existsSync(path.join(gradeCacheDir(), `${gradeTableKey(later)}.png`))).toBe(false)
    fs.rmSync(path.dirname(clip), { recursive: true, force: true })
  })

  it('renders a reversed clip from its made file (review #5)', { timeout: 60_000 }, async () => {
    const clip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'frame-')), 'c.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', clip]).status).toBe(0)
    const base = createProject('Frame reversed')
    made.push(base.id)
    const project: MovieProject = {
      ...base, assets: [{ id: 'a', kind: 'video', source: 'imported', path: clip, filename: 'c.mp4', durationSec: 2, width: 320, height: 180, hasAudio: false }],
      tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [{ id: 'C', assetId: 'a', startSec: 0, inSec: 0, outSec: 2, volume: 1, speed: { rate: 1, reverse: true } }] })),
    }
    await ensureDerived(clipNeeds(project.tracks[0].clips[0], project.assets[0], 24).picture!)
    const res = await post(base.id, { project, frame: 10 })
    expect(res.status, await res.clone().text()).toBe(200)
    fs.rmSync(path.dirname(clip), { recursive: true, force: true })
  })

  it('refuses a frame past the end', async () => {
    const base = createProject('Frame')
    made.push(base.id)
    expect((await post(base.id, { frame: 9999 })).status).toBe(400)
  })
})
