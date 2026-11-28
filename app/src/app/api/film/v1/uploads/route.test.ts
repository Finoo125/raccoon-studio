import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const comfyDir = await vi.hoisted(async () => {
  const fs = await import('fs')
  const os = await import('os')
  const path = await import('path')
  return fs.mkdtempSync(path.join(os.tmpdir(), 'film-uploads-'))
})
vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test', getComfyUIDir: () => comfyDir }))

import fs from 'fs'
import path from 'path'
import { POST, DELETE } from './route'
import { FILM_PATH } from '@/lib/film/render-request'
import { decodeImageId } from '@/lib/gallery/scanner'

afterEach(() => vi.unstubAllGlobals())

let sent: FormData | null = null
/** ComfyUI's /upload/image: stores under the name and subfolder it was sent, like the real one. */
function comfy() {
  sent = null
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/upload/image')) return new Response('no', { status: 404 })
    sent = init!.body as FormData
    const image = sent.get('image') as File
    return Response.json({ name: image.name, subfolder: sent.get('subfolder'), type: sent.get('type') })
  }))
}

const upload = (name: string, kind?: string, headers: Record<string, string> = {}) => {
  const form = new FormData()
  form.append('file', new File([new Uint8Array([1, 2, 3])], name))
  if (kind) form.append('kind', kind)
  return POST(new NextRequest('http://localhost:3000/api/film/v1/uploads', { method: 'POST', body: form, headers }))
}

describe('POST /api/film/v1/uploads', () => {
  it('uploads: clip goes to output/film/uploads', async () => {
    comfy()
    const res = await upload('x.mp4', 'clip')
    expect(res.status).toBe(201)
    expect(sent!.get('type')).toBe('output')
    expect(sent!.get('subfolder')).toBe('film/uploads')
    expect((sent!.get('image') as File).name).toMatch(/^[0-9a-f-]{36}\.mp4$/)
    const { file } = await res.json()
    expect(file).toMatch(FILM_PATH)
    expect(file).toMatch(/^film\/uploads\/[0-9a-f-]{36}\.mp4$/)
  })

  it('uploads: a picture goes to input/film', async () => {
    comfy()
    const res = await upload('Face.PNG', 'image')
    expect(res.status).toBe(201)
    expect(sent!.get('type')).toBe('input')
    expect(sent!.get('subfolder')).toBe('film')
    expect((await res.json()).file).toMatch(/^film\/[0-9a-f-]{36}\.png$/)
  })

  it('uploads: bad extension', async () => {
    comfy()
    expect((await upload('x.exe', 'image')).status).toBe(400)
    expect((await upload('x.mp4', 'image')).status).toBe(400)
    expect((await upload('x.png')).status).toBe(400)
    expect(sent).toBeNull()
  })

  it('saves into the gallery', async () => {
    comfy()
    const res = await upload('My Take #1.mp4', 'gallery')
    expect(res.status).toBe(201)
    expect(sent!.get('type')).toBe('output')
    expect(String(sent!.get('subfolder'))).toMatch(/^video\/FilmStudio\/\d{4}-\d{2}-\d{2}$/)
    expect((sent!.get('image') as File).name).toBe('My_Take_1.mp4')
    const { file, id } = await res.json()
    expect(file).toBe(`${sent!.get('subfolder')}/My_Take_1.mp4`)
    expect(decodeImageId(id)).toEqual({ subfolder: sent!.get('subfolder'), filename: 'My_Take_1.mp4' })
  })

  it('saves a picture into the gallery\'s images', async () => {
    comfy()
    expect((await upload('still.png', 'gallery')).status).toBe(201)
    expect(String(sent!.get('subfolder'))).toMatch(/^images\/FilmStudio\/\d{4}-\d{2}-\d{2}$/)
  })

  it('refuses a kind that is an Object prototype key', async () => {
    comfy()
    expect((await upload('x.png', 'constructor')).status).toBe(400)
    expect((await upload('x.png', 'toString')).status).toBe(400)
  })

  it('refuses a non-media file for the gallery', async () => {
    comfy()
    expect((await upload('x.exe', 'gallery')).status).toBe(400)
    expect(sent).toBeNull()
  })

  it('refuses another site itself (the proxy does not run for this route)', async () => {
    comfy()
    expect((await upload('x.png', 'image', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  })

  it('answers 502 when ComfyUI is not reachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    expect((await upload('x.png', 'image')).status).toBe(502)
  })
})

describe('DELETE /api/film/v1/uploads', () => {
  const remove = (body: unknown, headers: Record<string, string> = {}) =>
    DELETE(new NextRequest('http://localhost:3000/api/film/v1/uploads', { method: 'DELETE', body: JSON.stringify(body), headers }))
  const put = (rel: string) => {
    fs.mkdirSync(path.dirname(path.join(comfyDir, rel)), { recursive: true })
    fs.writeFileSync(path.join(comfyDir, rel), 'x')
    return path.join(comfyDir, rel)
  }

  it('deletes an uploaded clip from output/film/uploads', async () => {
    const f = put('output/film/uploads/0b6c2c1e-1111-4222-8333-944455556666.mp4')
    expect((await remove({ file: 'film/uploads/0b6c2c1e-1111-4222-8333-944455556666.mp4' })).status).toBe(204)
    expect(fs.existsSync(f)).toBe(false)
  })

  it('deletes an uploaded picture from input/film', async () => {
    const f = put('input/film/face.png')
    expect((await remove({ file: 'film/face.png' })).status).toBe(204)
    expect(fs.existsSync(f)).toBe(false)
  })

  it('an unknown file is a 404', async () => {
    expect((await remove({ file: 'film/uploads/nope.mp4' })).status).toBe(404)
  })

  it('refuses a take, the gallery and anything else outside the two upload folders', async () => {
    const take = put('output/film/0b6c2c1e-1111-4222-8333-944455556666/a.mp4')
    for (const file of ['film/0b6c2c1e-1111-4222-8333-944455556666/a.mp4', 'video/FilmStudio/2026-11-19/a.mp4',
      '../x.png', 'film/uploads/../x.png', 'film\\x.png', '', 42]) {
      expect((await remove({ file })).status).toBe(400)
    }
    expect(fs.existsSync(take)).toBe(true)
  })

  it('refuses another site itself', async () => {
    put('input/film/b.png')
    expect((await remove({ file: 'film/b.png' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  })
})
