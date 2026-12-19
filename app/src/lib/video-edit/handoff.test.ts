import { afterEach, describe, expect, test, vi } from 'vitest'
import { takeHandoff, writeHandoff, handoffKey } from './handoff'

function fakeSession() {
  const m = new Map<string, string>()
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) })
  return m
}

describe('hand-off to the editor', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('a hand-off is taken once: a second take (StrictMode mounts twice, a reload) finds nothing', () => {
    const m = fakeSession()
    writeHandoff('p1', { add: ['video/a.mp4', 'video/b.mp4'] })
    expect(m.has(handoffKey('p1'))).toBe(true)
    expect(takeHandoff('p1')).toEqual({ add: ['video/a.mp4', 'video/b.mp4'] })
    expect(takeHandoff('p1')).toBeNull()
  })

  test('each new hand-off for the same project is taken once', () => {
    fakeSession()
    writeHandoff('p1', { add: ['a'] })
    expect(takeHandoff('p1')).toEqual({ add: ['a'] })
    writeHandoff('p1', { replace: { clipId: 'c', path: 'video/x.mp4' } })
    expect(takeHandoff('p1')).toEqual({ replace: { clipId: 'c', path: 'video/x.mp4' } })
    expect(takeHandoff('p2')).toBeNull()
  })

  test('a broken hand-off is dropped, not thrown', () => {
    const m = fakeSession()
    m.set(handoffKey('p1'), '{nope')
    expect(takeHandoff('p1')).toBeNull()
    expect(m.has(handoffKey('p1'))).toBe(false)
  })
})
