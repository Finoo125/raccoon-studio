import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
vi.mock('@/lib/video-edit/derive', () => ({ deriveStatus: () => ({ state: 'ready', path: 'made.mp4' }), ensureDerived: async () => 'made.mp4' }))
const { POST } = await import('./route')

const post = (body: unknown) => POST(new NextRequest('http://localhost/api/movies/p/derive', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'p' }) })

describe('POST /api/movies/[id]/derive', () => {
  it('refuses a path outside the projects and the output folder', async () => {
    const res = await post({ specs: [{ kind: 'stabilise', input: { path: 'C:/Windows/notepad.exe' } }] })
    expect(res.status).toBe(400)
  })

  it('refuses a spec that is not one', async () => {
    expect((await post({ specs: [{ kind: 'shell', input: { path: 'x' } }] })).status).toBe(400)
    expect((await post({})).status).toBe(400)
  })

  it('answers a long film that needs hundreds of made files (minors round, review #16)', async () => {
    const { PROJECTS_DIR } = await import('@/lib/movies/projects')
    const specs = Array.from({ length: 600 }, (_, i) => ({ kind: 'reverse', inSec: i, outSec: i + 1, input: { path: `${PROJECTS_DIR}/p/clip.mp4` } }))
    const res = await post({ specs })
    expect(res.status).toBe(200)
    expect(Object.keys((await res.json()).status)).toHaveLength(600)
  })
})
