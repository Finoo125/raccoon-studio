import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
vi.mock('@/lib/movies/projects', () => ({ isMovieMediaPath: (p: string) => p.includes('allowed') }))

import { GET } from './route'

const get = (q: string) => GET(new NextRequest(`http://r/api/movies/media/frame${q}`))

describe('GET /api/movies/media/frame', () => {
  it('needs a path and a time', async () => {
    expect((await get('?path=/allowed/x.mp4')).status).toBe(400)
    expect((await get('?t=1')).status).toBe(400)
    expect((await get('?path=/allowed/x.mp4&t=abc')).status).toBe(400)
  })
  it('refuses a file outside the media folders, and one that is not there', async () => {
    expect((await get('?path=/secret/x.mp4&t=1')).status).toBe(403)
    expect((await get('?path=/allowed/nothing-here.mp4&t=1')).status).toBe(404)
  })
})
