import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { serveVideoFile } from './serve-file'

let root = ''
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'raccoon-serve-'))
  fs.mkdirSync(path.join(root, 'video', 'x'), { recursive: true })
  fs.writeFileSync(path.join(root, 'video', 'x', 'clip.mp4'), Buffer.from('0123456789'))
  fs.writeFileSync(path.join(root, 'notes.txt'), 'secret')
  fs.writeFileSync(path.join(root, 'empty.mp4'), '')
})
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('serveVideoFile', () => {
  it('serves a whole clip from disk, seekable', async () => {
    const res = serveVideoFile(root, 'video/x', 'clip.mp4', null)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/mp4')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-length')).toBe('10')
    expect(await res.text()).toBe('0123456789')
  })

  it('answers a byte range with 206 and exactly those bytes', async () => {
    const res = serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=2-5')
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(res.headers.get('content-length')).toBe('4')
    expect(await res.text()).toBe('2345')
    expect(await serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=7-').text()).toBe('789')
  })

  it('answers a suffix range with the LAST bytes, and 416 for what cannot be served', async () => {
    const res = serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=-3')
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 7-9/10')
    expect(await res.text()).toBe('789')
    expect(await serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=-50').text()).toBe('0123456789')
    expect(serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=10-').status).toBe(416)
    expect(serveVideoFile(root, 'video/x', 'clip.mp4', 'bytes=-0').status).toBe(416)
    const empty = serveVideoFile(root, '', 'empty.mp4', 'bytes=0-')
    expect(empty.status).toBe(416)
    expect(empty.headers.get('content-range')).toBe('bytes */0')
    expect(serveVideoFile(root, '', 'empty.mp4', null).status).toBe(200)
  })

  it('refuses a path outside the folder, a missing file and anything that is not a clip', () => {
    expect(serveVideoFile(root, '..', 'clip.mp4', null).status).toBe(403)
    expect(serveVideoFile(root, 'video/x', '../../notes.txt', null).status).toBe(404)
    expect(serveVideoFile(root, 'video/x', 'gone.mp4', null).status).toBe(404)
    expect(serveVideoFile(root, '', 'notes.txt', null).status).toBe(404)
  })
})
