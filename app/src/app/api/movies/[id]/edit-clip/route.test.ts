import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import type { MovieProject } from '@/types/movie'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-clip-out-'))
vi.mock('@/lib/video/clip-root', () => ({ clipRoot: () => OUT, clipPath: () => null }))
const ran: string[][] = []
vi.mock('@/lib/movies/run-ffmpeg', () => ({ runFfmpeg: async (args: string[]) => { ran.push(args); fs.writeFileSync(args[args.length - 1], 'x') } }))

const { createProject, deleteProject, saveProject } = await import('@/lib/movies/projects')
const { POST } = await import('./route')
const post = (id: string, body: unknown) =>
  POST(new NextRequest(`http://localhost/api/movies/${id}/edit-clip`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })

function withClip(base: MovieProject, file: string, inSec: number, outSec: number): MovieProject {
  return {
    ...base, assets: [{ id: 'a', kind: 'video', source: 'gallery', path: file, filename: path.basename(file), durationSec: 8, hasAudio: true }],
    tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [{ id: 'C', assetId: 'a', startSec: 0, inSec, outSec, volume: 1 }] })),
  }
}

describe('POST /api/movies/[id]/edit-clip', () => {
  const made: string[] = []
  afterEach(() => { made.splice(0).forEach(deleteProject); ran.length = 0 })

  it('cuts a trimmed clip exactly to its range into Edit Video\'s folder', async () => {
    const p = createProject('Edit clip')
    made.push(p.id)
    const src = path.join(OUT, 'video', 'H3', 'x.mp4')
    fs.mkdirSync(path.dirname(src), { recursive: true })
    fs.writeFileSync(src, 'x')
    saveProject(withClip(p, src, 2, 6))
    const res = await post(p.id, { clipId: 'C' })
    expect(res.status).toBe(200)
    const { file } = await res.json()
    expect(file).toMatch(/^video\/EditVideo\/\d{4}-\d{2}-\d{2}\/.+\.mp4 \[output\]$/)
    const args = ran[0]
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '2.000'])
    expect(args.slice(args.indexOf('-t'), args.indexOf('-t') + 2)).toEqual(['-t', '4.000000'])
  })

  it('an untrimmed clip in the output folder goes as it is', async () => {
    const p = createProject('Edit clip')
    made.push(p.id)
    const src = path.join(OUT, 'video', 'H3', 'y.mp4')
    fs.mkdirSync(path.dirname(src), { recursive: true })
    fs.writeFileSync(src, 'x')
    saveProject(withClip(p, src, 0, 8))
    const res = await post(p.id, { clipId: 'C' })
    expect(await res.json()).toEqual({ file: 'video/H3/y.mp4 [output]' })
    expect(ran).toHaveLength(0)
  })

  it.runIf(process.platform === 'win32')('a clip whose output-folder path differs only in letter case still goes as it is', async () => {
    const p = createProject('Edit clip')
    made.push(p.id)
    fs.mkdirSync(path.join(OUT, 'video', 'H3'), { recursive: true })
    fs.writeFileSync(path.join(OUT, 'video', 'H3', 'z.mp4'), 'x')
    saveProject(withClip(p, path.join(OUT.toUpperCase(), 'video', 'H3', 'z.mp4'), 0, 8))
    const res = await post(p.id, { clipId: 'C' })
    expect(await res.json()).toEqual({ file: 'video/H3/z.mp4 [output]' })
    expect(ran).toHaveLength(0)
  })

  it('a clip outside the project and the output folder is refused; a missing clip is 404', async () => {
    const p = createProject('Edit clip')
    made.push(p.id)
    saveProject(withClip(p, path.join(os.tmpdir(), 'elsewhere.mp4'), 0, 8))
    expect((await post(p.id, { clipId: 'C' })).status).toBe(403)
    expect((await post(p.id, { clipId: 'nope' })).status).toBe(404)
  })
})
