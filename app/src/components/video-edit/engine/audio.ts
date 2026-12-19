import { audioFades, type RenderPlan } from '@/lib/video-edit/plan'
import { gainAt } from '@/lib/video-edit/sound'
import { mediaUrl } from './decoder'

/**
 * The preview's sound: one buffer source per plan sound, through its volume line and then its fades, the same line and
 * linear fades the export's `volume` expression and `afade` filters apply (`PlanAudio.line` and `audioFades` are
 * shared). The AudioContext clock is what the picture follows.
 */

export async function decodeSound(ctx: BaseAudioContext, path: string): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(mediaUrl(path))
    return await ctx.decodeAudioData(await res.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * Start every sound that plays from `fromFrame` on (it may fall between frames), at `ctx.currentTime + leadSec`, into
 * `dest`. Returns a stop function (now, or at a context time).
 */
export function scheduleAudio(ctx: BaseAudioContext, plan: RenderPlan, fromFrame: number, buffers: Map<string, AudioBuffer>, dest: AudioNode, leadSec = 0.05): (when?: number) => void {
  const t0 = ctx.currentTime + leadSec
  const from = fromFrame / plan.fps
  const nodes: AudioScheduledSourceNode[] = []
  for (const a of plan.audio) {
    const buf = buffers.get(a.assetPath)
    if (!buf) continue
    const start = a.startFrame / plan.fps
    const len = a.frames / plan.fps
    if (start + len <= from) continue
    const into = Math.max(0, from - start) // seconds into this sound when playback starts
    const when = t0 + Math.max(0, start - from)

    // The volume line: its value where playback starts, then a ramp to each later point. The export makes every sound
    // stereo with ffmpeg's up-mix, which gives a mono sound 1/√2 a channel; the speakers would copy it at 1 (3 dB more).
    const k = buf.numberOfChannels === 1 ? Math.SQRT1_2 : 1
    const line = ctx.createGain()
    line.gain.setValueAtTime(k * gainAt(a.line, a.volume, into), when)
    for (const p of a.line) if (p.t > into) line.gain.linearRampToValueAtTime(k * p.gain, when + (p.t - into))

    const { inSec, outSec } = audioFades(plan, a)
    const fadeAt = (t: number) => {
      const fi = inSec > 0 ? Math.min(1, t / inSec) : 1
      const fo = outSec > 0 ? Math.min(1, (len - t) / outSec) : 1
      return Math.max(0, Math.min(fi, fo))
    }
    const fade = ctx.createGain()
    fade.gain.setValueAtTime(fadeAt(into), when)
    if (inSec > into) fade.gain.linearRampToValueAtTime(1, when + (inSec - into))
    if (outSec > 0) {
      const foStart = Math.max(into, len - outSec)
      fade.gain.setValueAtTime(fadeAt(foStart), when + (foStart - into))
      fade.gain.linearRampToValueAtTime(0, when + (len - into))
    }

    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(line).connect(fade).connect(dest)
    // A stand-in plays its file at the clip's speed: the file's seconds run `rate` times as fast as the timeline's.
    const rate = a.rate ?? 1
    if (rate !== 1) src.playbackRate.value = rate
    src.start(when, a.srcInSec + into * rate, (len - into) * rate)
    nodes.push(src)
  }
  return (at?: number) => nodes.forEach((n) => { try { n.stop(at) } catch { /* already ended */ } })
}
