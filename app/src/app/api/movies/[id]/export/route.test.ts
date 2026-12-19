import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import type { MovieProject } from '@/types/movie'
import { defaultGrade } from '@/lib/video-edit/grade'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
const startExport = vi.fn(async (project: MovieProject) => ({ id: project.id, status: 'running' }))
vi.mock('@/lib/movies/export-job', () => ({ startExport, getExportJob: vi.fn(), cancelExport: vi.fn() }))
vi.mock('@/lib/video-edit/ffmpeg-caps', () => ({ ffmpegCaps: async () => ({ nvenc: false }) }))

const { createProject, deleteProject, loadProject } = await import('@/lib/movies/projects')
const { GET, POST } = await import('./route')

const post = (id: string, body: unknown) =>
  POST(new NextRequest(`http://localhost/api/movies/${id}/export`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
const REQ = { presetId: 'reels', height: 1080, fps: 24, format: 'mp4', quality: 72, download: false }

describe('POST /api/movies/[id]/export', () => {
  const made: string[] = []
  afterEach(() => { made.splice(0).forEach(deleteProject); startExport.mockClear() })

  it('exports the project the editor sent, not the older one on disk, and saves it (review I1)', async () => {
    const onDisk = createProject('Older')
    made.push(onDisk.id)
    // The editor switched to 9:16 a second ago; autosave has not run yet.
    const shown: MovieProject = { ...onDisk, name: 'Shown', settings: { width: 720, height: 1280, fps: 24, shape: '9:16' } }
    const res = await post(onDisk.id, { ...REQ, project: shown })
    expect(res.status).toBe(202)
    expect(startExport.mock.calls[0][0].settings.shape).toBe('9:16')
    expect(loadProject(onDisk.id)!.project.name).toBe('Shown')
  })

  it('every answer after the save names the saved file’s modifiedAt, refused or not (long-film round)', async () => {
    const a = createProject('Base')
    made.push(a.id)
    const ok = await (await post(a.id, { ...REQ, project: a, base: a.modifiedAt })).json()
    expect(ok.modifiedAt).toBe(loadProject(a.id)!.project.modifiedAt)
    const refused = await post(a.id, { ...REQ, height: 7, project: a, base: ok.modifiedAt })
    expect(refused.status).toBe(400)
    expect((await refused.json()).modifiedAt).toBe(loadProject(a.id)!.project.modifiedAt)
    const stale = await post(a.id, { ...REQ, project: a, base: a.modifiedAt })
    expect(stale.status).toBe(409)
  })

  it('a body that is not JSON answers 413 (a request cut by the proxy at 10 MB)', async () => {
    const a = createProject('Cut')
    made.push(a.id)
    const res = await POST(new NextRequest(`http://localhost/api/movies/${a.id}/export`, { method: 'POST', body: '{"presetId":"project","titles":[{"png":"iVBOR' }), { params: Promise.resolve({ id: a.id }) })
    expect(res.status).toBe(413)
    expect((await res.json()).error).toBe('The export request is too big. Make the titles smaller or fewer.')
    expect(startExport).not.toHaveBeenCalled()
  })

  it('refuses an export whose colour-mixer clips do not fit in free memory (~260 MB each in ffmpeg)', async () => {
    const a = createProject('Mixer')
    made.push(a.id)
    const file = path.join(os.tmpdir(), `mixer-${a.id}.mp4`)
    fs.writeFileSync(file, '')
    const asset = { id: 'm', kind: 'video' as const, source: 'imported' as const, path: file, filename: 'm.mp4', durationSec: 4, width: 1280, height: 720, hasAudio: false }
    const grade = defaultGrade()
    grade.hsl.red.sat = 10
    const clip = (id: string, startSec: number) => ({ id, assetId: 'm', startSec, inSec: 0, outSec: 2, volume: 1, grade })
    const project: MovieProject = { ...a, assets: [asset], tracks: [{ id: 'v', kind: 'video', clips: [clip('c0', 0), clip('c1', 2)] }] }
    const free = vi.spyOn(os, 'freemem').mockReturnValue(2e9 + 260e6)
    try {
      const res = await post(a.id, { ...REQ, presetId: 'project', project })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('2 clips use the colour mixer and this computer has memory for 1 at once. Take the mixer off 1 clip to export.')
      expect(startExport).not.toHaveBeenCalled()
    } finally {
      free.mockRestore()
      fs.rmSync(file, { force: true })
    }
  })

  it("GET answers the computer's free memory, for the dialog's mixer budget", async () => {
    const a = createProject('Free')
    made.push(a.id)
    const free = vi.spyOn(os, 'freemem').mockReturnValue(5e9)
    try {
      const res = await GET(new NextRequest(`http://localhost/api/movies/${a.id}/export`), { params: Promise.resolve({ id: a.id }) })
      expect((await res.json()).freeBytes).toBe(5e9)
    } finally { free.mockRestore() }
  })

  it('refuses a project that is not this one', async () => {
    const a = createProject('A')
    made.push(a.id)
    const res = await post(a.id, { ...REQ, presetId: 'project', project: { ...a, id: 'someone-else' } })
    expect(res.status).toBe(400)
    expect(startExport).not.toHaveBeenCalled()
  })
})
