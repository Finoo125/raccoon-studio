import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
let refuse: Response | null = null
vi.mock('@/lib/system/request-guard', () => ({ guard: () => refuse }))

const { createProject, deleteProject, projectDir } = await import('@/lib/movies/projects')
const { GET, POST } = await import('./route')

const CUBE = 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n'
const upload = (id: string, name: string, text: string) => {
  const fd = new FormData()
  fd.append('file', new File([text], name))
  return POST(new NextRequest(`http://localhost/api/movies/${id}/lut`, { method: 'POST', body: fd }), { params: Promise.resolve({ id }) })
}

describe('/api/movies/[id]/lut', () => {
  const made: string[] = []
  afterEach(() => made.splice(0).forEach(deleteProject))

  it("saves an uploaded cube under the project's luts folder and serves it back", async () => {
    const p = createProject('LUT')
    made.push(p.id)
    const res = await upload(p.id, 'Kodak 2383.cube', CUBE)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ name: 'Kodak 2383', size: 2 })
    expect(body.file).toMatch(/^Kodak 2383-[0-9a-f]{8}\.cube$/)
    expect(fs.readFileSync(path.join(projectDir(p.id), 'luts', body.file), 'utf8')).toBe(CUBE)
    const back = await GET(new NextRequest(`http://localhost/api/movies/${p.id}/lut?file=${encodeURIComponent(body.file)}`), { params: Promise.resolve({ id: p.id }) })
    expect(await back.text()).toBe(CUBE)
  })

  it('names a LUT by its content: an edited LUT of the same name is a new file, so no grade keeps the old one', async () => {
    const p = createProject('LUT')
    made.push(p.id)
    const a = (await (await upload(p.id, 'Film.cube', CUBE)).json()).file
    const b = (await (await upload(p.id, 'Film.cube', CUBE.replace('1 1 1\n', '0.9 0.9 0.9\n'))).json()).file
    expect(a).not.toBe(b)
    expect(fs.readFileSync(path.join(projectDir(p.id), 'luts', a), 'utf8')).toBe(CUBE)
  })

  it('GET goes through the request guard, and a malformed project id is refused, not a crash', async () => {
    const p = createProject('LUT')
    made.push(p.id)
    refuse = new Response('Request from another site refused', { status: 403 })
    try {
      const res = await GET(new NextRequest(`http://localhost/api/movies/${p.id}/lut?file=a.cube`), { params: Promise.resolve({ id: p.id }) })
      expect(res.status).toBe(403)
    } finally { refuse = null }
    const bad = await GET(new NextRequest('http://localhost/api/movies/x/lut?file=a.cube'), { params: Promise.resolve({ id: '..\\x' }) })
    expect(bad.status).toBe(400)
  })

  it('refuses a non-cube file with 415 and a broken cube with its reason', async () => {
    const p = createProject('LUT')
    made.push(p.id)
    expect((await upload(p.id, 'look.png', CUBE)).status).toBe(415)
    // A 1D LUT is read since part 6 (a per-channel table); a cut-short file is still refused with its reason.
    const res = await upload(p.id, 'short.cube', 'LUT_3D_SIZE 2\n0 0 0\n1 1 1\n')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('This .cube file is cut short')
  })

  it('serves only files in the luts folder', async () => {
    const p = createProject('LUT')
    made.push(p.id)
    const res = await GET(new NextRequest(`http://localhost/api/movies/${p.id}/lut?file=${encodeURIComponent('../project.json')}`), { params: Promise.resolve({ id: p.id }) })
    expect(res.status).toBe(400)
  })
})
