import { describe, expect, test } from 'vitest'
import type { MovieProject } from '@/types/movie'
import { advancedOnly, commonTransition } from './advanced-only'
import { addTitle, detachSound, relayoutVideo, replaceSound, setStartTitle, setTitle, setTransition, setTransitionEverywhere, startTitle } from './timeline'
import { defaultGrade } from './grade'
import type { ClipGrade } from '@/types/movie'

function proj(n = 3): MovieProject {
  return relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true }],
    tracks: [{ id: 'v', kind: 'video', clips: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 })) }],
  })
}
const fade = { kind: 'fade' as const, durationSec: 0.5 }

describe('advancedOnly', () => {
  test('uniform transitions report nothing', () => {
    expect(advancedOnly(proj())).toEqual([])
    expect(advancedOnly(setTransitionEverywhere(proj(), fade))).toEqual([])
  })

  test('one different transition is reported on its clip', () => {
    const p = setTransition(setTransitionEverywhere(proj(4), fade), 'c2', { kind: 'wipeleft', durationSec: 1 })!
    expect(advancedOnly(p)).toEqual([{ clipId: 'c2', label: 'Own transition · set in Advanced' }])
    expect(commonTransition(p)).toEqual(fade)
  })

  test('a detached sound is reported', () => {
    let n = 0
    const p = detachSound(proj(), 'c1', () => `s${++n}`)!
    expect(advancedOnly(p)).toEqual([{ clipId: 'c1', label: 'Sound on its own track · set in Advanced' }])
  })

  test('a clip’s fades are reported; its level, mute and Fill are Simple’s (Volume, part 3; Turn & crop, part 4)', () => {
    const p = proj()
    const v = p.tracks[0]
    p.tracks[0] = { ...v, clips: v.clips.map((c, i) => [c, { ...c, muted: true }, { ...c, volume: 0.5, fadeInSec: 0.3, frame: { mode: 'fill' as const } }][i]) }
    expect(advancedOnly(p)).toEqual([{ clipId: 'c2', label: 'Sound fades · set in Advanced' }])
  })

  test('the sound dip a Film Studio cut set is not reported; a fade the patron changed is (story-map joins)', () => {
    const p = proj(2)
    p.assets = [{ ...p.assets[0], shot: { node: 'n', id: 't', name: 'N', index: 1, take: 1, takes: 1, picked: true, soundIn: 0.15, soundOut: 0.15 } }]
    const v = p.tracks[0]
    p.tracks[0] = { ...v, clips: v.clips.map((c, i) => (i === 0 ? { ...c, fadeInSec: 0.15, fadeOutSec: 0.15 } : { ...c, fadeInSec: 0.15, fadeOutSec: 0.5 })) }
    expect(advancedOnly(p)).toEqual([{ clipId: 'c1', label: 'Sound fades · set in Advanced' }])
  })

  test('a locked track, or a muted one Simple’s sound choice does not show, is reported once', () => {
    const p = proj()
    p.tracks[0] = { ...p.tracks[0], muted: true, locked: true }
    p.tracks.push({ id: 'vo', kind: 'audio', role: 'voice', muted: true, clips: [] }, { id: 'mu', kind: 'audio', role: 'music', muted: true, clips: [] })
    expect(advancedOnly(p)).toEqual([
      { clipId: null, label: 'Video track locked · set in Advanced' },
      { clipId: null, label: 'Voice track muted · set in Advanced' },
    ])
  })

  describe('sound (part 3)', () => {
    const sounds = (): MovieProject => {
      const p = proj()
      return {
        ...p,
        assets: [...p.assets,
          { id: 's', kind: 'audio', source: 'imported', path: '/s.mp3', filename: 's.mp3', durationSec: 30, hasAudio: true },
          { id: 't', kind: 'audio', source: 'recorded', path: '/t.wav', filename: 't.wav', durationSec: 3, hasAudio: true }],
      }
    }

    test('each sound setting Simple cannot change is reported once', () => {
      const p = sounds()
      p.tracks[0] = { ...p.tracks[0], clips: p.tracks[0].clips.map((c, i) => (i === 0 ? { ...c, volumePoints: [{ atSec: 1, gain: 0.5 }] } : c)) }
      p.tracks.push(
        { id: 'mu', kind: 'audio', role: 'music', clips: [
          { id: 'M1', assetId: 's', startSec: 0, inSec: 0, outSec: 6, volume: 1, volumePoints: [{ atSec: 2, gain: 0.3 }] },
          { id: 'M2', assetId: 's', startSec: 6, inSec: 0, outSec: 6, volume: 1 },
        ] },
        { id: 'vo', kind: 'audio', role: 'voice', clips: [
          { id: 'T1', assetId: 't', startSec: 1, inSec: 0, outSec: 3, volume: 1 }, { id: 'T2', assetId: 't', startSec: 5, inSec: 0, outSec: 3, volume: 1 }] },
      )
      p.sound = { loudness: 'podcast', denoise: true }
      expect(advancedOnly(p).filter((c) => c.clipId === null || c.label.includes('line'))).toEqual([
        { clipId: 'c0', label: 'Volume line · set in Advanced' },
        { clipId: 'M1', label: 'Volume line · set in Advanced' },
        { clipId: null, label: 'Several music clips · set in Advanced' },
        { clipId: null, label: 'Voice · set in Advanced' },
        { clipId: null, label: 'Remove hiss and hum · set in Advanced' },
        { clipId: null, label: 'Loudness: Podcast · set in Advanced' },
      ])
    })

    test('a replaced sound is reported as such, not as a detached one', () => {
      const p = replaceSound(sounds(), 'c1', 's', () => 'x')!
      expect(advancedOnly(p)).toEqual([{ clipId: 'c1', label: 'Sound from another file · set in Advanced' }])
    })

    test('what Simple shows but cannot change is reported: a muted music clip, its own ducking, a loose clip-sound clip', () => {
      const p = sounds()
      p.tracks.push(
        { id: 'cs', kind: 'audio', role: 'clip-sound', clips: [{ id: 'L', assetId: 's', startSec: 2, inSec: 0, outSec: 3, volume: 1 }] },
        { id: 'mu', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 0.45, muted: true,
          ducking: { on: true, listensTo: ['voice'], reduceDb: 9 } }] },
      )
      expect(advancedOnly(p)).toEqual([
        { clipId: 'M', label: 'Music muted · set in Advanced' },
        { clipId: 'M', label: 'Quieter when people talk: its own settings · set in Advanced' },
        { clipId: 'L', label: 'Sound clip on the Clip sound track · set in Advanced' },
      ])
    })

    test('a muted Clip sound track is Simple’s under Only music, Advanced’s otherwise', () => {
      const p = sounds()
      p.tracks.push({ id: 'cs', kind: 'audio', role: 'clip-sound', muted: true, clips: [] })
      expect(advancedOnly(p)).toEqual([{ clipId: null, label: 'Clip sound track muted · set in Advanced' }])
      p.tracks[0] = { ...p.tracks[0], muted: true }
      expect(advancedOnly(p)).toEqual([])
    })

    test('duck points alone are not reported; Online loudness and one music clip are Simple’s', () => {
      const p = sounds()
      p.tracks.push({ id: 'mu', kind: 'audio', role: 'music', clips: [{ id: 'M', assetId: 's', startSec: 0, inSec: 0, outSec: 12, volume: 0.45,
        ducking: { on: true, listensTo: ['voice', 'clip-sound'], reduceDb: 12 }, volumePoints: [{ atSec: 2, gain: 0.1, duck: true }] }] })
      p.sound = { loudness: 'online' }
      expect(advancedOnly(p)).toEqual([])
    })
  })

  describe('colour', () => {
    const graded = (grades: (ClipGrade | undefined)[]): MovieProject => {
      const p = proj(grades.length)
      p.tracks[0] = { ...p.tracks[0], clips: p.tracks[0].clips.map((c, i) => (grades[i] ? { ...c, grade: grades[i] } : c)) }
      return p
    }
    const CHIP = 'Colour settings · set in Advanced'

    test('a look and a match are not Advanced-only', () => {
      const g = { ...defaultGrade(), look: { id: 'vivid', intensity: 0.6 }, match: { gain: [1.1, 1, 0.9] as [number, number, number], offset: [0, 0.01, 0] as [number, number, number] } }
      expect(advancedOnly(graded([g, g]))).toEqual([])
    })

    test('a curve, a slider, the mixer or a LUT is reported once per clip', () => {
      const d = defaultGrade()
      const curve = { ...d, curve: { ...d.curve, rgb: [{ x: 0, y: 0 }, { x: 128, y: 150 }, { x: 255, y: 255 }] } }
      const slider = { ...d, look: { id: 'vivid', intensity: 1 }, adjustments: { ...d.adjustments, clarity: 20, exposure: 0.3 } }
      const mixer = { ...d, hsl: { ...d.hsl, blue: { ...d.hsl.blue, sat: -30 } } }
      const lut = { ...d, lut: { file: 'x.cube', name: 'X', strength: 1 } }
      const wheels = { ...d, wheels: { ...d.wheels, shadows: { hue: 200, sat: 20, lum: 0 } } }
      expect(advancedOnly(graded([curve, slider, mixer, lut, wheels, undefined]))).toEqual(
        ['c0', 'c1', 'c2', 'c3', 'c4'].map((clipId) => ({ clipId, label: CHIP })))
    })
  })
})

describe('speed and framing chips (part 4)', () => {
  const one = (extra: Partial<MovieProject['tracks'][0]['clips'][0]>) => {
    const p = proj(1)
    p.tracks[0] = { ...p.tracks[0], clips: [{ ...p.tracks[0].clips[0], ...extra }] }
    return advancedOnly(p).map((x) => x.label)
  }
  test('a filled clip is no chip any more, nor a turn, a mirror, a same speed, backwards or a followed face', () => {
    expect(one({ frame: { mode: 'fill', turn: 1, mirror: true, followFace: {} }, speed: { rate: 2, reverse: true } })).toEqual([])
  })
  test('a speed curve is reported', () => {
    expect(one({ speed: { rate: 1, curve: { preset: 'hero', points: [{ at: 0, rate: 1 }, { at: 1, rate: 2 }] } } })).toEqual(['Speed curve · set in Advanced'])
  })
  test('frozen frames are reported', () => {
    expect(one({ freezes: [{ atSec: 1, durationSec: 2 }] })).toEqual(['Frozen frames · set in Advanced'])
  })
  test('blended or smooth slow parts are reported', () => {
    expect(one({ speed: { rate: 0.5, slow: 'blend' } })).toEqual(['Slow parts: Blend · set in Advanced'])
    expect(one({ speed: { rate: 0.5, slow: 'rife' } })).toEqual(['Slow parts: Smooth (RIFE) · set in Advanced'])
  })
  test('a pitch not kept is reported', () => {
    expect(one({ speed: { rate: 2, keepPitch: false } })).toEqual(['Pitch not kept · set in Advanced'])
  })
  test('a hand crop and Stabilise are reported', () => {
    expect(one({ frame: { mode: 'crop', crop: { x: 0, y: 0, w: 1, h: 1 } } })).toEqual(['Cropped by hand · set in Advanced'])
    expect(one({ frame: { mode: 'fit', stabilise: true } })).toEqual(['Stabilised · set in Advanced'])
  })
})

describe('titles (part 5)', () => {
  const ids = () => { let n = 0; return () => `N${++n}` }
  test("Simple's title at the start raises no chip", () => {
    expect(advancedOnly(setStartTitle(proj(), 'The last rooftop', ids())!)).toEqual([])
  })
  test('more titles, a start title with its own style, and hidden titles are reported', () => {
    let p = setStartTitle(proj(), 'Rooftop', ids())!
    p = addTitle(p, 5, 24, ids())!.project
    expect(advancedOnly(p).map((x) => x.label)).toEqual(['1 more title · set in Advanced'])
    p = addTitle(p, 9, 24, () => 'X')!.project
    expect(advancedOnly(p).map((x) => x.label)).toEqual(['2 more titles · set in Advanced'])
    const own = setTitle(setStartTitle(proj(), 'Rooftop', () => 'S')!, 'S', { edge: 'outline' })!
    expect(advancedOnly(own).map((x) => x.label)).toEqual(['Title style · set in Advanced'])
    const hidden = { ...own, tracks: own.tracks.map((t) => (t.kind === 'text' ? { ...t, hidden: true } : t)) }
    expect(advancedOnly(hidden).map((x) => x.label)).toContain('Text track hidden · set in Advanced')
  })
})

describe('setStartTitle', () => {
  test('adds the title at 0, changes only its words, and an empty text removes it', () => {
    const one = setStartTitle(proj(), 'The last rooftop', () => 'S')!
    expect(startTitle(one)).toMatchObject({ id: 'S', startSec: 0, title: { text: 'The last rooftop' } })
    const two = setStartTitle(one, 'Rooftop', () => 'Z')!
    expect(startTitle(two)).toMatchObject({ id: 'S', title: { text: 'Rooftop' } })
    expect(startTitle(setStartTitle(two, '', () => 'Z')!)).toBeUndefined()
    expect(setStartTitle(proj(), '', () => 'Z')).toBeNull()
  })
})
