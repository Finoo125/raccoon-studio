import { describe, expect, test } from 'vitest'
import type { PlanAudio, PlanVideo, RenderPlan } from './plan'
import { approxReasons } from './approx'
import { defaultGrade } from './grade'
import { NO_SPATIAL } from './spatial'

const video = (grain = 0): PlanVideo => ({
  clipId: 'v', assetPath: '/v.mp4', kind: 'video', name: 'V', startFrame: 0, frames: 24, srcInSec: 0, srcWidth: 1280, srcHeight: 720, frame: 'fit',
  ...(grain ? { grade: { ...NO_SPATIAL, grain, tableKey: '', tableSize: 33 as const, grade: defaultGrade(), box: { w: 1280, h: 720 } } } : {}),
})
const sound = (role: PlanAudio['role']): PlanAudio => ({
  clipId: role, assetPath: '/a.wav', startFrame: 0, frames: 24, srcInSec: 0, volume: 1, fadeInSec: 0, fadeOutSec: 0,
  crossfadeInFrames: 0, role, line: [],
})
const plan = (v: PlanVideo[], a: PlanAudio[], s: RenderPlan['sound']): RenderPlan =>
  ({ width: 1280, height: 720, fps: 24, durationFrames: 24, video: v, audio: a, missing: [], pending: [], sound: s })

describe('approxReasons', () => {
  test('grain, hiss and hum and even loudness are listed once each', () => {
    expect(approxReasons(plan([video(0.3), video(0.5)], [sound('clip'), sound('voice')], { loudnessLufs: -14, denoise: true }))).toEqual([
      'Film grain: its pattern changes in every export',
      'Remove hiss and hum is heard only in the export',
      'Even loudness is heard only in the export',
    ])
  })

  test('hiss and hum is not listed when only music plays', () => {
    expect(approxReasons(plan([video()], [sound('music')], { loudnessLufs: null, denoise: true }))).toEqual([])
  })

  test('a plain plan lists nothing; loudness without sound lists nothing', () => {
    expect(approxReasons(plan([video()], [sound('clip')], { loudnessLufs: null, denoise: false }))).toEqual([])
    expect(approxReasons(plan([video()], [], { loudnessLufs: -14, denoise: true }))).toEqual([])
  })
})
