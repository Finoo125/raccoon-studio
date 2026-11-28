import { describe, expect, it } from 'vitest'
import { autoKeepJob, jobForOutput, latestGroup, pickOpen, stepLabel, tryMoreRequest, versionSeeds, versionsSettled } from './edit-versions'
import { appendSteps, startHistory } from './edit-history'
import type { GenerationJob, JobStatus } from '@/lib/comfyui/queue'

const job = (id: string, group: string, from: string, createdAt: number, status: JobStatus = 'done') =>
  ({ id, status, createdAt, outputImages: status === 'done' ? [`/view?${id}`] : [], generationParams: { prompt: 'p', seed: 1, editGroup: group, editFrom: from } }) as unknown as GenerationJob
const h = startHistory('a.png', 's1')

describe('edit versions', () => {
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

