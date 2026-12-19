import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
vi.mock('@/lib/system/request-guard', () => ({ guard: () => null }))

// ComfyUI's output folder, as the route reads it when it loads: a Gallery clip lives in there.
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'import-out-'))
process.env.COMFYUI_OUTPUT_DIR = OUT
const { createProject, deleteProject, assetsDir } = await import('@/lib/movies/projects')
const { POST } = await import('./route')
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

describe.skipIf(!hasFfmpeg)('/api/movies/[id]/import', () => {
  const made: string[] = []
  afterEach(() => made.splice(0).forEach(deleteProject))

  it('takes a Gallery clip by its path inside the output folder (Generate and Edit Video know only that), never outside it', async () => {
    const p = createProject('Relative')
    made.push(p.id)
    fs.mkdirSync(path.join(OUT, 'video', 'H3'), { recursive: true })
    expect(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:d=1:r=24', '-pix_fmt', 'yuv420p', path.join(OUT, 'video', 'H3', 'x.mp4')]).status).toBe(0)
    const post = (body: unknown) => POST(new NextRequest(`http://localhost/api/movies/${p.id}/import`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: p.id }) })
    const res = await post({ path: 'video/H3/x.mp4' })
    expect(res.status).toBe(201)
    expect((await res.json()).asset.path).toBe(path.join(OUT, 'video', 'H3', 'x.mp4'))
    expect((await post({ path: '../x.mp4' })).status).toBe(403)
  })

  it('two uploads of the same name in the same millisecond get two files (long-film round, item 15)', async () => {
    const p = createProject('Twins')
    made.push(p.id)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1733400000000)
    const send = (bytes: number[]) => {
      const fd = new FormData()
      fd.append('file', new File([new Uint8Array(bytes)], 'take.png', { type: 'image/png' }))
      return POST(new NextRequest(`http://localhost/api/movies/${p.id}/import`, { method: 'POST', body: fd }), { params: Promise.resolve({ id: p.id }) })
    }
    try {
      await Promise.all([send([1]), send([2])])
      expect(fs.readdirSync(assetsDir(p.id)).filter((f) => f.endsWith('take.png'))).toHaveLength(2)
    } finally {
      now.mockRestore()
    }
  })

  it('names an uploaded file that is not a video as the user named it (B-47), and says when a clip is cut off (B-45)', async () => {
    const p = createProject('Broken')
    made.push(p.id)
    const send = (name: string, bytes: Buffer) => {
      const fd = new FormData()
      fd.append('file', new File([new Uint8Array(bytes)], name, { type: 'video/mp4' }))
      return POST(new NextRequest(`http://localhost/api/movies/${p.id}/import`, { method: 'POST', body: fd }), { params: Promise.resolve({ id: p.id }) })
    }
    const bad = await send('my text.mp4', Buffer.from('words'))
    expect(bad.status).toBe(500)
    expect(await bad.json()).toEqual({ error: 'my text.mp4 is not a video this studio can read' })
    expect(fs.readdirSync(assetsDir(p.id))).toEqual([])

    const whole = path.join(OUT, 'whole.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=9:r=24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', whole]).status).toBe(0)
    const bytes = fs.readFileSync(whole)
    expect((await (await send('whole.mp4', bytes)).json()).notice).toBeUndefined()
    const cut = await (await send('cut.mp4', bytes.subarray(0, bytes.length / 4))).json()
    expect(cut.asset.durationSec).toBeLessThan(4)
    expect(cut.notice).toBe(`cut.mp4 is cut off: only the first ${cut.asset.durationSec.toFixed(1)} of its 9.0 seconds can be read`)
  })

  it('a recording is saved as a 48 kHz mono WAV', async () => {
    const p = createProject('Record')
    made.push(p.id)
    // What MediaRecorder sends: Opus in WebM.
    const webm = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rec-')), 'take.webm')
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:r=48000', '-t', '1.5', '-c:a', 'libopus', webm])
    expect(r.status, String(r.stderr)).toBe(0)
    const fd = new FormData()
    fd.append('file', new File([fs.readFileSync(webm)], 'voice.webm', { type: 'audio/webm' }))
    fd.append('record', '1')
    const res = await POST(new NextRequest(`http://localhost/api/movies/${p.id}/import`, { method: 'POST', body: fd }), { params: Promise.resolve({ id: p.id }) })
    expect(res.status).toBe(201)
    const { asset } = await res.json()
    expect(asset).toMatchObject({ kind: 'audio', source: 'recorded', hasAudio: true })
    expect(asset.path).toMatch(/-voice\.wav$/)
    expect(Math.abs(asset.durationSec - 1.5)).toBeLessThan(0.05)
    const probe = JSON.parse(String(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', asset.path]).stdout))
    expect(probe.streams[0]).toMatchObject({ codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 })
    expect(fs.readdirSync(assetsDir(p.id))).toEqual([path.basename(asset.path)]) // the upload is gone
    fs.rmSync(path.dirname(webm), { recursive: true, force: true })
  })
})

describe('an upload too big to hold in memory', () => {
  it('is refused with 413 and a plain message before the form is read', async () => {
    const p = createProject('Huge')
    try {
      const fd = new FormData()
      fd.append('file', new File([new Uint8Array([1])], 'take.mp4', { type: 'video/mp4' }))
      const req = new NextRequest(`http://localhost/api/movies/${p.id}/import`, { method: 'POST', body: fd })
      const sized = new NextRequest(req, { headers: { 'content-type': req.headers.get('content-type')!, 'content-length': String(5 * 2 ** 30) } })
      const res = await POST(sized, { params: Promise.resolve({ id: p.id }) })
      expect(res.status).toBe(413)
      expect((await res.json()).error).toMatch(/too big/)
    } finally {
      deleteProject(p.id)
    }
  })
})
