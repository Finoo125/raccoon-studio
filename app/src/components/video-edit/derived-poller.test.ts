import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { DeriveSpec } from '@/lib/video-edit/derive-spec'
import { specKey } from '@/lib/video-edit/derive-spec'
import type { DeriveStatus } from '@/lib/video-edit/derive'
import { ASK_DEBOUNCE_MS, POLL_MS, RETRY_FAILED_MS, createDerivedPoller } from './derived-poller'

const spec = (n: number): DeriveSpec => ({ kind: 'stabilise', input: { path: `/p/${n}.mp4` } })
const setup = (answer: (specs: DeriveSpec[]) => Record<string, DeriveStatus>) => {
  const asks: DeriveSpec[][] = []
  const stored: unknown[] = []
  const poller = createDerivedPoller({ ask: async (s) => { asks.push(s); return answer(s) }, store: (d) => stored.push(d) })
  return { asks, stored, poller }
}

describe('derived poller (final review #6, #9)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('a drag asks once, after it pauses', async () => {
    const { asks, poller } = setup((s) => Object.fromEntries(s.map((x) => [specKey(x), { state: 'ready', path: 'x' } as DeriveStatus])))
    poller.want([spec(1)])
    await vi.advanceTimersByTimeAsync(100)
    poller.want([spec(2)])
    await vi.advanceTimersByTimeAsync(100)
    poller.want([spec(3)])
    await vi.advanceTimersByTimeAsync(ASK_DEBOUNCE_MS + 10)
    expect(asks).toEqual([[spec(3)]])
  })

  test('files being made are asked every second, ready ones not again', async () => {
    let n = 0
    const { asks, poller } = setup((s) => Object.fromEntries(s.map((x) => [specKey(x), (++n < 3 ? { state: 'running' } : { state: 'ready', path: 'x' }) as DeriveStatus])))
    poller.want([spec(1)])
    await vi.advanceTimersByTimeAsync(ASK_DEBOUNCE_MS + POLL_MS * 5)
    expect(asks).toHaveLength(3)
  })

  test('a failed file is asked again later', async () => {
    const { asks, stored, poller } = setup((s) => Object.fromEntries(s.map((x) => [specKey(x), { state: 'failed', error: 'ComfyUI is off' } as DeriveStatus])))
    poller.want([spec(1)])
    await vi.advanceTimersByTimeAsync(ASK_DEBOUNCE_MS + 10)
    expect(stored[stored.length - 1]).toEqual({ files: {}, running: [], failed: { [specKey(spec(1))]: 'ComfyUI is off' } })
    await vi.advanceTimersByTimeAsync(RETRY_FAILED_MS)
    expect(asks).toHaveLength(2)
  })

  test('nothing needed stores nothing being made, and asks nothing', async () => {
    const { asks, stored, poller } = setup(() => ({}))
    poller.want([])
    await vi.advanceTimersByTimeAsync(ASK_DEBOUNCE_MS * 2)
    expect([asks.length, stored]).toEqual([0, [{ files: {}, running: [], failed: {} }]])
  })

  test('an unreachable server is asked less and less often, and at the usual pace once it answers (minors round, review #24)', async () => {
    let up = false
    const asks: number[] = []
    const poller = createDerivedPoller({
      ask: async (s) => { asks.push(Date.now()); return up ? Object.fromEntries(s.map((x) => [specKey(x), { state: 'running' } as DeriveStatus])) : null },
      store: () => {},
    })
    poller.want([spec(1)])
    await vi.advanceTimersByTimeAsync(ASK_DEBOUNCE_MS + 5 * 60_000)
    expect(asks.length).toBeLessThan(12) // every 5 s would be 60
    up = true
    await vi.advanceTimersByTimeAsync(60_000)
    const n = asks.length
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(asks.length - n).toBe(3)
    poller.stop()
  })
})
