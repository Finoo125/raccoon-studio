import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { clipPath } from './clip-root'
import { editSourceRef } from './edit-source'

/** Server-only. */

/** The marked share (0–1) of each frame of grey frames laid back to back; a pixel above middle grey is marked. */
export function sharesFromGray(gray: Uint8Array, width: number, height: number): number[] {
  const size = width * height
  const out: number[] = []
  for (let at = 0; at + size <= gray.length; at += size) {
    let marked = 0
    for (let i = at; i < at + size; i++) if (gray[i] > 127) marked++
    out.push(marked / size)
  }
  return out
}

/**
 * The marked share of each frame of a mask clip (a LoadVideo value: '<path> [output]') rendered at width × height. Read
 * on a quarter of that size: a cell is 4×4 px, so even a small mark (an earring) fills whole cells.
 */
export function maskShares(file: string, width: number, height: number): Promise<number[]> {
  const w = Math.max(1, Math.round(width / 4)), h = Math.max(1, Math.round(height / 4))
  const ref = editSourceRef(file)
  // Not where the app looks (a sandbox whose output folder is not ComfyUI's): ComfyUI knows where it wrote it.
  const local = clipPath(ref.type, ref.subfolder, ref.filename)
  const src = local && fs.existsSync(local) ? local : `${getComfyUIBase()}/view?${new URLSearchParams(ref)}`
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegBin(),
      ['-v', 'error', '-i', src, '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 26, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(sharesFromGray(new Uint8Array(stdout), w, h))),
    )
  })
}
