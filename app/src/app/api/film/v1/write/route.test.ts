import { describe, expect, it, vi } from 'vitest'

const filmWrite = vi.fn(async (..._a: unknown[]) => ({ text: 'ok' })) // eslint-disable-line @typescript-eslint/no-unused-vars
vi.mock('@/lib/film/write', () => ({ filmWrite }))
const { POST } = await import('./route')

describe('POST /api/film/v1/write', () => {
  it.each([false, true])('a client that leaves stops the write, streamed or not (stream: %s)', async (stream) => {
    filmWrite.mockClear()
    const ctl = new AbortController()
    const res = await POST(new Request('http://r/api/film/v1/write', { method: 'POST', body: JSON.stringify({ writer: 'w', user: 'u', stream }), signal: ctl.signal }))
    await res.text()
    const { signal } = filmWrite.mock.calls[0][2] as { signal: AbortSignal }
    expect(signal.aborted).toBe(false)
    ctl.abort()
    expect(signal.aborted).toBe(true)
  })
})
