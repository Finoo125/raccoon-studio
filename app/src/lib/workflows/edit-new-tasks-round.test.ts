import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { ensureLora, waitIdle, writeSheet } from './edit-new-tasks-round'

const BODY = Buffer.from('0123456789')
const SHA = crypto.createHash('sha256').update(BODY).digest('hex')
let queue = { queue_running: [[1, 'p']], queue_pending: [] as unknown[] }
const server = http.createServer((req, res) => {
  if (req.url === '/queue') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(queue)); return }
  res.end(BODY)
})
const base = new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
afterAll(() => server.close())
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-files-'))

describe('ensureLora', () => {
  it('downloads once, checks the sha256 and leaves no part file', async () => {
    const url = `${await base}/x.safetensors`
    expect(await ensureLora(dir, { file: 'x.safetensors', url, sha256: SHA })).toBe('downloaded')
    expect(fs.readFileSync(path.join(dir, 'x.safetensors'))).toEqual(BODY)
    expect(fs.existsSync(path.join(dir, 'x.safetensors.part'))).toBe(false)
    expect(await ensureLora(dir, { file: 'x.safetensors', url, sha256: SHA })).toBe('present')
  })

  it('refuses a file whose sha256 does not match', async () => {
    const url = `${await base}/y.safetensors`
    await expect(ensureLora(dir, { file: 'y.safetensors', url, sha256: '0'.repeat(64) })).rejects.toThrow(/sha256/)
    expect(fs.existsSync(path.join(dir, 'y.safetensors'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'y.safetensors.part'))).toBe(false)
  })
})

describe('waitIdle', () => {
  it('returns once nothing runs or waits', async () => {
    const b = await base
    setTimeout(() => { queue = { queue_running: [], queue_pending: [] } }, 60)
    const t = Date.now()
    await waitIdle(b, 20)
    expect(Date.now() - t).toBeGreaterThanOrEqual(50)
  })
})

describe('writeSheet', () => {
  it('writes one figure per cell, escaped', () => {
    const file = path.join(dir, 'index.html')
    writeSheet(file, 'Round', 'intro', [{ title: 'G', intro: 'i', legs: [{ title: 'L', note: 'n', cells: [
      { file: 'a.mp4', strip: 'a.jpg', caption: 'a<b' }, { file: 'b.mp4', strip: 'b.jpg', caption: 'c' },
    ] }] }])
    const html = fs.readFileSync(file, 'utf8')
    expect(html).toContain('a&lt;b')
    expect(html.match(/<figure>/g)).toHaveLength(2)
    expect(html).toContain('href="a.mp4"')
  })
})
