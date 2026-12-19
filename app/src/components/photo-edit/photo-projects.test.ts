import { afterEach, describe, expect, it, vi } from 'vitest'
import { photoSaveQueue } from './photo-projects'

afterEach(() => vi.useRealTimers())

describe('photoSaveQueue', () => {
  it('saves one at a time, newest last, and says saved only when the newest is on disk', async () => {
    vi.useFakeTimers()
    const status: string[] = []
    const disk: string[] = []
    let inFlight = 0
    let release!: () => void
    const save = (v: string, slow = false) => async () => {
      inFlight++
      expect(inFlight).toBe(1)
      if (slow) await new Promise<void>((r) => { release = r })
      disk.push(v)
      inFlight--
      return true
    }
    const q = photoSaveQueue((id, s) => status.push(`${id}:${s}`), { delayMs: 800 })
    q.change('p', save('old', true))
    await vi.advanceTimersByTimeAsync(800) // the old save is in flight
    q.change('p', save('mid'))
    q.change('p', save('new'))
    await vi.advanceTimersByTimeAsync(800) // the newest waits for the running one
    expect(status).toEqual([])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(disk).toEqual(['old', 'new'])
    expect(status).toEqual(['p:saved'])
  })

  it('keeps a failed save and retries it', async () => {
    vi.useFakeTimers()
    const status: string[] = []
    const answers = [false, true]
    const q = photoSaveQueue((id, s) => status.push(`${id}:${s}`), { delayMs: 10, retryMs: () => 1000 })
    const save = vi.fn(async () => answers.shift()!)
    q.change('p', save)
    await vi.advanceTimersByTimeAsync(10)
    expect(status).toEqual(['p:failed'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(2)
    expect(status).toEqual(['p:failed', 'p:saved'])
  })

  it('flush saves at once, after a running save', async () => {
    const disk: string[] = []
    const q = photoSaveQueue(() => {}, { delayMs: 60_000 })
    q.change('a', async () => { disk.push('a'); return true })
    await q.flush()
    expect(disk).toEqual(['a'])
  })
})
