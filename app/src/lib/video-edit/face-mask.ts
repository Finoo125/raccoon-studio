import { execFile } from 'child_process'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'
import { boxesFromGray, type Box } from './face-path'

/** Width the mask clip is read at: a face box needs no more (SAM's own mask is 640 px wide here). */
const READ_W = 160

/** The face box of every frame of a grey mask clip (a file path or a URL ffmpeg can read). Server only. */
export function maskBoxes(src: string, width: number, height: number): Promise<(Box | null)[]> {
  if (!(width > 0 && height > 0)) return Promise.reject(new Error(`The mask clip has no size (${width}×${height})`))
  const w = READ_W, h = Math.max(2, Math.round((READ_W * height) / width / 2) * 2)
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin(), ['-v', 'error', '-i', src, '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(boxesFromGray(new Uint8Array(stdout), w, h, Math.floor(stdout.length / (w * h))))))
  })
}
