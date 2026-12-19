import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Mediabunny, faked: how often a file's track was asked for (and how many of those fail), and decode streams started. */
const mb = { trackAsks: 0, trackFails: 0, streams: 0, gate: null as Promise<void> | null, breakNextStreamAt: -1, open: 0 }
const sample = (t: number) => {
  let closed = false
  mb.open++
  return {
    timestamp: t, rotation: 0, close() { if (!closed) mb.open--; closed = true },
    toVideoFrame: () => { if (closed) throw new Error('VideoSample is closed.'); return { close() {} } },
  }
}
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  UrlSource: class {},
  Input: class {
    getPrimaryVideoTrack() { mb.trackAsks++; return mb.trackFails-- > 0 ? Promise.reject(new Error('404 Not Found')) : Promise.resolve({}) }
    dispose() {}
  },
  VideoSampleSink: class {
    samples(from: number) {
      mb.streams++
      const gate = mb.gate
      const breakAt = mb.breakNextStreamAt
      mb.breakNextStreamAt = -1
      return (async function* () {
        if (gate) await gate
        for (let i = 0; i < 50; i++) {
          if (i === breakAt) throw new Error('range read failed')
          yield sample(from + i * 0.04)
        }
      })()
    }
    async getSample(t: number) { return sample(t) }
  },
}))
const { ClipDecoder } = await import('./decoder')

describe('ClipDecoder (long-film round, items 19, 20)', () => {
  beforeEach(() => { mb.trackAsks = 0; mb.trackFails = 0; mb.streams = 0; mb.gate = null; mb.breakNextStreamAt = -1; mb.open = 0 })

  it('disposed in the middle of a decode: the decode ends without an error and no decoded frame is left open (minors round, review #24)', async () => {
    const d = new ClipDecoder('/a.mp4')
    let open!: () => void
    mb.gate = new Promise((r) => { open = r })
    const pending = d.frameAt(1)
    await new Promise((r) => setTimeout(r, 0)) // decoding, held at the gate
    d.dispose()
    open()
    const pic = await pending
    pic?.release()
    await new Promise((r) => setTimeout(r, 0))
    expect(mb.open).toBe(0)
    expect(await d.frameAt(2)).toBeNull()
  })

  it('a read that fails mid-stream is asked again from a new stream on the next call (final review #4)', async () => {
    const d = new ClipDecoder('/flaky.mp4')
    mb.breakNextStreamAt = 3
    await expect(d.frameAt(0.1)).rejects.toThrow('range read failed')
    expect(await d.frameAt(0.1)).not.toBeNull()
    expect(mb.streams).toBe(2)
  })

  it('a seek queued behind a slower one is skipped when a newer seek came', async () => {
    const d = new ClipDecoder('/a.mp4')
    let open!: () => void
    mb.gate = new Promise((r) => { open = r })
    let newest = 1
    const first = d.frameAt(0, () => newest !== 1)
    await new Promise((r) => setTimeout(r, 0)) // its turn came: it is decoding (held at the gate)
    mb.gate = null
    newest = 2
    const middle = d.frameAt(50, () => newest !== 2)
    newest = 3
    const last = d.frameAt(100, () => newest !== 3)
    open()
    expect(await first).not.toBeNull() // already decoding when the newer seeks came
    expect(await middle).toBeNull()
    expect(await last).not.toBeNull()
    expect(mb.streams).toBe(2) // the skipped seek never started a stream
  })

  it('a file that failed to open is opened again on the next call', async () => {
    mb.trackFails = 1
    const d = new ClipDecoder('/late.mp4')
    await expect(d.frameAt(0)).rejects.toThrow('404')
    expect(await d.frameAt(0)).not.toBeNull()
    expect(mb.trackAsks).toBe(2)
  })
})
