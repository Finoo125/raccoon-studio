import { afterEach, describe, expect, test, vi } from 'vitest'
import { EventEmitter } from 'events'

/** ffmpeg processes that never end (a hung decode), so the timeout is the only way out. */
const killed: string[] = []
vi.mock('child_process', async (real) => ({
  ...(await real<typeof import('child_process')>()),
  spawn: () => Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(),
    kill(this: EventEmitter, sig?: string) { killed.push(sig ?? 'SIGTERM'); setTimeout(() => this.emit('close', null), 0); return true },
  }),
}))
vi.mock('@/lib/movies/ffmpeg-bin', () => ({ ffmpegBin: () => 'ffmpeg', friendlyFfmpegError: (e: Error) => e.message }))
const { runFfmpeg, DERIVE_TIMEOUT_MS } = await import('./derive')

describe('made files can not hang (long-film round, item 11)', () => {
  afterEach(() => { vi.useRealTimers(); killed.length = 0 })

  test('an ffmpeg that never ends is killed after the timeout and the made file fails with a plain message', async () => {
    vi.useFakeTimers()
    const run = runFfmpeg(['-i', 'a.mp4', 'b.mp4'])
    const failed = expect(run).rejects.toThrow('Making the file took too long (30 min)')
    await vi.advanceTimersByTimeAsync(DERIVE_TIMEOUT_MS + 10)
    await failed
    expect(killed).toHaveLength(1)
    expect(DERIVE_TIMEOUT_MS).toBe(30 * 60_000)
  })
})
