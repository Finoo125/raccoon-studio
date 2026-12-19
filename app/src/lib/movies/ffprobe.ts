import { execFile } from 'child_process'
import fs from 'fs'
import { promisify } from 'util'
import { ffprobeBin, friendlyFfmpegError } from './ffmpeg-bin'

const execFileAsync = promisify(execFile)

export interface ProbeResult {
  durationSec: number
  /** The video stream's own duration — the container's can include audio overhang. */
  videoDurationSec: number
  /** CODED size: a portrait phone clip reports 1920×1080 here, see `rotation`. */
  width?: number
  height?: number
  /** Display rotation in degrees (Display Matrix or the legacy `rotate` tag), 0 when none. */
  rotation: number
  hasAudio: boolean
  hasVideo: boolean
  /** The video stream's average frame rate; undefined when ffprobe gives none (`0/0`). */
  fps?: number
}

type ProbeJson = {
  format?: { duration?: string }
  streams?: Array<{
    codec_type?: string; width?: number; height?: number; duration?: string; avg_frame_rate?: string
    side_data_list?: Array<{ rotation?: number }>; tags?: { rotate?: string }
  }>
  /** A picture's first frame (`probeMedia` asks for it): ffmpeg puts a photo's EXIF orientation in its side data. */
  frames?: Array<{ side_data_list?: Array<{ rotation?: number }> }>
}

/** The fields we read off `ffprobe -show_format -show_streams` JSON. */
export function parseProbe(data: ProbeJson): ProbeResult {
  const streams = data.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  const durationSec = parseFloat(data.format?.duration ?? video?.duration ?? audio?.duration ?? '0') || 0
  const [num, den] = (video?.avg_frame_rate ?? '').split('/').map(Number)
  const turn = (list?: Array<{ rotation?: number }>) => list?.find((d) => typeof d.rotation === 'number')?.rotation
  const matrix = turn(video?.side_data_list) ?? turn(data.frames?.[0]?.side_data_list)
  return {
    durationSec,
    videoDurationSec: parseFloat(video?.duration ?? '') || durationSec,
    width: video?.width,
    height: video?.height,
    rotation: matrix ?? (parseFloat(video?.tags?.rotate ?? '') || 0),
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    fps: den > 0 && num > 0 ? num / den : undefined,
  }
}

/** The size a player shows: a portrait phone clip is stored 1920×1080 with a ±90° matrix and plays 1080×1920. */
export function displaySize(p: ProbeResult): { width?: number; height?: number } {
  return Math.abs(p.rotation) % 180 === 90 ? { width: p.height, height: p.width } : { width: p.width, height: p.height }
}

type Exec = (bin: string, args: string[]) => Promise<{ stdout: string }>

const PICTURE = /\.(png|jpe?g|webp|gif|bmp)$/i

/**
 * Answers by file, kept while the file is unchanged (its time and size): the timeline asks for the same file's strip
 * and peaks on every zoom step. ponytail: one entry per file probed in this process, never trimmed (a few hundred
 * bytes each).
 */
const probed = new Map<string, { stamp: string; result: Promise<ProbeResult> }>()

/** `exec`: how ffprobe runs (a test hands in its own). */
export async function probeMedia(filePath: string, exec: Exec = execFileAsync): Promise<ProbeResult> {
  let stamp = ''
  try {
    const st = fs.statSync(filePath)
    stamp = `${st.mtimeMs}:${st.size}`
  } catch { /* not on disk: ffprobe says why */ }
  const have = stamp ? probed.get(filePath) : undefined
  if (have?.stamp === stamp) return have.result
  const result = (async () => {
    const bin = ffprobeBin()
    let stdout: string
    try {
      // A photo's EXIF orientation is on its first frame, not its stream (ffmpeg and the browser both draw it upright).
      const frame = PICTURE.test(filePath) ? ['-show_frames', '-read_intervals', '%+#1'] : []
      ;({ stdout } = await exec(bin, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ...frame, filePath]))
    } catch (e) {
      throw new Error(friendlyFfmpegError(e, bin))
    }
    return parseProbe(JSON.parse(stdout) as ProbeJson)
  })()
  if (stamp) {
    probed.set(filePath, { stamp, result })
    result.catch(() => probed.delete(filePath)) // a failed probe is asked again
  }
  return result
}
