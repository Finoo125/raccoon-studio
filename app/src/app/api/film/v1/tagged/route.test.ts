import { describe, it, expect, vi, beforeEach } from 'vitest'

const taggedRenders = vi.fn()
vi.mock('@/lib/film/tagged', async (orig) => ({ ...(await orig<typeof import('@/lib/film/tagged')>()), taggedRenders: (...a: unknown[]) => taggedRenders(...a) }))

import { GET } from './route'

const req = (q: string) => new Request(`http://r/api/film/v1/tagged${q}`)
const A = 'a'.repeat(32)

beforeEach(() => { taggedRenders.mockReset() })

describe('GET /api/film/v1/tagged', () => {
  it('answers the renders of the asked prefills', async () => {
    taggedRenders.mockResolvedValue([{ prefill: A, promptId: 'p1', state: 'waiting', position: 1 }])
    const res = await GET(req(`?prefill=${A},${'b'.repeat(32)}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ renders: [{ prefill: A, promptId: 'p1', state: 'waiting', position: 1 }] })
    expect(taggedRenders.mock.calls[0][0]).toEqual([A, 'b'.repeat(32)])
  })

  it('refuses a missing, bad or too long list', async () => {
    for (const q of ['', '?prefill=', '?prefill=../x', `?prefill=${Array.from({ length: 51 }, () => A).join(',')}`]) {
      expect((await GET(req(q))).status).toBe(400)
    }
    expect(taggedRenders).not.toHaveBeenCalled()
  })

  it('ComfyUI unreachable: 502', async () => {
    taggedRenders.mockImplementation(async () => { throw new Error('ECONNREFUSED') })
    expect((await GET(req(`?prefill=${A}`))).status).toBe(502)
  })
})
