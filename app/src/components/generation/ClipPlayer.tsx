'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pause, Play, Repeat, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { beforeTime, cutEnd, cutFromHandles, needsResync, nextCutEnd } from '@/lib/generation/clip-compare'
import { domShortcut } from '@/lib/generation/canvas-keys'

/** The longest part Cut keeps (362 frames at 24 fps) and the shortest it can (5 frames). */
const CUT_MAX = 362 / 24
const CUT_MIN = 5 / 24

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`

/**
 * Edit Video's player (spec 2026-11-28): the clip with its own bar, and Before /
 * After. After is the master; Before sits under it, follows its clock (shifted by
 * `startInParent` for a cut step) and shows where After is clipped away at
 * `split` %, or alone while `holdBefore`. The two are matched by time, so a step
 * with another size or frame rate compares correctly.
 *
 * With `cut` (the Cut task), a start and an end handle mark the part to keep and
 * playback loops inside it. `null` = no part picked yet: the first one is the
 * start of the clip, as long as an edit takes.
 */
export default function ClipPlayer({ src, beforeSrc, startInParent = 0, compare, holdBefore, split, onSplit, cut, onCut, onError, onBeforeError, playerRef, keyboard = true, marks, onMark, overlay, below }: {
  src: string
  /** The step this clip came from; absent = nothing to compare with. */
  beforeSrc?: string | null
  startInParent?: number
  compare: boolean
  holdBefore: boolean
  split: number
  onSplit(v: number): void
  /** The part Cut keeps; undefined = Cut is not the task. */
  cut?: { startSec: number; endSec: number } | null
  onCut?(range: { startSec: number; endSec: number }): void
  onError(): void
  onBeforeError?(): void
  /** Mark an area: the canvas reads the frame under the playhead from this element. */
  playerRef?: { current: HTMLVideoElement | null }
  /** Off while marking: Space then pans the mark stage instead of playing. */
  keyboard?: boolean
  /** Marked frames (24 fps), drawn as ticks on the bar; a click opens that frame. */
  marks?: number[]
  onMark?(frame: number): void
  /** Drawn over the clip, the same size (Follow it's mark). */
  overlay?: ReactNode
  /** Under the bar (Follow it's strip). */
  below?: ReactNode
}) {
  const after = useRef<HTMLVideoElement | null>(null)
  const before = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [muted, setMuted] = useState(false)
  const [loop, setLoop] = useState(true)
  const showBefore = !!beforeSrc && (compare || holdBefore)

  /** Before follows After: same moment, re-seeked only once it has drifted. */
  const follow = () => {
    const a = after.current
    const b = before.current
    if (!a || !b || !Number.isFinite(b.duration)) return
    if (needsResync(a.currentTime, b.currentTime, startInParent)) b.currentTime = Math.min(beforeTime(a.currentTime, startInParent), b.duration)
    if (a.paused !== b.paused) void (a.paused ? b.pause() : b.play().catch(() => {}))
  }

  const toggle = () => {
    const a = after.current
    if (!a) return
    void (a.paused ? a.play().catch(() => {}) : a.pause())
  }

  // Cut with no part picked yet: start with the beginning of the clip, as long as an edit takes.
  useEffect(() => {
    if (cut === null && duration > CUT_MIN && onCut) onCut({ startSec: 0, endSec: Math.min(duration, CUT_MAX) })
  }, [cut, duration, onCut])
  /** Move a handle; the other follows so the part stays between the shortest and the longest an edit takes. */
  const moveCut = (edge: 'start' | 'end', value: number) => {
    if (!cut || !onCut) return
    let startSec = cut.startSec
    let endSec = cut.endSec
    if (edge === 'start') {
      startSec = Math.max(0, Math.min(value, duration - CUT_MIN))
      endSec = Math.min(duration, Math.max(startSec + CUT_MIN, Math.min(endSec, startSec + CUT_MAX)))
    } else {
      endSec = Math.min(duration, Math.max(value, CUT_MIN))
      startSec = Math.max(0, Math.min(startSec, endSec - CUT_MIN), endSec - CUT_MAX)
    }
    onCut({ startSec, endSec })
    const a = after.current
    if (a) a.currentTime = edge === 'start' ? startSec : Math.max(startSec, cutEnd(startSec, endSec) - 0.05)
  }
  const kept = cut ? cutFromHandles(cut.startSec, cut.endSec) : null
  // Only certain lengths can be kept, so the End handle, the bar and the loop stand where the kept part ends.
  const endSec = cut ? cutEnd(cut.startSec, cut.endSec) : 0

  // Space plays and pauses, but never while typing or on a focused button (domShortcut).
  useEffect(() => {
    if (!keyboard) return
    const down = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !domShortcut(e)) return
      e.preventDefault()
      const a = after.current
      if (a) void (a.paused ? a.play().catch(() => {}) : a.pause())
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [keyboard])

  return (
    <div className="flex h-full w-full min-h-0 flex-col items-center justify-center gap-3 p-6">
      <div className="relative flex min-h-0 max-w-full flex-1 items-center justify-center">
        <div className="relative max-h-full max-w-full">
          {showBefore && (
            <video
              ref={before}
              src={beforeSrc!}
              muted
              playsInline
              preload="auto"
              aria-label="Before"
              className="absolute inset-0 h-full w-full rounded-xl object-fill"
              onLoadedMetadata={follow}
              onError={onBeforeError}
            />
          )}
          <video
            ref={(el) => { after.current = el; if (playerRef) playerRef.current = el }}
            src={src}
            autoPlay
            loop={loop}
            muted={muted}
            playsInline
            aria-label="Clip to edit"
            // Room for what sits under the bar (Follow it's strip), so the bar never covers the clip.
            className={`relative block max-w-full rounded-xl object-contain canvas-artifact ${below ? 'max-h-[calc(100vh-26rem)]' : 'max-h-[calc(100vh-22rem)]'}`}
            style={{
              ...(showBefore && compare && !holdBefore ? { clipPath: `inset(0 0 0 ${split}%)` } : {}),
              ...(showBefore && holdBefore ? { opacity: 0 } : {}),
            }}
            onClick={toggle}
            onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration || 0); setTime(0) }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget
              // While cutting, play only the part: what is heard and seen is what will be kept.
              if (cut && !v.paused && (v.currentTime >= endSec || v.currentTime < cut.startSec - 0.05)) v.currentTime = cut.startSec
              setTime(v.currentTime)
              follow()
            }}
            onSeeked={follow}
            onPlay={() => { setPlaying(true); follow() }}
            onPause={() => { setPlaying(false); follow() }}
            onError={onError}
          />
          {overlay}
          {showBefore && (
            <>
              <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/65 px-2 py-0.5 text-xs font-semibold text-white">Before</span>
              {!holdBefore && <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-black/65 px-2 py-0.5 text-xs font-semibold text-white">After</span>}
              {compare && !holdBefore && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={split}
                  aria-label="Before / After split"
                  onChange={(e) => onSplit(Number(e.target.value))}
                  className="absolute inset-x-6 bottom-4 accent-primary"
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* The bar: one clock for both clips. */}
      <div className="flex w-full max-w-3xl shrink-0 items-center gap-2 rounded-xl border border-border bg-card/90 px-3 py-2" role="group" aria-label="Player">
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle}>
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <div className="relative flex min-w-0 flex-1 items-center">
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.01}
            value={Math.min(time, duration || 0)}
            aria-label="Position in the clip"
            disabled={!duration}
            onChange={(e) => {
              const a = after.current
              if (a) a.currentTime = Number(e.target.value)
              setTime(Number(e.target.value))
            }}
            className="min-w-0 flex-1 accent-primary"
          />
          {duration > 0 && marks?.map((f) => (
            <button
              key={f}
              type="button"
              title={`Marked frame ${f}: open its mark`}
              aria-label={`Marked frame ${f}`}
              onClick={() => onMark?.(f)}
              className="absolute -top-2 h-3 w-1.5 -translate-x-1/2 rounded-sm bg-[#ec4899] ring-1 ring-background"
              style={{ left: `${Math.min(100, ((f + 0.5) / 24 / duration) * 100)}%` }}
            />
          ))}
        </div>
        <span className="shrink-0 whitespace-nowrap text-right font-mono text-xs tabular-nums text-muted-foreground">{clock(time)} / {clock(duration)}</span>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={muted ? 'Sound on' : 'Sound off'} aria-pressed={!muted} title={muted ? 'Sound on' : 'Sound off'} onClick={() => setMuted((m) => !m)}>
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </Button>
        <Button variant={loop ? 'secondary' : 'ghost'} size="icon" className="h-8 w-8" aria-label="Loop" aria-pressed={loop} title="Loop" onClick={() => setLoop((l) => !l)}>
          <Repeat className="h-4 w-4" />
        </Button>
      </div>
      {below}
      {cut && duration > 0 && (
        <div className="flex w-full max-w-3xl shrink-0 flex-col gap-1.5 rounded-xl border border-primary/40 bg-card/90 px-3 py-2" role="group" aria-label="Part to keep">
          {/* The part, drawn on the clip's own length. */}
          <div className="relative h-1.5 rounded-full bg-muted">
            <span className="absolute inset-y-0 rounded-full bg-primary" style={{ left: `${(cut.startSec / duration) * 100}%`, width: `${((endSec - cut.startSec) / duration) * 100}%` }} />
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-9 shrink-0 font-semibold text-foreground">Start</span>
            <input type="range" min={0} max={duration} step={1 / 24} value={cut.startSec} aria-label="Start of the part to keep" onChange={(e) => moveCut('start', Number(e.target.value))} className="min-w-0 flex-1 accent-primary" />
            <span className="w-12 shrink-0 text-right font-mono tabular-nums">{clock(cut.startSec)}</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-9 shrink-0 font-semibold text-foreground">End</span>
            <input type="range" min={0} max={duration} step={1 / 24} value={endSec} aria-label="End of the part to keep" onChange={(e) => moveCut('end', Number(e.target.value))}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : null
                if (!step) return
                e.preventDefault()
                moveCut('end', nextCutEnd(cut.startSec, cut.endSec, step))
              }}
              className="min-w-0 flex-1 accent-primary" />
            <span className="w-12 shrink-0 text-right font-mono tabular-nums">{clock(endSec)}</span>
          </div>
          <p className="text-[11px] text-muted-foreground" role="status">
            {kept ? `Keeps ${(kept.frames / 24).toFixed(1)} s. An edit takes up to 15 s.` : 'This part is too short to keep.'}
          </p>
        </div>
      )}
    </div>
  )
}
