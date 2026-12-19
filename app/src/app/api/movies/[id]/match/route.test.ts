import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import type { MovieProject } from '@/types/movie'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
// The clips are made in the temp folder: it stands in for ComfyUI's output (a path outside the media folders is offline).
process.env.COMFYUI_OUTPUT_DIR = os.tmpdir()

const { createProject, deleteProject } = await import('@/lib/movies/projects')
const { POST } = await import('./route')

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0

describe.skipIf(!HAS_FFMPEG)('POST /api/movies/[id]/match', () => {
  const made: string[] = []
  afterEach(() => made.splice(0).forEach(deleteProject))

  it('matches a half-bright copy back to its reference', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-'))
    const ref = path.join(dir, 'ref.mp4'), dark = path.join(dir, 'dark.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', ref]).status).toBe(0)
    expect(spawnSync('ffmpeg', ['-v', 'error', '-i', ref, '-vf', 'lutrgb=r=val/2:g=val/2:b=val/2', '-pix_fmt', 'yuv420p', dark]).status).toBe(0)
    const base = createProject('Match')
    made.push(base.id)
    const asset = (id: string, p: string) => ({ id, kind: 'video' as const, source: 'imported' as const, path: p, filename: path.basename(p), durationSec: 2, width: 320, height: 180, hasAudio: false })
    const project: MovieProject = {
      ...base, assets: [asset('r', ref), asset('d', dark)],
      tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: [
        { id: 'R', assetId: 'r', startSec: 0, inSec: 0, outSec: 2, volume: 1 },
        { id: 'D', assetId: 'd', startSec: 2, inSec: 0, outSec: 2, volume: 1 },
      ] })),
    }
    const res = await POST(new NextRequest(`http://localhost/api/movies/${base.id}/match`, { method: 'POST', body: JSON.stringify({ project, referenceClipId: 'R', clipIds: ['D'] }) }), { params: Promise.resolve({ id: base.id }) })
    expect(res.status).toBe(200)
    const { matches } = await res.json()
    for (const c of [0, 1, 2]) {
      expect(matches.D.gain[c]).toBeGreaterThan(1.8)
      expect(matches.D.gain[c]).toBeLessThanOrEqual(2)
      expect(Math.abs(matches.D.offset[c])).toBeLessThan(12)
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('stops when the editor stops waiting (minors round, review #16)', { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-'))
    const clip = path.join(dir, 'c.mp4')
    expect(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2:r=24', '-pix_fmt', 'yuv420p', clip]).status).toBe(0)
    const base = createProject('Match')
    made.push(base.id)
    const project: MovieProject = {
      ...base, assets: [{ id: 'a', kind: 'video', source: 'imported', path: clip, filename: 'c.mp4', durationSec: 2, width: 320, height: 180, hasAudio: false }],
      tracks: base.tracks.map((t) => (t.kind !== 'video' ? t : { ...t, clips: Array.from({ length: 6 }, (_, i) => ({ id: `C${i}`, assetId: 'a', startSec: 2 * i, inSec: 0, outSec: 2, volume: 1 })) })),
    }
    const gone = new AbortController()
    gone.abort()
    const res = await POST(new NextRequest(`http://localhost/api/movies/${base.id}/match`, { method: 'POST', signal: gone.signal, body: JSON.stringify({ project, referenceClipId: 'C0', clipIds: ['C1', 'C2', 'C3', 'C4', 'C5'] }) }), { params: Promise.resolve({ id: base.id }) })
    expect(res.status).toBe(499)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('refuses a reference that is not on the video track', async () => {
    const base = createProject('Match')
    made.push(base.id)
    const res = await POST(new NextRequest(`http://localhost/api/movies/${base.id}/match`, { method: 'POST', body: JSON.stringify({ project: base, referenceClipId: 'nope', clipIds: [] }) }), { params: Promise.resolve({ id: base.id }) })
    expect(res.status).toBe(400)
  })
})
