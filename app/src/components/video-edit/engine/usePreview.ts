'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { RenderPlan } from '@/lib/video-edit/plan'
import { PreviewEngine } from './preview-engine'
import { titlePngs } from '../title-png'
import type { TitleImage } from '@/lib/video-edit/export-request'

declare global {
  interface Window {
    /** Dev builds only: the parity check drives the preview through this (app/live/preview-parity.mjs). */
    __raccoonPreview?: {
      seek(frame: number): Promise<unknown>; readPixels(): Uint8Array; stats(): { decodeMs: number[]; dropped: number; drawn: number; decoders: number; sounds: number }; approx(): boolean
      /** Peak dBFS of each channel now (what the meter shows). */
      levels(): [number, number]
      /** The preview's sound for these frames, rendered offline (sound-parity.mjs compares it with the export's). */
      renderSound(fromFrame: number, frames: number): Promise<Float32Array[]>
      /** The titles as the export dialog sends them, drawn at w×h (preview-parity.mjs exports with them). */
      titlePngs(w: number, h: number): Promise<TitleImage[]>
    }
  }
}

export interface Preview {
  playing: boolean
  frame: number
  /** The preview cannot run in this browser at all. */
  error: string | null
  /** The last frame could not be drawn (cleared by the next one that can). */
  drawError: string | null
  /** A clip's exact colours are still being prepared; a close stand-in is shown (the "≈" mark). */
  approxColour: boolean
  /** Before/After: left of this fraction of the width the clips show without their grade; null = off. */
  setSplit(x: number | null): void
  /** The frame on screen as RGBA rows, top row first (the Colour workspace's scopes read it). */
  readPixels(): { data: Uint8Array; w: number; h: number } | null
  play(): void
  pause(): void
  seek(frame: number): void
  step(delta: number): void
  shuttle(rate: -2 | -1 | 0 | 1 | 2): void
}

/**
 * The live preview's readers for the timeline's meter (one editor per page): peak levels, and the short-term loudness.
 * Null while there is no preview.
 */
export const meterSource: { levels: (() => [number, number]) | null; lufs: (() => number | null) | null } = { levels: null, lufs: null }

/** The frame-exact preview of a render plan on a canvas (see PreviewEngine). */
export const NO_WEBCODECS = 'This browser can’t preview video (needs WebCodecs: Chrome/Edge, Firefox 130+, Safari 16.4+)'

/** A frame that could not be drawn while paused (a playback error comes named from the engine). */
const frameError = (err: unknown) => `This frame could not be drawn: ${err instanceof Error ? err.message : String(err)}`

export function usePreview(
  plan: RenderPlan,
  canvas: RefObject<HTMLCanvasElement | null>,
  quality: 'full' | 'half',
  onStopped: () => void = () => {},
  /** Playback paused by an error (a broken take, a graphics reset): not an end, so no loop. */
  onHalted: () => void = () => {},
): Preview {
  const stopped = useRef(onStopped)
  const halted = useRef(onHalted)
  useEffect(() => { stopped.current = onStopped; halted.current = onHalted })
  const engine = useRef<PreviewEngine | null>(null)
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drawError, setDrawError] = useState<string | null>(null)
  const [approxColour, setApproxColour] = useState(false)

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    // No WebCodecs: one plain line for the whole monitor instead of an error per clip.
    if (typeof VideoDecoder === 'undefined') {
      queueMicrotask(() => setError(NO_WEBCODECS))
      return
    }
    let e: PreviewEngine
    try {
      e = new PreviewEngine(
        el,
        (f, p) => { setFrame(f); setPlaying(p); setDrawError(null); setApproxColour(e.approxColour) },
        () => stopped.current(),
        // A broken take paused playback: the monitor's error line names it until a frame draws again.
        (message) => { setPlaying(false); setDrawError(message); halted.current() },
      )
    } catch (err) {
      // The canvas (an outside system) refused WebGL; report it like any later engine failure, outside the effect.
      const message = err instanceof Error ? err.message : String(err)
      queueMicrotask(() => setError(message))
      return
    }
    engine.current = e
    const read = () => e.levels()
    const loud = () => e.shortTermLufs()
    meterSource.levels = read
    meterSource.lufs = loud
    if (process.env.NODE_ENV !== 'production') {
      window.__raccoonPreview = {
        seek: (f) => e.drawAt(f),
        readPixels: () => e.readPixels(),
        stats: () => ({ decodeMs: [...e.decodeMs], dropped: e.dropped, drawn: e.drawn, decoders: e.decodersOpen, sounds: e.soundsHeld().length }),
        approx: () => e.approxColour,
        levels: () => e.levels(),
        renderSound: (from, frames) => e.renderSound(from, frames),
        titlePngs: async (w, h) => (e.plan ? titlePngs(e.plan, w, h) : []),
      }
    }
    return () => {
      e.dispose()
      engine.current = null
      if (meterSource.levels === read) meterSource.levels = null
      if (meterSource.lufs === loud) meterSource.lufs = null
      if (window.__raccoonPreview) delete window.__raccoonPreview
    }
  }, [canvas])

  useEffect(() => {
    const e = engine.current
    if (!e) return
    e.setPlan(plan, quality)
    void e.drawAt(e.frame).then(() => { setDrawError(null); setApproxColour(e.approxColour) }, (err: unknown) => setDrawError(frameError(err)))
  }, [plan, quality])

  const run = (fn: (e: PreviewEngine) => Promise<void> | void) => {
    const e = engine.current
    if (e) void Promise.resolve(fn(e)).catch((err: unknown) => setDrawError(frameError(err)))
  }

  return {
    playing,
    frame,
    error,
    drawError,
    approxColour,
    setSplit: (x) => run((e) => { e.setSplit(x); return e.drawAt(e.frame).then(() => undefined) }),
    readPixels: () => {
      const e = engine.current
      const el = canvas.current
      return e && el ? { data: e.readPixels(), w: el.width, h: el.height } : null
    },
    play: () => run((e) => e.shuttle(1)),
    pause: () => run((e) => { e.pause(); setPlaying(false) }),
    seek: (f) => run((e) => e.seek(f)),
    step: (d) => run((e) => e.seek(e.frame + d)),
    shuttle: (rate) => run((e) => { setPlaying(rate !== 0); return e.shuttle(rate) }),
  }
}
