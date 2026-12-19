'use client'

import { useEffect, useRef } from 'react'
import { needsResync } from '@/lib/generation/clip-compare'
import { coverCrop, lostRuns, lostSummary, paintFromGrey, type MarkTrack } from '@/lib/video/edit-marks'

/** Drawn at this width: plenty for an overlay, and cheap to repaint every frame. */
const OVERLAY_W = 256

/**
 * Follow it's overlay (spec 2026-11-29): the follow's mask clip, kept in step with the player and drawn over it in
 * the mark's pink. It plays from disk (`track.overlay` is an /api/video/file URL, never ComfyUI's /view). Greyed
 * when the follow no longer matches the keys. The track is the render size, cropped from the source as
 * VideoHelperSuite crops it (`coverCrop`), so it is drawn back into that part of the source's frame, not stretched.
 */
export default function MarkOverlay({ player, track, stale, hidden }: {
  player: { current: HTMLVideoElement | null }
  track: MarkTrack
  stale: boolean
  hidden: boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let raf = 0
    let drawn = -1
    const step = () => {
      raf = requestAnimationFrame(step)
      const p = player.current
      const o = video.current
      const c = canvas.current
      if (!p || !o || !c || !o.videoWidth || !p.videoWidth) return
      if (needsResync(p.currentTime, o.currentTime)) o.currentTime = Math.min(p.currentTime, o.duration || p.currentTime)
      if (p.paused !== o.paused) void (p.paused ? o.pause() : o.play().catch(() => {}))
      // A frame still being sought draws nothing; drawn then, it would stay blank until the time moved on.
      if (o.seeking || o.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      if (o.currentTime === drawn) return
      drawn = o.currentTime
      const w = OVERLAY_W
      const h = Math.round((OVERLAY_W * p.videoHeight) / p.videoWidth)
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      const k = w / p.videoWidth
      const { sx, sy, sw, sh } = coverCrop(p.videoWidth, p.videoHeight, o.videoWidth, o.videoHeight)
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(o, sx * k, sy * k, sw * k, sh * k)
      const frame = ctx.getImageData(0, 0, w, h)
      frame.data.set(paintFromGrey(frame.data, 140))
      ctx.putImageData(frame, 0, 0)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [player, track.overlay])

  return (
    <>
      <video ref={video} src={track.overlay} muted playsInline preload="auto" className="hidden" aria-hidden />
      <canvas
        ref={canvas}
        aria-label="The followed mark"
        className={`pointer-events-none absolute inset-0 h-full w-full rounded-xl ${hidden ? 'hidden' : ''} ${stale ? 'opacity-40 grayscale' : ''}`}
      />
    </>
  )
}

/**
 * Under the player's bar: how much is marked on each frame, the lost frames in the warning colour, and one line.
 * The render stops short of the clip's end (H3's frame grid), so the strip ends where the render does: the rest of
 * the bar is left empty, and each frame stands under its own moment of the player's timeline.
 */
export function MarkStrip({ shares, frames, stale }: { shares: number[]; frames: number; stale: boolean }) {
  if (shares.length === 0) return null
  const lost = new Set(lostRuns(shares).flatMap((r) => Array.from({ length: r.end - r.start + 1 }, (_, i) => r.start + i)))
  const peak = Math.max(...shares, 1e-6)
  return (
    <div className="flex w-full max-w-3xl shrink-0 flex-col gap-1 rounded-xl border border-border bg-card/90 px-3 py-2" role="group" aria-label="Where the mark is followed">
      <div className="flex h-3 w-full overflow-hidden rounded-sm">
        {shares.map((s, i) => (
          <span
            key={i}
            className={`h-full flex-1 ${lost.has(i) ? 'bg-destructive/70' : 'bg-[#ec4899]'}`}
            style={lost.has(i) ? undefined : { opacity: 0.35 + 0.65 * (s / peak) }}
          />
        ))}
        {frames > shares.length && <span className="h-full bg-muted" style={{ flex: `${frames - shares.length} 1 0%` }} title="Past the end of the edit" />}
      </div>
      <p className="text-[11px] text-muted-foreground" role="status">
        {stale ? 'The mark changed since this follow: press Follow it.' : lostSummary(shares)}
      </p>
    </div>
  )
}
