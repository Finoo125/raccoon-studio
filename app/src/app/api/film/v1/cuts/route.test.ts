import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { MovieAsset } from '@/types/movie'

// The projects and ComfyUI's output folder: temporary, set before the modules read them.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'film-cuts-'))
process.env.RACCOON_MOVIE_PROJECTS_DIR = path.join(root, 'projects')
process.env.COMFYUI_OUTPUT_DIR = path.join(root, 'output')
fs.mkdirSync(path.join(root, 'output', 'video', 'H3'), { recursive: true })
for (const f of ['a1', 'b1', 'c1']) fs.writeFileSync(path.join(root, 'output', 'video', 'H3', `${f}.mp4`), 'clip')

let unlocked = true
/** Runs while a take is probed: another tab saving in that moment. */
let duringProbe: (() => void) | null = null
vi.mock('@/lib/addons/entitlement', () => ({ isFeatureUnlocked: async () => unlocked }))
vi.mock('@/lib/movies/media-asset', () => ({
  buildAsset: async (file: string, source: MovieAsset['source']): Promise<MovieAsset> => (duringProbe?.(), {
    id: crypto.randomUUID(), kind: 'video', source, path: file, filename: path.basename(file), durationSec: 5, width: 1280, height: 720, hasAudio: true,
  }),
}))

const { POST } = await import('./route')
const { PUT } = await import('./[id]/route')
const { loadProject, saveProject } = await import('@/lib/movies/projects')

afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
beforeEach(() => { unlocked = true; duringProbe = null })

const shot = (node: string, index: number) => ({ node, name: `Shot ${node}`, index, picked: `${node}1`, takes: [{ id: `${node}1`, file: `video/H3/${node.toLowerCase()}1.mp4` }] })
const body = (shots: unknown[]) => ({ name: 'The Lighthouse Keeper', shape: '16:9', shots })
const post = (b: unknown) => POST(new Request('http://r/api/film/v1/cuts', { method: 'POST', body: JSON.stringify(b) }))
const put = (id: string, b: unknown) => PUT(new Request(`http://r/api/film/v1/cuts/${id}`, { method: 'PUT', body: JSON.stringify(b) }), { params: Promise.resolve({ id }) })
const clips = (id: string) => loadProject(id)!.project.tracks.find((t) => t.kind === 'video')!.clips

describe('POST /api/film/v1/cuts', () => {
  it('makes a Video Editing project of the shots', async () => {
    const res = await post(body([shot('A', 1), shot('B', 2)]))
    expect(res.status).toBe(201)
    const { project } = await res.json()
    expect(clips(project.id)).toHaveLength(2)
    expect(loadProject(project.id)!.project.name).toBe('The Lighthouse Keeper')
  })

  it('names the files that are not in the output folder, and makes nothing', async () => {
    const res = await post(body([shot('A', 1), { ...shot('D', 2), takes: [{ id: 'D1', file: 'video/H3/gone.mp4' }], picked: 'D1' }]))
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual(['video/H3/gone.mp4'])
  })

  it('refuses when Video Editing is locked, and a body that is not a cut', async () => {
    unlocked = false
    expect((await post(body([shot('A', 1)]))).status).toBe(403)
    unlocked = true
    expect((await post({})).status).toBe(400)
  })
})

describe('PUT /api/film/v1/cuts/<id>', () => {
  it('brings a new shot in', async () => {
    const { project } = await (await post(body([shot('A', 1), shot('B', 2)]))).json()
    const res = await put(project.id, body([shot('A', 1), shot('B', 2), shot('C', 3)]))
    expect(res.status).toBe(200)
    expect(clips(project.id)).toHaveLength(3)
  })

  it('a new shot whose take file the cut already has', async () => {
    const { project } = await (await post(body([shot('A', 1)]))).json()
    const again = { ...shot('E', 2), takes: [{ id: 'E1', file: 'video/H3/a1.mp4' }], picked: 'E1' }
    expect((await put(project.id, body([shot('A', 1), again]))).status).toBe(200)
    expect(clips(project.id)).toHaveLength(2)
  })

  it('bringing in nothing new leaves the project untouched (an open Raccoon tab stays in step)', async () => {
    const { project } = await (await post(body([shot('A', 1)]))).json()
    const at = loadProject(project.id)!.project.modifiedAt
    expect((await put(project.id, body([shot('A', 1)]))).status).toBe(200)
    expect(loadProject(project.id)!.project.modifiedAt).toBe(at)
  })

  it.each([
    ['a field set after the fades the cut set', { muted: true }],
    ['a fade set to 0 on the sound page', { fadeInSec: 0 }],
  ])('bringing in nothing new leaves a cut the patron worked on untouched too (B-08): %s', async (_what, patch) => {
    const shots = [{ ...shot('A', 1), soundOut: 0.15 }, shot('B', 2)]
    const { project } = await (await post(body(shots))).json()
    const p = loadProject(project.id)!.project
    saveProject({ ...p, tracks: p.tracks.map((t) => (t.kind === 'video' ? { ...t, clips: t.clips.map((c) => ({ ...c, ...patch })) } : t)) }, p.modifiedAt)
    const before = loadProject(project.id)!.project
    expect((await put(project.id, body(shots))).status).toBe(200)
    expect(loadProject(project.id)!.project).toEqual(before)
  })

  it('a save another tab makes while new takes are probed is kept', async () => {
    const { project } = await (await post(body([shot('A', 1)]))).json()
    duringProbe = () => {
      duringProbe = null
      const p = loadProject(project.id)!.project
      saveProject({ ...p, tracks: p.tracks.map((t) => (t.kind === 'video' ? { ...t, clips: t.clips.map((c) => ({ ...c, outSec: 2 })) } : t)) }, p.modifiedAt)
    }
    expect((await put(project.id, body([shot('A', 1), shot('B', 2)]))).status).toBe(200)
    expect(clips(project.id).map((c) => c.outSec)).toEqual([2, 5])
  })

  it('a take deleted from the gallery after the cut was made: 409, and the uploaded copy takes its place', async () => {
    fs.writeFileSync(path.join(root, 'output', 'video', 'H3', 'e1.mp4'), 'clip')
    const { project } = await (await post(body([shot('A', 1), shot('E', 2)]))).json()
    fs.rmSync(path.join(root, 'output', 'video', 'H3', 'e1.mp4'))
    const res = await put(project.id, body([shot('A', 1), shot('E', 2)]))
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual(['video/H3/e1.mp4'])
    fs.mkdirSync(path.join(root, 'output', 'film', 'uploads'), { recursive: true })
    fs.writeFileSync(path.join(root, 'output', 'film', 'uploads', 'u1.mp4'), 'clip')
    expect((await put(project.id, body([shot('A', 1), { ...shot('E', 2), takes: [{ id: 'E1', file: 'film/uploads/u1.mp4' }] }]))).status).toBe(200)
    const p = loadProject(project.id)!.project
    const asset = p.assets.find((a) => a.id === clips(project.id)[1].assetId)!
    expect(path.basename(asset.path)).toBe('u1.mp4')
  })

  it('an unknown project: 404', async () => {
    expect((await put('00000000-0000-4000-8000-000000000000', body([shot('A', 1)]))).status).toBe(404)
  })
})
