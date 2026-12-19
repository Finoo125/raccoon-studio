import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieClip, MovieProject, MovieTrack } from '@/types/movie'
import { audioFades, buildPlan, layersAt, pickTime, pictureBox, shownLoudness, soundSignature, titleAlpha, windowPlan } from './plan'
import { DEFAULT_TITLE } from './title'
import { frameBox, followOffset } from './frame-box'
import { CURVE_PRESETS } from './timing'
import { clipNeeds, specKey } from './derive-spec'
import { relayoutVideo, setTransition, detachSound } from './timeline'
import { defaultGrade, gradeTableKey } from './grade'

describe('a stand-in sound for a retimed clip (part 7)', () => {
  const audioOf = (speed: Partial<MovieClip>) => buildPlan(proj([{ inSec: 1, outSec: 3, ...speed }])).audio.filter((a) => a.clipId === 'c0')

  test("a 2x clip whose sound is not made plays its source at rate 2 as a stand-in", () => {
    expect(audioOf({ speed: { rate: 2 } })).toMatchObject([{ assetPath: '/o/Rooftop.mp4', srcInSec: 1, rate: 2, standIn: true, frames: 24 }])
  })

  test('a reversed, curved or frozen clip gets no stand-in (silent until its sound is made)', () => {
    expect(audioOf({ speed: { rate: 2, reverse: true } })).toEqual([])
    expect(audioOf({ speed: { rate: 1, curve: { preset: 'hero', points: CURVE_PRESETS.hero } } })).toEqual([])
    expect(audioOf({ speed: { rate: 2 }, freezes: [{ atSec: 1.5, durationSec: 2 }] })).toEqual([])
  })
})

describe("the meter's export loudness with a retimed clip (part 7 review)", () => {
  test('a reading taken while the clip played its stand-in sound stays shown: both sides build the plan with no made files', () => {
    const base = proj([{ inSec: 1, outSec: 3, speed: { rate: 2 } }, { assetId: 'ltx' }])
    const p = { ...base, sound: { loudness: 'online' as const } }
    expect(buildPlan(p).audio.some((a) => a.standIn)).toBe(true)
    const measured = { lufs: -14, target: 'online' as const, dynamic: false, signature: soundSignature(p) }
    expect(shownLoudness({ ...p, sound: { ...p.sound, measured } })).toEqual(measured)
  })
})

describe("the meter's export loudness (part 6)", () => {
  test('counts only for the mix it measured', () => {
    const base = proj([{}, { assetId: 'ltx' }])
    const p = { ...base, sound: { loudness: 'online' as const } }
    const measured = { lufs: -14, target: 'online' as const, dynamic: false, signature: soundSignature(p) }
    expect(shownLoudness({ ...p, sound: { ...p.sound, measured } })).toEqual(measured)
    // A changed level (or an undo back past the export) is another mix: no reading.
    const louder = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, volume: 0.5 })) })) }
    expect(shownLoudness({ ...louder, sound: { ...p.sound, measured } })).toBeUndefined()
    // Even loudness turned off: the reading is of a mix that no longer exports.
    expect(shownLoudness({ ...base, sound: { measured } })).toBeUndefined()
    // A reading saved before signatures: not shown.
    expect(shownLoudness({ ...p, sound: { ...p.sound, measured: { lufs: -14, target: 'online', dynamic: false } } })).toBeUndefined()
  })
})

const h3: MovieAsset = { id: 'h3', kind: 'video', source: 'gallery', path: '/o/Rooftop.mp4', filename: 'Rooftop.mp4', durationSec: 5.167, width: 800, height: 544, hasAudio: true }
const ltx: MovieAsset = { id: 'ltx', kind: 'video', source: 'gallery', path: '/o/Knight.mp4', filename: 'Knight.mp4', durationSec: 4.822, width: 832, height: 1216, hasAudio: true }
const pic: MovieAsset = { id: 'pic', kind: 'image', source: 'imported', path: '/o/still.png', filename: 'still.png', durationSec: 0, width: 1024, height: 1024, hasAudio: false }

function proj(clips: Partial<MovieClip>[], extra: MovieTrack[] = [], assets: MovieAsset[] = [h3, ltx, pic]): MovieProject {
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets,
    tracks: [
      { id: 'v', kind: 'video', clips: clips.map((c, i) => ({ id: `c${i}`, assetId: 'h3', startSec: 0, inSec: 0, outSec: 4, volume: 1, ...c })) },
      ...extra,
    ],
  })
}

describe('buildPlan', () => {
  test('a neutral grade gives no PlanGrade; a look gives one with its key, size and picture box', () => {
    expect(buildPlan(proj([{ grade: defaultGrade() }])).video[0].grade).toBeUndefined()
    const g = { ...defaultGrade(), look: { id: 'noir', intensity: 0.6 } }
    const plan = buildPlan(proj([{ grade: g }, { grade: g, assetId: 'ltx', frame: { mode: 'fill' } }]))
    expect(plan.video[0].grade).toMatchObject({ tableKey: gradeTableKey(g), tableSize: 33, box: { w: 1058, h: 720 } })
    expect(plan.video[1].grade?.box).toEqual({ w: 1280, h: 720 })
  })

  test('frames come from seconds at the project fps', () => {
    const plan = buildPlan(proj([{}]))
    expect(plan.video[0]).toMatchObject({ startFrame: 0, frames: 96, kind: 'video', frame: 'fit', srcWidth: 800, srcHeight: 544 })
    expect(plan.durationFrames).toBe(96)
    expect([plan.width, plan.height, plan.fps]).toEqual([1280, 720, 24])
  })

  test('plan normalises mixed fps', () => {
    const plan = buildPlan(proj([{ assetId: 'ltx', inSec: 0.5, outSec: 4.5 }, { assetId: 'h3' }]))
    expect(plan.video.map((v) => [v.startFrame, v.frames])).toEqual([[0, 96], [96, 96]])
    const at = layersAt(plan, 12)
    expect(at.a!.v.clipId).toBe('c0')
    expect(at.a!.pickSec).toBeCloseTo(0.5 + 12.5 / 24 - 1e-6, 9)
  })

  test('a transition becomes overlapping frames', () => {
    const plan = buildPlan(setTransition(proj([{}, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!)
    const [a, b] = plan.video
    expect(b.startFrame).toBe(a.startFrame + a.frames - 12)
    expect(b.transitionIn).toEqual({ kind: 'fade', frames: 12 })
    expect(plan.durationFrames).toBe(96 * 2 - 12)
  })

  test('layersAt returns the incoming clip with progress inside a transition', () => {
    const plan = buildPlan(setTransition(proj([{}, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!)
    const at = layersAt(plan, 90)
    expect(at.a!.v.clipId).toBe('c0')
    expect(at.b!.v.clipId).toBe('c1')
    expect(at.b!.progress).toBeCloseTo(0.5, 9)
    expect(at.b!.pickSec).toBeCloseTo(6.5 / 24 - 1e-6, 9)
    expect(layersAt(plan, 50).b).toBeUndefined()
    expect(layersAt(plan, 1000).a).toBeNull()
  })

  test('a muted or silent clip has no PlanAudio', () => {
    const plan = buildPlan(proj([{ muted: true }, { assetId: 'pic', outSec: 3 }, {}]))
    expect(plan.audio.map((a) => a.clipId)).toEqual(['c2'])
  })

  test('the clip sound crossfades with the transition', () => {
    const plan = buildPlan(setTransition(proj([{}, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!)
    expect(plan.audio.map((a) => [a.clipId, a.startFrame, a.crossfadeInFrames])).toEqual([['c0', 0, 0], ['c1', 84, 12]])
  })

  test('a detached clip’s sound comes from the clip-sound track', () => {
    let n = 0
    const p = detachSound(proj([{}, { volume: 0.5 }]), 'c1', () => `s${++n}`)!
    const plan = buildPlan(p)
    const sound = plan.audio.find((a) => a.clipId !== 'c0')!
    expect(plan.audio.some((a) => a.clipId === 'c1')).toBe(false)
    expect(sound).toMatchObject({ startFrame: 96, frames: 96, volume: 0.5, crossfadeInFrames: 0 })
  })

  test('a detached sound still crossfades at its picture\'s transition', () => {
    let n = 0
    const faded = setTransition(proj([{}, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!
    const in2 = buildPlan(detachSound(faded, 'c1', () => `s${++n}`)!)
    const s2 = in2.audio.find((a) => a.role === 'clip-sound')!
    expect(audioFades(in2, s2).inSec).toBe(0.5)
    const out1 = buildPlan(detachSound(faded, 'c0', () => `t${++n}`)!)
    const s1 = out1.audio.find((a) => a.role === 'clip-sound')!
    expect(audioFades(out1, s1)).toEqual({ inSec: 0, outSec: 0.5 })
  })

  test('a video clip\'s own sound is role \'clip\'; a music clip is \'music\'', () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 'h3', startSec: 0, inSec: 0, outSec: 3, volume: 1 }] }
    const plan = buildPlan(proj([{}], [music]))
    expect(plan.audio.map((a) => [a.clipId, a.role, a.pictureId])).toEqual([['c0', 'clip', 'c0'], ['M', 'music', undefined]])
  })

  test('a clip\'s volume points reach the plan as its line', () => {
    const plan = buildPlan(proj([{ inSec: 1, outSec: 4, volumePoints: [{ atSec: 2, gain: 0.5 }, { atSec: 3, gain: 1 }] }]))
    expect(plan.audio[0].line).toEqual([{ t: 0, gain: 0.5 }, { t: 1, gain: 0.5 }, { t: 2, gain: 1 }, { t: 3, gain: 1 }])
    expect(buildPlan(proj([{}])).audio[0].line).toEqual([])
  })

  test('the project\'s sound settings reach the plan', () => {
    expect(buildPlan({ ...proj([{}]), sound: { loudness: 'tv', denoise: true } }).sound).toEqual({ loudnessLufs: -23, denoise: true })
    expect(buildPlan(proj([{}])).sound).toEqual({ loudnessLufs: null, denoise: false })
  })

  test('a muted audio track adds nothing', () => {
    const music: MovieTrack = { id: 'm', kind: 'audio', role: 'music', muted: true, clips: [{ id: 'M', assetId: 'h3', startSec: 0, inSec: 0, outSec: 3, volume: 1 }] }
    expect(buildPlan(proj([{ muted: true }], [music])).audio).toEqual([])
  })

  test('offline asset is reported', () => {
    const plan = buildPlan(proj([{}, { assetId: 'ltx' }], [], [h3, { ...ltx, offline: true }, pic]))
    expect(plan.missing).toEqual(['Knight'])
    expect(plan.video[1].assetPath).toBe('')
  })

  test('a size override keeps frame counts but changes width/height', () => {
    const plan = buildPlan(proj([{}]), { width: 1920, height: 1080, fps: 24 })
    expect([plan.width, plan.height, plan.video[0].frames]).toEqual([1920, 1080, 96])
  })

  test('an fps override recomputes frames without gaps between clips', () => {
    const plan = buildPlan(setTransition(proj([{ outSec: 97 / 24 }, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!, { width: 1280, height: 720, fps: 30 })
    const [a, b] = plan.video
    expect(b.startFrame).toBe(a.startFrame + a.frames - b.transitionIn!.frames)
    expect(plan.durationFrames).toBe(b.startFrame + b.frames)
  })

  test('still pictures are image layers', () => {
    expect(buildPlan(proj([{ assetId: 'pic', outSec: 2 }])).video[0]).toMatchObject({ kind: 'image', frames: 48 })
  })
})

describe('windowPlan (Check this frame)', () => {
  test('a frame in a plain clip keeps only that clip, from its source time', () => {
    const plan = buildPlan(proj([{}, {}]))
    const w = windowPlan(plan, 30, 30)
    expect(w.durationFrames).toBe(1)
    expect(w.video).toHaveLength(1)
    expect(w.video[0]).toMatchObject({ clipId: 'c0', startFrame: 0, frames: 1, srcInSec: 30 / 24 })
    expect(w.audio).toEqual([])
  })

  test('a window that starts with a fade keeps both clips and the fade', () => {
    const plan = buildPlan(setTransition(proj([{}, {}]), 'c1', { kind: 'fade', durationSec: 0.5 })!)
    const w = windowPlan(plan, 84, 95)
    expect(w.video.map((v) => [v.clipId, v.startFrame, v.frames, v.transitionIn?.frames])).toEqual([['c0', 0, 12, undefined], ['c1', 0, 12, 12]])
    expect(w.video[0].srcInSec).toBeCloseTo(84 / 24)
  })
})

describe('speed in the plan (part 4)', () => {
  test('a 2x clip plans its frames from one segment of rate 2', () => {
    const v = buildPlan(proj([{ speed: { rate: 2 } }])).video[0]
    expect(v.frames).toBe(48)
    expect(v.segments).toEqual([{ startFrame: 0, frames: 48, fileSec: 0, rate: 2 }])
  })

  test("pickTime holds a freeze's frame", () => {
    const v = buildPlan(proj([{ freezes: [{ atSec: 2, durationSec: 2 }] }])).video[0]
    expect(v.frames).toBe(144)
    expect(pickTime(v, 48, 24)).toBeCloseTo(2.001, 9)
    expect(pickTime(v, 95, 24)).toBeCloseTo(2.001, 9)
    expect(pickTime(v, 96, 24)).toBeCloseTo(2 + 0.5 / 24 - 50e-6, 9)
  })

  test('pickTime of a linear clip is unchanged', () => {
    const v = buildPlan(proj([{ inSec: 1, outSec: 5 }])).video[0]
    expect(v.segments).toBeUndefined()
    expect(pickTime(v, 10, 24)).toBeCloseTo(1 + 10.5 / 24 - 1e-6, 12)
  })

  test('a reversed clip read from its source walks the file backwards and says so', () => {
    const plan = buildPlan(proj([{ inSec: 1, outSec: 5, speed: { rate: 1, reverse: true } }]))
    const v = plan.video[0]
    expect(v.dir).toBe(-1)
    expect(pickTime(v, 0, 24)).toBeCloseTo(5 - (0.5 / 24 - 50e-6), 9)
    expect(plan.pending).toContain('Play backwards is being made')
  })

  test('windowPlan inside a curve keeps the segments and skips into them', () => {
    const plan = buildPlan(proj([{ speed: { rate: 1, curve: { preset: 'hero', points: CURVE_PRESETS.hero } } }]))
    const w = windowPlan(plan, 30, 30)
    expect(w.video[0]).toMatchObject({ startFrame: 0, frames: 1, skipFrames: 30 })
    expect(w.video[0].segments).toEqual(plan.video[0].segments)
    expect(pickTime(w.video[0], 0, 24)).toBe(pickTime(plan.video[0], 30, 24))
  })

  test("a retimed clip's sound waits for its made file (part 7: a stand-in plays meanwhile)", () => {
    const plan = buildPlan(proj([{ speed: { rate: 2 } }, {}]))
    expect(plan.audio.map((a) => [a.clipId, !!a.standIn])).toEqual([['c0', true], ['c1', false]])
    expect(plan.pending).toContain('The sound of a speed change is being made')
  })
})

describe('made files in the plan (part 4)', () => {
  test('a ready reversed file is read forwards from playback 0', () => {
    const p = proj([{ inSec: 1, outSec: 5, speed: { rate: 1, reverse: true } }])
    const { picture } = clipNeeds(p.tracks[0].clips[0], h3, 24)
    const plan = buildPlan(p, undefined, { [specKey(picture!)]: '/cache/r.mp4' })
    const v = plan.video[0]
    expect([v.assetPath, v.dir, v.segments![0].fileSec]).toEqual(['/cache/r.mp4', undefined, 0])
    expect(plan.pending).not.toContain('Play backwards is being made')
  })

  test('a stabilised clip plays its source until its file is made, and says so', () => {
    const p = proj([{ frame: { mode: 'fit', stabilise: true } }])
    const plan = buildPlan(p)
    expect([plan.video[0].assetPath, plan.pending]).toEqual(['/o/Rooftop.mp4', ['Stabilise is being made']])
    const { picture } = clipNeeds(p.tracks[0].clips[0], h3, 24)
    const ready = buildPlan(p, undefined, { [specKey(picture!)]: '/cache/s.mp4' })
    expect([ready.video[0].assetPath, ready.video[0].srcInSec, ready.pending]).toEqual(['/cache/s.mp4', 0, []])
  })

  test("a ready sound file is the clip's sound, its volume line in output time", () => {
    const p = proj([{ speed: { rate: 2 }, volumePoints: [{ atSec: 2, gain: 0.5 }] }])
    const { sound } = clipNeeds(p.tracks[0].clips[0], h3, 24)
    const plan = buildPlan(p, undefined, { [specKey(sound!)]: '/cache/s.wav' })
    const a = plan.audio[0]
    expect([a.assetPath, a.srcInSec, a.frames, a.role]).toEqual(['/cache/s.wav', 0, 48, 'clip'])
    expect(a.line).toContainEqual({ t: 1, gain: 0.5 })
    expect(plan.pending).toEqual([])
  })
})

describe('framing in the plan (part 4)', () => {
  test("a quarter turn swaps the picture's size", () => {
    const v = buildPlan(proj([{ frame: { mode: 'fit', turn: 1, mirror: true } }])).video[0]
    expect([v.srcWidth, v.srcHeight, v.view]).toEqual([544, 800, { turn: 1, mirror: true }])
    expect(buildPlan(proj([{}])).video[0].view).toBeUndefined()
  })

  test("a hand crop is even and of the project's shape", () => {
    const wide: MovieAsset = { ...h3, id: 'wide', width: 1920, height: 1080 }
    const v = buildPlan(proj([{ assetId: 'wide', frame: { mode: 'crop', crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } }], [], [wide])).video[0]
    expect([v.frame, v.cropPx]).toEqual(['crop', { x: 480, y: 270, w: 960, h: 540 }])
  })

  test("a follow line maps media time through the clip's speed", () => {
    const tall = (p: MovieProject): MovieProject => ({ ...p, settings: { ...p.settings, width: 720, height: 1280, shape: '9:16' } })
    const path = [{ atSec: 0, x: 0.2, y: 0.5 }, { atSec: 4, x: 0.8, y: 0.5 }]
    const v = buildPlan(tall(proj([{ speed: { rate: 2 }, frame: { mode: 'fill', followFace: { path } } }]))).video[0]
    const dw = frameBox('fill', 800, 544, 720, 1280).dw
    expect(v.follow!.axis).toBe('x')
    expect(v.follow!.line.find((p) => p.t === 24)!.gain).toBeCloseTo(0.5 * dw - 360, 6)
    expect(pictureBox(v, 24, 720, 1280).ox).toBe(-followOffset(v.follow!, 24, dw, 720))
  })

  test('windowPlan moves the follow line with the window', () => {
    const tall = (p: MovieProject): MovieProject => ({ ...p, settings: { ...p.settings, width: 720, height: 1280, shape: '9:16' } })
    const path = [{ atSec: 0, x: 0.2, y: 0.5 }, { atSec: 4, x: 0.8, y: 0.5 }]
    const plan = buildPlan(tall(proj([{ frame: { mode: 'fill', followFace: { path } } }])))
    const w = windowPlan(plan, 40, 40)
    expect(pictureBox(w.video[0], 0, 720, 1280)).toEqual(pictureBox(plan.video[0], 40, 720, 1280))
  })

  test('a hand crop fills the whole frame; its grade too', () => {
    const v = buildPlan(proj([{ frame: { mode: 'crop', crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }, grade: { ...defaultGrade(), look: { id: 'noir', intensity: 1 } } }])).video[0]
    expect(pictureBox(v, 0, 1280, 720)).toEqual({ dw: 1280, dh: 720, ox: 0, oy: 0 })
    expect(v.grade!.box).toEqual({ w: 1280, h: 720 })
  })
})

describe('a windowed Smooth file (final review #10)', () => {
  test('maps media time from the start of its window', () => {
    const p = proj([{ inSec: 1.5, outSec: 3.5, speed: { rate: 0.5, slow: 'rife' } }])
    const { picture } = clipNeeds(p.tracks[0].clips[0], h3, 24)
    const v = buildPlan(p, undefined, { [specKey(picture!)]: '/cache/smooth.mp4' }).video[0]
    expect([v.assetPath, v.segments![0].fileSec]).toEqual(['/cache/smooth.mp4', 0.5])
  })
})

describe('titles in the plan', () => {
  const titleTrack = (hidden = false): MovieTrack => ({ id: 't', kind: 'text', hidden, clips: [{
    id: 'T', assetId: '', startSec: 1, inSec: 0, outSec: 3, volume: 1, fadeInSec: 0.5, fadeOutSec: 0.5, title: { ...DEFAULT_TITLE, text: 'Hi' }, linkedTo: 'c0',
  }] })

  test('a title gives its frames and fades', () => {
    const p = buildPlan(proj([{}, {}], [titleTrack()]))
    expect(p.titles).toEqual([{ clipId: 'T', spec: { ...DEFAULT_TITLE, text: 'Hi' }, startFrame: 24, frames: 72, fadeInFrames: 12, fadeOutFrames: 12 }])
  })

  test('a hidden text track gives no titles; a title past the video end is cut at it', () => {
    expect(buildPlan(proj([{}], [titleTrack(true)])).titles).toEqual([])
    const late = titleTrack()
    late.clips[0] = { ...late.clips[0], startSec: 3 }
    expect(buildPlan(proj([{}], [late])).titles![0]).toMatchObject({ startFrame: 72, frames: 24 })
  })

  test('titleAlpha is the export fade: rising over the fade in, falling over the fade out, 0 outside', () => {
    const t = { clipId: 'T', spec: DEFAULT_TITLE, startFrame: 24, frames: 72, fadeInFrames: 12, fadeOutFrames: 12 }
    expect(titleAlpha(t, 23)).toBe(0)
    expect(titleAlpha(t, 24)).toBe(0)
    expect(titleAlpha(t, 30)).toBeCloseTo(0.5, 9)
    expect(titleAlpha(t, 50)).toBe(1)
    expect(titleAlpha(t, 95)).toBeCloseTo(1 / 12, 9)
    expect(titleAlpha(t, 96)).toBe(0)
  })

  test('Check this frame moves titles with its window', () => {
    const p = buildPlan(proj([{}, {}], [titleTrack()]))
    expect(windowPlan(p, 30, 30).titles).toEqual([{ ...p.titles![0], startFrame: -6 }])
    expect(windowPlan(p, 0, 10).titles).toEqual([])
  })
})
