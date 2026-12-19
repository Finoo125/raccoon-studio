import { beforeEach, describe, expect, it, vi } from 'vitest'
import { titleAlpha, type RenderPlan } from '@/lib/video-edit/plan'
import { DEFAULT_TITLE } from '@/lib/video-edit/title'

// The engine's outside world, faked: what is drawn, which decodes finish when, and which sound graphs start and stop.
const drawn: string[] = []
const drawnTitles: { image: unknown; alpha: number }[][] = []
let compositorsMade = 0
vi.mock('./compositor', () => ({
  createCompositor: () => (compositorsMade++, {
    draw: (_out: unknown, a: { frame: string } | null, _b: unknown, _f: unknown, titles?: { image: unknown; alpha: number }[]) => {
      drawn.push(a?.frame ?? 'none')
      drawnTitles.push(titles ?? [])
    },
    readPixels: () => new Uint8Array(), resize: () => {}, setColorFix: () => {}, setSplit: () => {}, dispose: () => {},
  }),
}))
const decodeDelay = new Map<number, Promise<void>>() // source second (rounded) → when its decode finishes
/** Decoders alive now, every frame asked for (`path@t`), frames released, and files whose decode fails. */
const dec = { live: 0, asked: [] as string[], released: 0, failing: new Set<string>() }
vi.mock('./decoder', () => {
  class Dec {
    private closed = false
    constructor(private path = '') { dec.live++ }
    async frameAt(t: number) {
      dec.asked.push(`${this.path}@${t}`)
      await (decodeDelay.get(Math.floor(t)) ?? Promise.resolve())
      if (this.closed) throw new Error('InvalidStateError: the decoder was closed')
      if (dec.failing.has(this.path)) throw new Error('This file could not be decoded')
      return { source: `frame@${Math.floor(t)}`, turns: 0, release: () => { dec.released++ } }
    }
    dispose() { dec.live--; this.closed = true }
  }
  return { ClipDecoder: Dec, StillDecoder: Dec }
})
const scheduled: { stopped: boolean; from: number; plan: unknown; paths: string[] }[] = []
/** Every sound file decoded (in order), and the files whose sound fails to decode. */
const sound = { asked: [] as string[], failing: new Set<string>() }
vi.mock('./audio', () => ({
  decodeSound: async (_ctx: unknown, path: string) => { sound.asked.push(path); return sound.failing.has(path) ? null : {} },
  scheduleAudio: (_ctx: unknown, plan: unknown, from: number, buffers: Map<string, unknown>) => {
    const s = { stopped: false, from, plan, paths: [...buffers.keys()] }
    scheduled.push(s)
    return () => { s.stopped = true }
  },
}))

// Titles' pictures (drawn by the browser's canvas in the app) stand in as their clip ids.
vi.mock('./title-images', () => ({
  TitleImages: class {
    prepare() {}
    get(t: { clipId: string }) { return { image: `title:${t.clipId}`, box: { x: 0, y: 0, w: 10, h: 10 } } }
  },
}))

let resume: () => void = () => {}
const audioNode = () => ({ connect: () => {}, disconnect: () => {} })
let audio: { currentTime: number } = { currentTime: 0 }
const biquads: { type: string; Q: { value: number } }[] = []
vi.stubGlobal('AudioContext', class {
  currentTime = 0
  constructor() { audio = this } // eslint-disable-line @typescript-eslint/no-this-alias
  destination = audioNode()
  resume() { return new Promise<void>((r) => { resume = r }) }
  close() { return Promise.resolve() }
  createGain() { return { ...audioNode(), gain: { value: 1 } } }
  createChannelSplitter() { return audioNode() }
  createAnalyser() { return { ...audioNode(), fftSize: 0, getFloatTimeDomainData: () => {} } }
  createBiquadFilter() { const f = { ...audioNode(), type: '', frequency: { value: 0 }, gain: { value: 0 }, Q: { value: 0 } }; biquads.push(f); return f }
})
vi.stubGlobal('requestAnimationFrame', () => 0)
vi.stubGlobal('cancelAnimationFrame', () => {})

const { PreviewEngine } = await import('./preview-engine')

const plan: RenderPlan = {
  width: 1280, height: 720, fps: 1, durationFrames: 100, missing: [], pending: [], sound: { loudnessLufs: null, denoise: false },
  video: [{ clipId: 'A', assetPath: '/a.mp4', kind: 'video', name: 'A', startFrame: 0, frames: 100, srcInSec: 0, srcWidth: 1280, srcHeight: 720, frame: 'fit' }],
  audio: [{ clipId: 'A', assetPath: '/a.mp4', startFrame: 0, frames: 100, srcInSec: 0, volume: 1, fadeInSec: 0, fadeOutSec: 0, crossfadeInFrames: 0, role: 'clip', line: [], pictureId: 'A' }],
}
/** Long enough for the engine's sound restart (debounced 120 ms) to have run. */
const settle = () => new Promise((r) => setTimeout(r, 200))
const later = () => { let done!: () => void; const p = new Promise<void>((r) => { done = r }); return { p, done } }

describe('PreviewEngine', () => {
  beforeEach(() => { drawn.length = 0; drawnTitles.length = 0; scheduled.length = 0; decodeDelay.clear() })

  it('draws a title on its frames at the export fade, and not outside them', async () => {
    const T = { clipId: 'T', spec: DEFAULT_TITLE, startFrame: 10, frames: 20, fadeInFrames: 4, fadeOutFrames: 4 }
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan({ ...plan, titles: [T] }, 'full')
    await e.seek(12)
    expect(drawnTitles.at(-1)).toEqual([expect.objectContaining({ image: 'title:T', alpha: titleAlpha(T, 12) })])
    expect(titleAlpha(T, 12)).toBeCloseTo(0.5, 9)
    await e.seek(5)
    expect(drawnTitles.at(-1)).toEqual([])
    await e.seek(30)
    expect(drawnTitles.at(-1)).toEqual([])
  })

  it('ends a scrub on the last seek even when an earlier one decodes slower (review I7)', async () => {
    const reported: number[] = []
    const e = new PreviewEngine({} as HTMLCanvasElement, (f) => reported.push(f))
    e.setPlan(plan, 'full')
    const slow = later()
    decodeDelay.set(10, slow.p)
    const first = e.seek(10)
    await e.seek(20)
    slow.done()
    await first
    expect([e.frame, reported.at(-1), drawn.at(-1)]).toEqual([20, 20, 'frame@20'])
  })

  it('a pause while play waits for the sound leaves no sound playing (review I5)', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    const playing = e.shuttle(1)
    e.pause()
    resume()
    await playing
    expect(scheduled.filter((s) => !s.stopped)).toHaveLength(0)
    expect(e.playing).toBe(false)
  })

  it('an edit while playing reschedules the sound from the current frame', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    await e.seek(5)
    const playing = e.shuttle(1)
    resume()
    await playing
    expect(scheduled.map((s) => s.from)).toEqual([5])
    e.setPlan({ ...plan, audio: [{ ...plan.audio[0], volume: 0.5 }] }, 'full')
    await settle()
    expect(scheduled.map((s) => [s.from, s.stopped])).toEqual([[5, true], [5, false]])
    e.pause()
  })

  it('edits faster than the lead (a slider drag) keep the picture going and reschedule the sound once, where it is', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    await e.seek(5)
    const playing = e.shuttle(1)
    resume()
    await playing
    audio.currentTime = 3.05 // three seconds of play since the sound started (at 0.05)
    const last = { ...plan, audio: [{ ...plan.audio[0], volume: 0.2 }] }
    for (const v of [0.5, 0.4, 0.3]) e.setPlan({ ...plan, audio: [{ ...plan.audio[0], volume: v }] }, 'full')
    e.setPlan(last, 'full')
    await settle()
    expect(scheduled).toHaveLength(2)
    expect(scheduled[1].plan).toBe(last)
    expect(scheduled[1].from).toBeCloseTo(5 + 3 + 0.05, 6) // the frame on screen when the new sound starts
    e.pause()
    audio.currentTime = 0
  })

  it('a plan change while the first sound loads plays the newest plan once', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    const playing = e.shuttle(1)
    const next = { ...plan, audio: [{ ...plan.audio[0], volume: 0.5 }] }
    e.setPlan(next, 'full')
    await settle() // a restart for the edit gets its sound ready before the first play's (the reviewer's order)
    resume()
    await playing
    await settle()
    expect(scheduled.filter((s) => !s.stopped).map((s) => s.plan)).toEqual([next])
    e.pause()
    expect(scheduled.filter((s) => !s.stopped)).toHaveLength(0)
  })

  it('an edit while paused schedules nothing', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    e.setPlan({ ...plan, audio: [{ ...plan.audio[0], volume: 0.5 }] }, 'full')
    await new Promise((r) => setTimeout(r, 0))
    expect(scheduled).toHaveLength(0)
  })

  it('two plays in a row start one sound, and pause stops it (review I5)', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(plan, 'full')
    const one = e.shuttle(1)
    const resumeFirst = resume
    const two = e.shuttle(1)
    resumeFirst()
    resume()
    await Promise.all([one, two])
    e.pause()
    expect(scheduled.filter((s) => !s.stopped)).toHaveLength(0)
    expect(scheduled).toHaveLength(1)
  })
})

describe('the loudness meter (part 7 review)', () => {
  it("K-weighting's high-pass has BS.1770's Q 0.5003, given in dB as Web Audio reads a high-pass Q", () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    ;(e as unknown as { ensureAudio(): unknown }).ensureAudio()
    const hp = biquads.filter((b) => b.type === 'highpass').at(-1)!
    expect(hp.Q.value).toBeCloseTo(20 * Math.log10(0.5003), 3)
  })
})

/** n clips of 5 frames each (1 fps), each its own file; `fade`: clip i+1 fades in over 2 frames. */
function clips(n: number, fade = false): RenderPlan {
  const video = Array.from({ length: n }, (_, i) => ({
    clipId: `c${i}`, assetPath: `/c${i}.mp4`, kind: 'video' as const, name: `Take ${i}`, startFrame: i * (fade ? 3 : 5), frames: 5,
    srcInSec: 0, srcWidth: 1280, srcHeight: 720, frame: 'fit' as const,
    ...(fade && i > 0 ? { transitionIn: { kind: 'fade' as const, frames: 2 } } : {}),
  }))
  const last = video[n - 1]
  return { ...plan, durationFrames: last.startFrame + last.frames, video, audio: [] }
}

describe('long films in the preview (long-film round, items 18, 22)', () => {
  beforeEach(() => { dec.live = 0; dec.asked.length = 0; dec.released = 0; dec.failing.clear() })

  it('drawing through 20 clips keeps at most 6 decoders open', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(clips(20), 'full')
    for (let f = 0; f < 100; f += 5) await e.seek(f)
    expect(dec.live).toBeLessThanOrEqual(6)
    await e.seek(0) // a clip closed earlier opens again
    expect(drawn.at(-1)).toBe('frame@0')
  })

  it('a stale draw whose decoder was closed meanwhile ends quietly (a scrub across many clips)', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(clips(10), 'full')
    const slow = later()
    decodeDelay.set(2, slow.p)
    const first = e.seek(2) // clip c0, still decoding
    for (let f = 5; f < 40; f += 5) await e.seek(f) // seven other clips: c0's decoder is closed
    slow.done()
    await expect(first).resolves.toBeUndefined()
    expect(drawn.at(-1)).toBe('frame@0')
  })

  it('a decode error while playing pauses and reports the clip by name, with no unhandled rejection', async () => {
    const errors: string[] = []
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    let ms = 1000
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (ms += 1000))
    try {
      const e = new PreviewEngine({} as HTMLCanvasElement, () => {}, () => {}, (m) => errors.push(m))
      e.setPlan(clips(3), 'full')
      e.frame = 4
      dec.failing.add('/c1.mp4')
      await e.shuttle(2) // silent shuttle: one loop tick lands in clip c1
      await settle()
      expect(errors).toEqual(['Take 1 could not be played: This file could not be decoded'])
      expect(e.playing).toBe(false)
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
      process.off('unhandledRejection', unhandled)
    }
  })

  it("the next clip's decoder is asked for its first frame a second before the cut", async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(clips(3), 'full')
    await e.preloadNext(4) // clip c1 starts at frame 5, one second (1 fps) later
    expect(dec.asked.some((a) => a.startsWith('/c1.mp4@'))).toBe(true)
    dec.asked.length = 0
    await e.preloadNext(2) // more than a second before the cut: nothing yet
    expect(dec.asked).toEqual([])
  })

  it("when one layer's decode fails, the other layer's frame is released", async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(clips(2, true), 'full')
    dec.failing.add('/c1.mp4')
    await expect(e.drawAt(3)).rejects.toThrow('could not be decoded')
    expect(dec.released).toBe(1)
  })
})

/** n sounds of 10 s each, one after another (1 fps), each its own file. */
function sounds(n: number): RenderPlan {
  const audio = Array.from({ length: n }, (_, i) => ({ ...plan.audio[0], clipId: `s${i}`, assetPath: `/s${i}.wav`, startFrame: i * 10, frames: 10, pictureId: undefined }))
  return { ...plan, durationFrames: n * 10, audio }
}

describe('sound in a window (long-film round, item 21)', () => {
  beforeEach(() => { sound.asked.length = 0; sound.failing.clear(); scheduled.length = 0; audio.currentTime = 0 })
  const play = async (e: InstanceType<typeof PreviewEngine>) => { const p = e.shuttle(1); resume(); await p }

  it('play on a 40-sound film decodes only the sounds of the next 15 s', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(sounds(40), 'full')
    await play(e)
    expect(sound.asked).toEqual(['/s0.wav', '/s1.wav'])
    expect(scheduled.at(-1)!.paths).toEqual(['/s0.wav', '/s1.wav'])
    e.pause()
  })

  it('topUpSound loads and schedules the next sounds as the clock moves, and frees old ones', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(sounds(40), 'full')
    await play(e)
    audio.currentTime = 41 // the picture is at 40.95 s
    await e.topUpSound()
    expect(sound.asked).toEqual(['/s0.wav', '/s1.wav', '/s4.wav', '/s5.wav'])
    expect(scheduled.at(-1)).toMatchObject({ stopped: false, paths: ['/s4.wav', '/s5.wav'] })
    expect(e.soundsHeld()).not.toContain('/s0.wav') // ended more than 30 s ago
    e.pause()
    expect(scheduled.every((s) => s.stopped)).toBe(true)
  })

  it('two overlapping top-ups decode each new sound once', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(sounds(40), 'full')
    await play(e)
    audio.currentTime = 41
    await Promise.all([e.topUpSound(), e.topUpSound()])
    expect(sound.asked).toEqual(['/s0.wav', '/s1.wav', '/s4.wav', '/s5.wav'])
    e.pause()
  })

  it('seeking back to the start while playing loads the first sounds again and schedules them', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    e.setPlan(sounds(40), 'full')
    await play(e)
    audio.currentTime = 41
    await e.topUpSound()
    const seeking = e.seek(0)
    for (let i = 0; i < 10; i++) { await new Promise((r) => setTimeout(r, 0)); resume() } // its play asks for the sound after the draw
    await seeking
    expect(sound.asked.filter((p) => p === '/s0.wav')).toHaveLength(2)
    expect(scheduled.at(-1)).toMatchObject({ stopped: false, from: 0 })
    expect(scheduled.at(-1)!.paths).toContain('/s0.wav')
    e.pause()
  })

  it('a sound that fails to decode is not fetched again on every edit, only on the next Play', async () => {
    const e = new PreviewEngine({} as HTMLCanvasElement, () => {})
    const p = sounds(2)
    sound.failing.add('/s0.wav')
    e.setPlan(p, 'full')
    await play(e)
    e.setPlan({ ...p, audio: p.audio.map((a) => ({ ...a, volume: 0.5 })) }, 'full')
    await settle()
    expect(sound.asked.filter((x) => x === '/s0.wav')).toHaveLength(1)
    e.pause()
    await play(e)
    expect(sound.asked.filter((x) => x === '/s0.wav')).toHaveLength(2)
    e.pause()
  })
})

describe('a graphics reset (long-film round, item 23)', () => {
  it('a lost context stops drawing and says so; a restored one makes a new compositor and redraws', async () => {
    const canvas = Object.assign(new EventTarget(), { width: 0, height: 0 }) as unknown as HTMLCanvasElement
    const errors: string[] = []
    const frames: number[] = []
    const made = compositorsMade
    const e = new PreviewEngine(canvas, (f) => frames.push(f), () => {}, (m) => errors.push(m))
    e.setPlan(plan, 'full')
    await e.seek(7)
    const lost = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true) // or the browser never gives the context back
    expect(errors).toEqual(['The graphics card was reset. The preview comes back by itself.'])
    drawn.length = 0
    expect(await e.drawAt(8)).toBe(false)
    expect(drawn).toEqual([])
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    await settle()
    expect(compositorsMade - made).toBe(2)
    expect(drawn.at(-1)).toBe('frame@7')
    expect(frames.at(-1)).toBe(7)
  })
})
