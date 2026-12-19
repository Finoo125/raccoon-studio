import { describe, expect, it } from 'vitest'
import type { GenerationJob } from '@/lib/comfyui/queue'
import { earlierLines, latestTakes, outputFileOf } from './takes'

const job = (id: string, group: string, seed: number, createdAt: number, over: Partial<GenerationJob> = {}): GenerationJob => ({
  id, promptId: id, workflowId: 'voxcpm2', workflowName: 'VoxCPM2', prompt: 'Hi.', kind: 'audio',
  generationParams: { audioGroup: group, seed } as never, status: 'done', progress: 0, maxProgress: 0,
  currentNode: null, outputImages: [`/api/comfyui/view?filename=${id}.flac&subfolder=audio%5CGenerateAudio%5C2026-12-01&type=output`],
  createdAt, ...over,
})

describe('latestTakes', () => {
  it("is the newest group's takes, in seed order", () => {
    const jobs = [job('a1', 'g1', 5, 1), job('b2', 'g2', 11, 4), job('b1', 'g2', 10, 3), job('img', '', 0, 9, { kind: 'image' })]
    expect(latestTakes(jobs).map((j) => j.id)).toEqual(['b1', 'b2'])
    expect(latestTakes([])).toEqual([])
  })
})

describe('New voice → Describe it', () => {
  it("keeps its candidate voices out of the takes and earlier lines", () => {
    const design = job('d1', 'gd', 1, 9, { generationParams: { audioGroup: 'gd', seed: 1, design: true } as never })
    const jobs = [job('a1', 'g1', 5, 1), job('a0', 'g0', 4, 0), design]
    expect(latestTakes(jobs).map((j) => j.id)).toEqual(['a1'])
    expect(earlierLines(jobs).map((j) => j.id)).toEqual(['a0'])
  })
})

describe('earlierLines', () => {
  it("is every finished take outside the newest group, newest first", () => {
    const jobs = [job('a1', 'g1', 5, 1), job('a2', 'g1', 6, 2, { status: 'error' }), job('c1', 'g0', 1, 0), job('b1', 'g2', 10, 3)]
    expect(earlierLines(jobs).map((j) => j.id)).toEqual(['a1', 'c1'])
  })
})

describe('outputFileOf', () => {
  it("turns a view URL into the output-relative file, forward slashes", () => {
    expect(outputFileOf(job('x', 'g', 1, 1).outputImages[0])).toBe('audio/GenerateAudio/2026-12-01/x.flac')
    expect(outputFileOf('/api/comfyui/view?filename=t.flac&subfolder=&type=output')).toBe('t.flac')
  })
})
