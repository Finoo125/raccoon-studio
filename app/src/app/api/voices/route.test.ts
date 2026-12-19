import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GET, POST } from './route'
import { MAX_UPLOAD_BYTES } from '@/lib/audio/voices'

let dir: string
const before = process.env.RACCOON_DATA_DIR
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-route-'))
  process.env.RACCOON_DATA_DIR = dir
})
afterEach(() => {
  if (before === undefined) delete process.env.RACCOON_DATA_DIR
  else process.env.RACCOON_DATA_DIR = before
  fs.rmSync(dir, { recursive: true, force: true })
})

const post = (fields: Record<string, string | Blob>) => {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return POST(new Request('http://localhost/api/voices', { method: 'POST', body: form }) as never)
}

describe('POST /api/voices', () => {
  it('refuses an uploaded voice without the consent tick', async () => {
    const res = await post({ how: 'uploaded', name: 'Me', file: new Blob(['x']) })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/permission/i)
  })

  it('refuses a voice from a video without consent too', async () => {
    const res = await post({ how: 'video', name: 'Her', consent: 'false', fromClip: '{"file":"video/a.mp4","start":0,"end":5}' })
    expect(res.status).toBe(400)
  })

  it('refuses an upload over the size cap before reading it', async () => {
    const form = new FormData()
    form.append('how', 'uploaded')
    const req = new Request('http://localhost/api/voices', {
      method: 'POST', body: form, headers: { 'content-length': String(MAX_UPLOAD_BYTES + 1) },
    })
    const res = await POST(req as never)
    expect(res.status).toBe(413)
    expect((await res.json()).error).toMatch(/over 200 MB/)
  })

  it('refuses an unknown way of making a voice', async () => {
    expect((await post({ how: 'stolen', name: 'X' })).status).toBe(400)
  })

  it('lists no voices on a fresh install', async () => {
    const res = await GET(new Request('http://localhost/api/voices') as never)
    expect(await res.json()).toEqual([])
  })
})
