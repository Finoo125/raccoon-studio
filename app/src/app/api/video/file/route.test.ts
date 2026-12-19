import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { GET } from './route'

let root = ''
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'raccoon-file-'))
  fs.mkdirSync(path.join(root, 'output', 'video'), { recursive: true })
  fs.mkdirSync(path.join(root, 'input'), { recursive: true })
  fs.writeFileSync(path.join(root, 'output', 'video', 'a.mp4'), '0123456789')
  fs.writeFileSync(path.join(root, 'input', 'up.mp4'), 'abcdef')
  process.env.COMFYUI_OUTPUT_DIR = path.join(root, 'output')
  delete process.env.COMFYUI_DIR
})
afterAll(() => {
  delete process.env.COMFYUI_OUTPUT_DIR
  fs.rmSync(root, { recursive: true, force: true })
})

const get = (query: string, headers: Record<string, string> = {}) => GET(new NextRequest(`http://localhost:3000/api/video/file?${query}`, { headers }))

describe('GET /api/video/file', () => {
  it('plays a gallery clip and an upload from disk', async () => {
    expect(await (await get('filename=a.mp4&subfolder=video&type=output')).text()).toBe('0123456789')
    expect(await (await get('filename=up.mp4&subfolder=&type=input', { range: 'bytes=1-3' })).text()).toBe('bcd')
  })

  it('a gallery clip that is not on disk is gone', async () => {
    expect((await get('filename=gone.mp4&subfolder=video&type=output')).status).toBe(404)
  })

  // The input folder is only a guess (beside the output folder): an upload not found there is handed to ComfyUI.
  it('an upload it cannot find on disk is played through ComfyUI', async () => {
    const res = await get('filename=elsewhere.mp4&subfolder=&type=input')
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname + new URL(res.headers.get('location')!).search)
      .toBe('/api/comfyui/view?filename=elsewhere.mp4&subfolder=&type=input')
  })

  it('refuses a path that climbs out', async () => {
    expect((await get('filename=..%2F..%2Fx.mp4&subfolder=video&type=output')).status).toBe(403)
  })
})
