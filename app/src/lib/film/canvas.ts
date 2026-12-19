import zlib from 'zlib'
import { crc32 } from '@/lib/gallery/metadata'
import { COMFY_READ_TIMEOUT_MS } from './installed'

/** One PNG chunk: length, type, data, CRC over type + data. */
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/** A plain mid-grey RGB PNG: the empty film-shaped canvas a keyframe is drawn into (no image library needed). */
export function greyPng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8) // 8-bit, RGB, deflate, no filter method, no interlace
  const row = Buffer.alloc(1 + width * 3, 0x80)
  row[0] = 0 // filter: none
  const rows = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Put the canvas into ComfyUI's input/film/ under its own name (same size → same file, overwritten). */
export async function putCanvas(base: string, canvas: { file: string; width: number; height: number }): Promise<void> {
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(greyPng(canvas.width, canvas.height))], { type: 'image/png' }), canvas.file.split('/').pop()!)
  form.append('type', 'input')
  form.append('subfolder', 'film')
  form.append('overwrite', 'true')
  const res = await fetch(`${base}/upload/image`, { method: 'POST', body: form, signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`ComfyUI refused the canvas: ${await res.text()}`)
}
