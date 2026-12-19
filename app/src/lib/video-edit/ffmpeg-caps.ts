import { spawn } from 'child_process'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'

/**
 * What the configured ffmpeg can do. The installer's build has all of it; Settings may point at another ffmpeg, so the
 * editor probes instead of assuming (spec "What exists today").
 */
export interface FfmpegCaps { nvenc: boolean; vidstab: boolean; libass: boolean }

const has = (list: string, name: string) => new RegExp(`^\\s*\\S+\\s+${name}\\s`, 'm').test(list)

export function parseCaps(encoders: string, filters: string): FfmpegCaps {
  return { nvenc: has(encoders, 'h264_nvenc'), vidstab: has(filters, 'vidstabdetect'), libass: has(filters, 'subtitles') }
}

function run(args: string[]): Promise<string> {
  return new Promise((resolve) => {
    let out = ''
    const p = spawn(ffmpegBin(), ['-hide_banner', ...args])
    p.stdout.on('data', (d: Buffer) => { out += d.toString() })
    p.on('error', () => resolve(''))
    p.on('close', () => resolve(out))
  })
}

// One probe per process; a missing ffmpeg reads as "can do none of it".
let cached: Promise<FfmpegCaps> | null = null
export function ffmpegCaps(): Promise<FfmpegCaps> {
  cached ??= Promise.all([run(['-encoders']), run(['-filters'])]).then(([e, f]) => parseCaps(e, f))
  return cached
}
