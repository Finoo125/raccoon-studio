import { displaySize, probeMedia } from '@/lib/movies/ffprobe'
import { framesFromDuration } from './edit-source'

/** What Edit needs to know about a clip before it can build a graph. */
export interface ClipProbe { width: number; height: number; durationSec: number; frames: number; hasAudio: boolean; fps?: number }

/**
 * Probe a clip ComfyUI serves (its `/view` URL) for Edit: size, length, sound.
 * Server-only (it spawns ffprobe), which is why it is not in edit-source.ts —
 * the browser imports that file. Throws when ffprobe cannot read the URL.
 */
export async function probeEditSource(url: string): Promise<ClipProbe | { error: string }> {
  const p = await probeMedia(url)
  if (!p.hasVideo || !p.width || !p.height) return { error: 'That file has no video stream' }
  // Display orientation, not coded: a portrait phone clip is stored 1920×1080
  // with a ±90° matrix, VHS hands over upright frames, and sizing the render
  // off the coded shape centre-crops them into a landscape band.
  const { width, height } = displaySize(p)
  // Off the video stream: the container's duration includes audio overhang,
  // and a frame count VHS cannot deliver makes AddGuide drop a whole 17.
  const frames = framesFromDuration(p.videoDurationSec)
  // A recording with no duration in its header (MediaRecorder .webm, a raw stream) reads as 0 frames: said, not
  // left as "Still reading the clip…" forever.
  if (!(frames > 0)) return { error: "Can't read this clip's length. Re-save it as an MP4 and try again." }
  return { width: width!, height: height!, durationSec: p.durationSec, frames, hasAudio: p.hasAudio, fps: p.fps }
}
