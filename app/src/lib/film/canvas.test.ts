import { describe, it, expect, vi, afterEach } from 'vitest'
import zlib from 'zlib'
import { greyPng, putCanvas } from './canvas'

afterEach(() => vi.unstubAllGlobals())

describe('greyPng', () => {
  it('is a PNG of that size, every pixel mid grey', () => {
    const png = greyPng(5, 3)
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(png.toString('ascii', 12, 16)).toBe('IHDR')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([5, 3])
    const idat = png.indexOf('IDAT')
    const rows = zlib.inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)))
    // Each row: filter byte 0, then RGB.
    expect(rows.length).toBe(3 * (1 + 5 * 3))
    expect([...rows.subarray(0, 4)]).toEqual([0, 0x80, 0x80, 0x80])
    expect(png.toString('ascii', png.length - 8, png.length - 4)).toBe('IEND')
    // Every chunk's CRC is right (a wrong one makes ComfyUI's PIL refuse the file).
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
      const len = png.readUInt32BE(at)
      expect(png.readUInt32BE(at + 8 + len)).toBe(zlib.crc32(png.subarray(at + 4, at + 8 + len)))
    }
  })

  it('needs no zlib.crc32 (Node 20.9–20.14 and 22.0–22.1 lack it, and the installer accepts them)', () => {
    const z = zlib as { crc32?: unknown }
    const had = z.crc32
    z.crc32 = undefined
    try {
      expect(greyPng(5, 3).equals(Buffer.from(greyPng(5, 3)))).toBe(true)
    } finally {
      z.crc32 = had
    }
  })
})

describe('putCanvas', () => {
  it('gives up on a ComfyUI that never answers', async () => {
    const fetcher = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetcher)
    await putCanvas('http://c', { file: 'film/canvas-16x9.png', width: 16, height: 9 })
    expect((fetcher.mock.calls[0] as unknown[])[1]).toMatchObject({ signal: expect.any(AbortSignal) })
  })
})
