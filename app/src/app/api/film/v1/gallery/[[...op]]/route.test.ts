import { describe, it, expect, vi, afterAll } from 'vitest'
import fs from 'fs'
import path from 'path'
import { NextRequest } from 'next/server'

// The gallery routes read COMFYUI_OUTPUT_DIR when they load, so it is set before any import.
const out = await vi.hoisted(async () => {
  const fs = await import('fs')
  const os = await import('os')
  const path = await import('path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-gallery-'))
  process.env.COMFYUI_OUTPUT_DIR = dir
  process.env.RACCOON_GALLERY_CACHE = path.join(dir, 'cache.json')
  process.env.RACCOON_SIDECAR_DIR = path.join(dir, 'sidecars')
  for (const [rel, bytes] of [['video/MinimaxH3/2026-11-19/b.mp4', '0123456789'], ['images/ZIT/2026-11-19/a.png', 'png']]) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), bytes)
  }
  return dir
})
vi.mock('@/lib/logging/logger', () => ({ log: vi.fn() }))

import { GET, POST } from './route'
import { imageId } from '@/lib/gallery/scanner'

afterAll(() => fs.rmSync(out, { recursive: true, force: true }))

const ctx = (op?: string[]) => ({ params: Promise.resolve({ op }) })
const get = (op: string[] | undefined, query: string, headers: Record<string, string> = {}) =>
  GET(new NextRequest(`http://localhost:3000/api/film/v1/gallery${op ? `/${op.join('/')}` : ''}?${query}`, { headers }), ctx(op))
const post = (op: string[], body: unknown) =>
  POST(new NextRequest(`http://localhost:3000/api/film/v1/gallery/${op.join('/')}`, { method: 'POST', body: JSON.stringify(body) }), ctx(op))

const B = imageId('video/MinimaxH3/2026-11-19', 'b.mp4')
const A = imageId('images/ZIT/2026-11-19', 'a.png')

describe('/api/film/v1/gallery', () => {
  it('lists clips', async () => {
    const res = await get(undefined, 'media=video&refresh=true')
    expect(res.status).toBe(200)
    expect((await res.json()).images.map((i: { filename: string }) => i.filename)).toEqual(['b.mp4'])
  })

  it("keeps only what was made after `after` (Film Studio's strip), and refuses a bad time", async () => {
    const all = await (await get(undefined, 'media=image&refresh=true')).json()
    const made = all.images[0].createdAt as string
    const before = new Date(Date.parse(made) - 1000).toISOString()
    expect((await (await get(undefined, `media=image&after=${before}`)).json()).images.map((i: { filename: string }) => i.filename)).toEqual(['a.png'])
    const later = await (await get(undefined, `media=image&after=${made}`)).json()
    expect(later.images).toEqual([])
    expect((await get(undefined, 'media=image&after=yesterday')).status).toBe(400)
  })

  it('streams a clip with Range', async () => {
    const res = await get(['video'], 'filename=b.mp4&subfolder=video/MinimaxH3/2026-11-19', { range: 'bytes=0-3' })
    expect(res.status).toBe(206)
    expect(res.headers.get('Content-Range')).toBe('bytes 0-3/10')
  })

  it('favourite, then filter', async () => {
    expect((await post(['favorite'], { id: B, value: true })).status).toBe(200)
    const res = await get(undefined, 'media=video&favorites=true&refresh=true')
    expect((await res.json()).images).toHaveLength(1)
  })

  it('tags', async () => {
    expect((await post(['tags'], { ids: [B], add: 'film' })).status).toBe(200)
    const res = await get(undefined, 'media=video&tag=film&refresh=true')
    expect((await res.json()).images).toHaveLength(1)
  })

  it('delete', async () => {
    const res = await post(['delete'], { ids: [A] })
    expect((await res.json()).deleted).toEqual([A])
    expect(fs.existsSync(path.join(out, 'images/ZIT/2026-11-19/a.png'))).toBe(false)
  })

  it('unknown op', async () => {
    expect((await get(['nope'], '')).status).toBe(404)
    expect((await get(['constructor'], '')).status).toBe(404)
    expect((await post(['image'], {})).status).toBe(404)
    expect((await post(['toString'], {})).status).toBe(404)
  })

  it('keeps the gallery\'s own traversal check', async () => {
    expect((await get(['image'], 'filename=a.png&subfolder=../..')).status).toBe(403)
  })
})
