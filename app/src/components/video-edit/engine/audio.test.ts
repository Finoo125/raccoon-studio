import { describe, expect, test } from 'vitest'
import type { PlanAudio, RenderPlan } from '@/lib/video-edit/plan'
import { scheduleAudio } from './audio'

/** A BaseAudioContext that records what is asked of every gain's AudioParam. */
function fakeContext(currentTime: number) {
  const gains: string[][] = []
  const starts: { rate: number; args: number[] }[] = []
  const node = () => ({ connect: (n: unknown) => n })
  const ctx = {
    currentTime,
    destination: node(),
    createBufferSource: () => {
      const src = { ...node(), buffer: null, playbackRate: { value: 1 }, start: (...args: number[]) => { starts.push({ rate: src.playbackRate.value, args }) }, stop: () => {} }
      return src
    },
    createGain: () => {
      const calls: string[] = []
      gains.push(calls)
      const rec = (name: string) => (v: number, t: number) => { calls.push(`${name}(${+v.toFixed(4)}, ${+t.toFixed(4)})`) }
      return { ...node(), gain: { setValueAtTime: rec('set'), linearRampToValueAtTime: rec('ramp') } }
    },
  }
  return { ctx: ctx as unknown as BaseAudioContext, gains, starts }
}

const sound = (extra: Partial<PlanAudio>): PlanAudio => ({
  clipId: 'M', assetPath: '/m.wav', startFrame: 0, frames: 8, srcInSec: 0, volume: 1, fadeInSec: 0, fadeOutSec: 0,
  crossfadeInFrames: 0, role: 'music', line: [], ...extra,
})
const plan = (a: PlanAudio): RenderPlan =>
  ({ width: 1280, height: 720, fps: 2, durationFrames: 8, video: [], audio: [a], missing: [], pending: [], sound: { loudnessLufs: null, denoise: false } })

describe('a stand-in sound at a rate (part 7)', () => {
  test('scheduleAudio sets playbackRate and scales the offset and the length', () => {
    const { ctx, starts } = fakeContext(10)
    // 8 frames at 2 fps = 4 s on the timeline; from frame 1 (0.5 s in) at 2x: 1 + 0.5 x 2 into the file, 3.5 x 2 of it.
    scheduleAudio(ctx, plan(sound({ rate: 2, srcInSec: 1, standIn: true })), 1, new Map([['/m.wav', {} as AudioBuffer]]), ctx.destination, 0.05)
    expect(starts).toEqual([{ rate: 2, args: [10.05, 2, 7] }])
  })
})

describe('scheduleAudio', () => {
  test('the line gain ramps to each point after the start', () => {
    const { ctx, gains } = fakeContext(10)
    const a = sound({ line: [{ t: 0, gain: 1 }, { t: 1, gain: 0.5 }, { t: 2, gain: 0.25 }] })
    const buffers = new Map([['/m.wav', {} as AudioBuffer]])
    scheduleAudio(ctx, plan(a), 1, buffers, ctx.destination, 0.05) // frame 1 at 2 fps = 0.5 s into the sound
    expect(gains).toContainEqual(['set(0.75, 10.05)', 'ramp(0.5, 10.55)', 'ramp(0.25, 11.55)'])
  })

  test("a mono sound plays 3 dB lower a channel, as ffmpeg's stereo up-mix makes it", () => {
    const { ctx, gains } = fakeContext(0)
    const mono = { numberOfChannels: 1 } as AudioBuffer
    scheduleAudio(ctx, plan(sound({ volume: 0.4 })), 0, new Map([['/m.wav', mono]]), ctx.destination, 0)
    expect(gains).toContainEqual([`set(${+(0.4 * Math.SQRT1_2).toFixed(4)}, 0)`])
  })

  test('a sound without a line holds its volume', () => {
    const { ctx, gains } = fakeContext(0)
    scheduleAudio(ctx, plan(sound({ volume: 0.4 })), 0, new Map([['/m.wav', {} as AudioBuffer]]), ctx.destination, 0)
    expect(gains).toContainEqual(['set(0.4, 0)'])
  })
})
