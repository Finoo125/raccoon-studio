import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const comfyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-prefill-'))
vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIDir: () => comfyDir, getComfyUIBase: () => 'http://comfy.test' }))
const { GET } = await import('./route')
const { putPrefill } = await import('@/lib/film/prefills')

const open = async () => {
  const id = putPrefill({ prompt: 'He walks', durationSeconds: 8, orientation: 'landscape', references: [], start: { file: 'film/s.png', width: 1280, height: 720 } })
  return (await (await GET(new Request('http://r'), { params: Promise.resolve({ id }) })).json()).prefill
}
afterEach(() => vi.unstubAllGlobals())
afterAll(() => fs.rmSync(comfyDir, { recursive: true, force: true }))

describe('GET /api/film/v1/prefills/<id>: the start picture the writer sees', () => {
  it('comes from ComfyUI when this disk does not have it', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return new Response('ABC') }))
    expect((await open()).videoSeed.b64).toBe('QUJD')
    expect(urls).toEqual(['http://comfy.test/view?filename=s.png&subfolder=film&type=input'])
  })

  it('readable nowhere: the start slot stays empty (the form asks for it), the prompt still arrives', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const p = await open()
    expect(p.videoSeed).toBeUndefined()
    expect(p.params).toMatchObject({ mode: 'i2v', prompt: 'He walks' })
    expect(p.params.inputImage).toBeUndefined()
  })

  it('is read from disk without asking ComfyUI', async () => {
    const ask = vi.fn()
    vi.stubGlobal('fetch', ask)
    fs.mkdirSync(path.join(comfyDir, 'input', 'film'), { recursive: true })
    fs.writeFileSync(path.join(comfyDir, 'input', 'film', 's.png'), 'ABC')
    const p = await open()
    expect(p.videoSeed.b64).toBe('QUJD')
    expect(p.params.inputImage).toBe('film/s.png')
    expect(ask).not.toHaveBeenCalled()
  })
})
