import { describe, expect, it } from 'vitest'
import { autoKeepJob, isVersionJob, jobForOutput, jobLine, latestGroup, pageJobs, pickOpen, stepLabel, tryMoreRequest, versionColumns, versionSeeds, versionsSettled } from './edit-versions'
import { appendSteps, startHistory } from './edit-history'
import type { GenerationJob, JobStatus } from '@/lib/comfyui/queue'

const job = (id: string, group: string, from: string, createdAt: number, status: JobStatus = 'done') =>
  ({ id, status, createdAt, outputImages: status === 'done' ? [`/view?${id}`] : [], generationParams: { prompt: 'p', seed: 1, editGroup: group, editFrom: from } }) as unknown as GenerationJob
const h = startHistory('a.png', 's1')

describe('edit versions', () => {
  // Review 2026-11-28 #1: the Queue panel ran Edit Image's label over Edit Video's jobs; a face swap's params are its
  // faces, with no prompt at all, and the panel crashed on it for good (the queue history is saved).
  it('the Queue names a picture edit by its task and shows a clip job as it was queued', () => {
    const swap = { kind: 'video', prompt: 'Face swap — Mika', generationParams: { clip: {}, characters: [], editGroup: 'g', editFrom: 'c.mp4 [output]', editVideoTask: 'swap-face' } } as unknown as GenerationJob
    expect(jobLine(swap)).toBe('Face swap — Mika')
    const weather = { kind: 'video', prompt: 'Weather: night, heavy rain', generationParams: { prompt: 'night, heavy rain', editGroup: 'g', editVideoTask: 'weather' } } as unknown as GenerationJob
    expect(jobLine(weather)).toBe('Weather: night, heavy rain')
    const upscale = { kind: 'image', prompt: '', generationParams: { prompt: '', seed: 1, editGroup: 'g', editTask: 'upscale' } } as unknown as GenerationJob
    expect(jobLine(upscale)).toBe('Upscale')
    const plain = { kind: 'video', prompt: 'a cat runs', generationParams: { prompt: 'a cat runs' } } as unknown as GenerationJob
    expect(jobLine(plain)).toBe('a cat runs')
  })
  // Review #4: Generate Video and Edit Video share the queue; each page's Generate / Cancel is about its own jobs.
  it('each video page counts only its own jobs', () => {
    const edit = { ...job('e1', 'g1', 'c.mp4 [output]', 1), kind: 'video' } as GenerationJob
    const render = { ...job('r1', '', '', 2), kind: 'video' } as GenerationJob
    const picture = job('p1', 'g2', 'a.png', 3)
    expect(pageJobs([edit, render, picture], 'edit').map((j) => j.id)).toEqual(['e1'])
    expect(pageJobs([edit, render, picture], 'video').map((j) => j.id)).toEqual(['r1'])
  })
  // Each canvas shows the progress and live preview of its own page's edits only.
  it('a version job belongs to the page of its kind', () => {
    const image = job('j1', 'g1', 'a.png', 1)
    const video = { ...job('j2', 'g2', 'c.mp4 [output]', 2), kind: 'video' } as GenerationJob
    const plain = { ...job('j3', '', 'a.png', 3) } as GenerationJob
    expect([isVersionJob(image, 'image'), isVersionJob(image, 'video')]).toEqual([true, false])
    expect([isVersionJob(video, 'image'), isVersionJob(video, 'video')]).toEqual([false, true])
    expect(isVersionJob(plain, 'image')).toBe(false)
  })
  it('seeds run base … base+n-1', () => expect(versionSeeds(41, 4)).toEqual([41, 42, 43, 44]))
  it('the newest group wins and lists versions oldest first', () => {
    const g = latestGroup([job('j4', 'g2', 'a.png', 4), job('j3', 'g2', 'a.png', 3), job('j2', 'g1', 'a.png', 2)])
    expect(g?.id).toBe('g2')
    expect(g?.jobs.map((j) => j.id)).toEqual(['j3', 'j4'])
  })
  it('auto-keeps a finished single version made from this history', () =>
    expect(autoKeepJob(latestGroup([job('j1', 'g1', 'a.png', 1)]), h)?.id).toBe('j1'))
  it('never auto-keeps twice, nor from another picture, nor while rendering', () => {
    expect(autoKeepJob(latestGroup([job('j1', 'g1', 'a.png', 1)]), appendSteps(h, [{ id: 's2', file: 'k.png', label: 'x', jobId: 'j1' }], 's2'))).toBeNull()
    expect(autoKeepJob(latestGroup([job('j1', 'g1', 'other.png', 1)]), h)).toBeNull()
    expect(autoKeepJob(latestGroup([job('j1', 'g1', 'a.png', 1, 'running')]), h)).toBeNull()
  })
  it('opens Pick a version for 2+ versions until one is kept or it is dismissed', () => {
    const g = latestGroup([job('j2', 'g1', 'a.png', 2, 'running'), job('j1', 'g1', 'a.png', 1)])
    expect(pickOpen(g, h, [])).toBe(true)
    expect(pickOpen(g, h, ['g1'])).toBe(false)
    expect(pickOpen(g, appendSteps(h, [{ id: 's2', file: 'k.png', label: 'x', jobId: 'j1' }], 's2'), [])).toBe(false)
  })
  it('Try N more asks for as many versions as the group shows, on the seeds after its last', () => {
    const seeded = (id: string, seed: number, createdAt: number) => {
      const j = job(id, 'g1', 'a.png', createdAt)
      return { ...j, generationParams: { ...j.generationParams, seed } } as GenerationJob
    }
    const g = latestGroup([seeded('j3', 43, 3), seeded('j2', 42, 2), seeded('j1', 41, 1)])!
    expect(tryMoreRequest(g)).toEqual({ seed: 44, versions: 3 })
  })
  it('Try N more waits until every version has settled', () => {
    expect(versionsSettled(latestGroup([job('j2', 'g1', 'a.png', 2, 'pending'), job('j1', 'g1', 'a.png', 1)])!)).toBe(false)
    expect(versionsSettled(latestGroup([job('j2', 'g1', 'a.png', 2, 'error'), job('j1', 'g1', 'a.png', 1)])!)).toBe(true)
  })
  it('labels a step by its task or its words', () => {
    expect(stepLabel({ prompt: '', editChip: 'sheet' })).toBe('Character sheet')
    expect(stepLabel({ prompt: '', editChip: 'bfs' })).toBe('Head swap')
    expect(stepLabel({ prompt: 'warm light', editTask: 'relight' })).toBe('Relight: warm light')
    expect(stepLabel({ prompt: '', editTask: 'upscale' })).toBe('Upscale')
    expect(stepLabel({ prompt: 'make it red', editTask: 'change' })).toBe('make it red')
    expect(stepLabel({ prompt: '', editTask: 'sheet' })).toBe('Character sheet')
    expect(stepLabel({ prompt: 'Swap the chainmail for the grey hoodie from picture 2' })).toBe('Swap the chainmail for the grey hoodie f…')
  })
})

describe('jobForOutput', () => {
  const withOut = (id: string, file: string) =>
    ({ id, outputImages: [`/api/comfyui/view?filename=${file}&subfolder=&type=output`] }) as unknown as GenerationJob
  it('finds the job that saved a file, and not a look-alike', () => {
    const jobs = [withOut('j1', 'aa.png'), withOut('j2', 'a.png')]
    expect(jobForOutput(jobs, 'a.png')?.id).toBe('j2')
    expect(jobForOutput(jobs, 'b.png')).toBeUndefined()
  })
})


describe('versions of clips', () => {
  it('wide clips stand in two columns from three versions on, tall ones side by side (B-29)', () => {
    expect([1, 2, 3, 4].map((n) => versionColumns(n, 16 / 9))).toEqual([1, 2, 2, 2])
    expect([1, 2, 3, 4].map((n) => versionColumns(n, 9 / 16))).toEqual([1, 2, 3, 4])
  })
  let n = 0
  const job = (over: Omit<Partial<GenerationJob>, 'generationParams'> & { generationParams: object }) =>
    ({ id: `v${++n}`, status: 'done', createdAt: 0, outputImages: [], ...over, generationParams: { prompt: 'p', seed: 1, ...over.generationParams } }) as unknown as GenerationJob
  it('a page sees only version groups of its own kind', () => {
    const image = job({ kind: 'image', createdAt: 1, generationParams: { editGroup: 'a', editFrom: 'p.png' } })
    const video = job({ kind: 'video', createdAt: 2, generationParams: { editGroup: 'b', editFrom: 'c.mp4 [output]' } })
    expect(latestGroup([image, video])?.id).toBe('a')
    expect(latestGroup([image, video], 'video')?.id).toBe('b')
  })
  it('one finished video version is kept by itself', () => {
    const h = startHistory('c.mp4 [output]', 's0')
    const v = job({ kind: 'video', status: 'done', outputVideos: ['/api/comfyui/view?filename=x.mp4&subfolder=video%2FMinimaxH3&type=output'],
      outputImages: [], generationParams: { editGroup: 'b', editFrom: 'c.mp4 [output]' } })
    expect(autoKeepJob(latestGroup([v], 'video'), h)).toBe(v)
  })
})
