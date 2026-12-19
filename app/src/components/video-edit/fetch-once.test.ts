import { afterEach, describe, expect, test, vi } from 'vitest'
import { fetchOnce, fetchShared } from './fetch-once'

describe('fetchShared (final review #2)', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('two asks while a project is on its way share one answer (the editor mounts twice in development)', async () => {
    let n = 0
    const fetch = vi.fn(async () => { n++; await new Promise((r) => setTimeout(r, 5)); return new Response(JSON.stringify({ notices: [`once ${n}`] })) })
    vi.stubGlobal('fetch', fetch)
    const [a, b] = await Promise.all([fetchShared('/api/movies/p'), fetchShared('/api/movies/p')])
    expect(a).toEqual({ notices: ['once 1'] })
    expect(b).toBe(a)
    // Settled answers are not kept: the next visit asks again.
    expect(await fetchShared('/api/movies/p')).toEqual({ notices: ['once 2'] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('a failed answer rejects both asks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404 })))
    await expect(Promise.all([fetchShared('/x'), fetchShared('/x')])).rejects.toThrow()
  })
})

describe('fetchOnce', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('a good answer is fetched once', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ beats: [1, 2] })))
    vi.stubGlobal('fetch', fetch)
    expect(await fetchOnce('/a', (d: { beats: number[] }) => d.beats)).toEqual([1, 2])
    expect(await fetchOnce('/a', (d: { beats: number[] }) => d.beats)).toEqual([1, 2])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  test('a failed fetch is not kept: it rejects, and the next ask fetches again', async () => {
    let ok = false
    const fetch = vi.fn(async () => (ok ? new Response(JSON.stringify({ envelope: [-20] })) : new Response('busy', { status: 500 })))
    vi.stubGlobal('fetch', fetch)
    await expect(fetchOnce('/b', (d: { envelope: number[] }) => d.envelope)).rejects.toThrow()
    ok = true
    expect(await fetchOnce('/b', (d: { envelope: number[] }) => d.envelope)).toEqual([-20])
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('fetchShared failures (long-film round, item 26)', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('fetchShared rejects with the status (404 vs 500 vs network 0)', async () => {
    const { HttpError } = await import('./fetch-once')
    for (const [answer, status] of [[new Response('', { status: 404 }), 404], [new Response('', { status: 500 }), 500], [null, 0]] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => { if (!answer) throw new TypeError('Failed to fetch'); return answer }))
      const err = await fetchShared(`/api/movies/s${status}`).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(HttpError)
      expect((err as InstanceType<typeof HttpError>).status).toBe(status)
    }
  })
})
