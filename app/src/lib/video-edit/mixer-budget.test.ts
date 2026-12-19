import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieClip, MovieProject } from '@/types/movie'
import { buildPlan } from './plan'
import { relayoutVideo } from './timeline'
import { defaultGrade } from './grade'
import { EXPORT_RESERVE_BYTES, MIXER_CLIP_BYTES, mixerBudgetProblem, mixerClips } from './mixer-budget'

const h3: MovieAsset = { id: 'h3', kind: 'video', source: 'gallery', path: '/o/Rooftop.mp4', filename: 'Rooftop.mp4', durationSec: 5.167, width: 800, height: 544, hasAudio: true }

function proj(clips: Partial<MovieClip>[]): MovieProject {
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [h3],
    tracks: [{ id: 'v', kind: 'video', clips: clips.map((c, i) => ({ id: `c${i}`, assetId: 'h3', startSec: 0, inSec: 0, outSec: 2, volume: 1, ...c })) }],
  })
}

const mixer = () => { const g = defaultGrade(); g.hsl.red.sat = 10; return g }

describe('mixerClips', () => {
  test('counts every clip whose grade uses the colour mixer, also when two share one grade', () => {
    const shared = mixer()
    expect(mixerClips(buildPlan(proj([{ grade: shared }, { grade: shared }, {}])))).toBe(2)
  })

  test('a LUT-only or look-only grade is a small table: not counted', () => {
    expect(mixerClips(buildPlan(proj([{ grade: { ...defaultGrade(), look: { id: 'noir', intensity: 0.6 } } }])))).toBe(0)
  })

  test('a mixer touched and set back to neutral is not counted', () => {
    const g = mixer()
    g.hsl.red.sat = 0
    expect(mixerClips(buildPlan(proj([{ grade: { ...g, look: { id: 'noir', intensity: 0.6 } } }])))).toBe(0)
  })
})

describe('mixerBudgetProblem', () => {
  test('fits: no problem', () => {
    expect(mixerBudgetProblem(4, EXPORT_RESERVE_BYTES + 4 * MIXER_CLIP_BYTES)).toBeNull()
    expect(mixerBudgetProblem(0, 0)).toBeNull()
  })

  test('says how many clips use it, how many fit, and how many to take it off', () => {
    expect(mixerBudgetProblem(5, 2e9 + 4 * 260e6)).toBe('5 clips use the colour mixer and this computer has memory for 4 at once. Take the mixer off 1 clip to export.')
    expect(mixerBudgetProblem(1, 1e9)).toBe('1 clip uses the colour mixer and this computer has memory for 0 at once. Take the mixer off 1 clip to export.')
    expect(mixerBudgetProblem(6, 2e9 + 3 * 260e6)).toBe('6 clips use the colour mixer and this computer has memory for 3 at once. Take the mixer off 3 clips to export.')
  })
})
