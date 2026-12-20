import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { onEngineAnswer } from './engine-ready'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('a 502 from a booting ComfyUI is "not yet"; every waiter hears true once, from one shared poll', async () => {
  let up = false
  const ask = vi.fn(async () => new Response('{}', { status: up ? 200 : 502 }))
  vi.stubGlobal('fetch', ask)
  const a: boolean[] = []
  const b: boolean[] = []
  const gone: boolean[] = []
  onEngineAnswer((v) => a.push(v))
  onEngineAnswer((v) => b.push(v))
  const stop = onEngineAnswer((v) => gone.push(v))
  await vi.advanceTimersByTimeAsync(0)
  expect([a, b, gone]).toEqual([[false], [false], [false]])
  expect(ask).toHaveBeenCalledTimes(1)
  stop()
  up = true
  await vi.advanceTimersByTimeAsync(30_000)
  expect([a, b, gone]).toEqual([[false, true], [false, true], [false]])
  expect(ask).toHaveBeenCalledTimes(2) // and it stops asking

  // A later page asks afresh: ComfyUI may have been stopped since.
  up = false
  const later: boolean[] = []
  const stopLater = onEngineAnswer((v) => later.push(v))
  await vi.advanceTimersByTimeAsync(0)
  expect(later).toEqual([false])
  stopLater()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(ask).toHaveBeenCalledTimes(3) // nobody waits, nobody asks
})
