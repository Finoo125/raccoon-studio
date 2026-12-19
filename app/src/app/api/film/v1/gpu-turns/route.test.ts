import { beforeEach, describe, expect, it, vi } from 'vitest'

const saved = vi.hoisted(() => ({ gpuTurns: true }))
vi.mock('@/lib/settings/settings', () => ({
  getSettings: () => ({ gpuTurns: saved.gpuTurns }),
  setSettings: (patch: { gpuTurns?: boolean }) => { Object.assign(saved, patch); return { gpuTurns: saved.gpuTurns } },
}))

import { GET, PUT } from './route'

const put = (body: unknown) => PUT(new Request('http://x/api/film/v1/gpu-turns', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => { saved.gpuTurns = true })

describe('/api/film/v1/gpu-turns', () => {
  it('answers the setting', async () => {
    expect(await (await GET()).json()).toEqual({ on: true })
  })
  it('saves a boolean and refuses anything else', async () => {
    expect(await (await put({ on: false })).json()).toEqual({ on: false })
    expect(saved.gpuTurns).toBe(false)
    expect((await put({ on: 'no' })).status).toBe(400)
    expect(saved.gpuTurns).toBe(false)
  })
})
