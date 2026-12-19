import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'

type Fake = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: (sig?: string) => boolean }
let p: Fake
const killed: (string | undefined)[] = []
vi.mock('child_process', async (real) => ({
  ...(await real<typeof import('child_process')>()),
  spawn: () => (p = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(),
    kill: (sig?: string) => { killed.push(sig); setTimeout(() => p.emit('close', null), 0); return true },
  })),
}))
vi.mock('./ffmpeg-bin', () => ({ ffmpegBin: () => 'ffmpeg', friendlyFfmpegError: (e: Error) => e.message }))
const { runFfmpeg } = await import('./run-ffmpeg')

const MIN = 60_000
/** What ffmpeg's `-progress` writes: a block again and again, also while it hangs (only speed and the like move). */
const report = (frame: number, speed: number) =>
  p.stdout.emit('data', Buffer.from(`frame=${frame}\nfps=1\ntotal_size=${frame * 10}\nout_time_us=${frame * 40_000}\nspeed=${speed}x\nprogress=continue\n`))

describe('runFfmpeg', () => {
  beforeEach(() => { vi.useFakeTimers(); killed.length = 0 })
  afterEach(() => { vi.useRealTimers() })

  it('a run that stops moving is killed and fails with a plain message', async () => {
    const run = expect(runFfmpeg(['-i', 'a.mp4', 'b.mp4'])).rejects.toThrow('ffmpeg stopped making progress')
    for (let m = 0; m < 12; m++) { report(50, 1 / (m + 1)); await vi.advanceTimersByTimeAsync(MIN) }
    await run
    expect(killed).toEqual(['SIGKILL'])
  })

  it('a slow run that keeps moving is never cut off, however long it takes', async () => {
    const run = runFfmpeg(['-i', 'a.mp4', 'b.mp4'])
    for (let i = 1; i <= 60; i++) { report(i, 0.001); await vi.advanceTimersByTimeAsync(8 * MIN) } // 8 hours, a frame every 8 min
    expect(killed).toEqual([])
    p.emit('close', 0)
    await run
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(killed).toEqual([])
  })
})
