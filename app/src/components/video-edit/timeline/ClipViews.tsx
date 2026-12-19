'use client'

import { useEffect, useRef, useState } from 'react'
import { Type } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip, VolumePoint } from '@/types/movie'
import { clipLength, mediaLength, snapToFrame } from '@/lib/video-edit/timeline'
import { clipNeeds, specKey } from '@/lib/video-edit/derive-spec'
import { clipSegments, isRetimed } from '@/lib/video-edit/timing'
import { gainAt, planLine, toDb } from '@/lib/video-edit/sound'
import { gainToY, peakRange, waveformPath, yToGain } from '@/lib/video-edit/sound-ui'
import { stripCount } from '@/lib/video-edit/strip'
import ClipMenu from './ClipMenu'
import { useEditorGetState } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { cursorFor, useClipDrag } from './useClipDrag'
import { duckLabel } from '../sound/DuckingSection'
import { useEditorStore } from '../editor-store'
import { beatTimes } from '@/lib/video-edit/beats'
import { useBeats } from './beats-cache'

const peaksCache = new Map<string, Promise<number[]>>()
/** A file's waveform from the server (`/api/movies/media/peaks`), fetched once per file and bucket count. */
function usePeaks(path: string | undefined, buckets: number): number[] | null {
  const [peaks, setPeaks] = useState<number[] | null>(null)
  useEffect(() => {
    if (!path) return
    const key = `${path}|${buckets}`
    let p = peaksCache.get(key)
    if (!p) {
      p = fetch(`/api/movies/media/peaks?path=${encodeURIComponent(path)}&buckets=${buckets}`)
        .then((r) => (r.ok ? r.json() : { peaks: [] })).then((d: { peaks: number[] }) => d.peaks).catch(() => [])
      peaksCache.set(key, p)
    }
    let live = true
    void p.then((v) => { if (live) setPeaks(v) })
    return () => { live = false }
  }, [path, buckets])
  return peaks
}

/** Bars of a waveform for the part of a file a clip uses. */
export function Waveform({ asset, clip, height, color }: { asset: MovieAsset | undefined; clip: MovieClip; height: number; color: string }) {
  const BUCKETS_PER_SEC = 40
  const total = Math.max(1, Math.round((asset?.durationSec ?? 0) * BUCKETS_PER_SEC))
  const peaks = usePeaks(asset?.path, total)
  if (!peaks || peaks.length === 0) return null
  const [from, to] = peakRange(peaks.length, asset?.durationSec ?? 0, clip.inSec, clip.outSec)
  const bars = peaks.slice(from, to)
  return (
    <svg className="absolute inset-0 size-full" viewBox={`0 0 ${Math.max(1, bars.length)} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={waveformPath(bars, height)} fill={color} />
    </svg>
  )
}

interface ClipViewProps {
  clip: MovieClip
  asset: MovieAsset | undefined
  zoom: number
  selected: boolean
  locked: boolean
  left: string | null
  right: string | null
  /** Seconds of the transitions at each end: the box stops at their middle, so neighbours meet and never overlap. */
  tIn?: number
  tOut?: number
}

/** A clip on the video track: its thumbnail strip, name, and the drags that trim, roll, slip or move it. */
export function VideoClipView({ clip, asset, zoom, selected, locked, left, right, tIn = 0, tOut = 0 }: ClipViewProps) {
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  const failed = useEditorStore((s) => s.session.derived.failed)
  // A made file of this clip that failed (spec §4.6): a red dot naming it; the monitor's "≈" lists it too.
  const needs = asset ? clipNeeds(clip, asset, fps) : null
  const madeError = needs ? [needs.picture, needs.sound].map((x) => (x ? failed[specKey(x)] : undefined)).find(Boolean) : undefined
  const { drag, onPointerDown } = useClipDrag(clip, { left, right, video: true })
  const width = (clipLength(clip, fps) - tIn / 2 - tOut / 2) * zoom
  const n = stripCount(width)
  const strip = asset && !asset.offline ? `/api/movies/media/strip?path=${encodeURIComponent(asset.path)}&n=${n}&h=56` : null
  const dx = drag?.dx ?? 0
  const style: React.CSSProperties = {
    left: (clip.startSec + tIn / 2) * zoom + (drag?.mode === 'move' || drag?.mode === 'ripple-start' ? dx : 0),
    width: Math.max(4, width + (drag?.mode === 'ripple-end' ? dx : drag?.mode === 'ripple-start' ? -dx : 0)),
    cursor: locked ? 'not-allowed' : cursorFor(drag?.mode ?? null),
  }
  return (
    <ClipMenu clip={clip} asset={asset} kind="video" locked={locked}>
    <div role="button" tabIndex={0} aria-label={`${asset?.filename ?? 'Missing clip'}${selected ? ', selected' : ''}`} aria-pressed={selected}
      onPointerDown={locked ? undefined : onPointerDown}
      // The lane behind deselects on click; a click on a clip is the clip's.
      onClick={(e) => e.stopPropagation()}
      className={cn('absolute top-1 h-14 overflow-hidden rounded-md bg-muted outline outline-1 outline-border select-none', selected && 'outline-2 outline-[#f5811e]', drag && 'z-10 opacity-90')}
      style={style}>
      {strip && <img src={strip} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-fill" />}
      {asset?.offline && <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10.5px] text-destructive">File missing</span>}
      <span className="pointer-events-none absolute left-1.5 top-1 max-w-[calc(100%-12px)] truncate rounded bg-black/75 px-1.5 text-[10.5px] font-bold text-white">
        {asset?.filename.replace(/\.[^.]+$/, '') ?? 'Missing clip'}{clip.frame?.mode === 'fill' ? ' · fill' : ''}
      </span>
      {speedBadge(clip) && <span className="pointer-events-none absolute bottom-1 right-1.5 rounded bg-[#f5811e] px-1.5 font-mono text-[10px] font-bold text-white">{speedBadge(clip)}</span>}
      {isRetimed(clip) && clipSegments(clip, fps).filter((g) => g.rate === 0).map((g) => (
        <span key={g.startFrame} aria-label="Frozen frame" className="pointer-events-none absolute inset-y-0"
          style={{ left: (g.startFrame / fps - tIn / 2) * zoom, width: (g.frames / fps) * zoom, background: 'repeating-linear-gradient(135deg, rgba(255,255,255,0.35) 0 4px, transparent 4px 9px)' }} />
      ))}
      {madeError && <span role="img" aria-label={`Could not be made: ${madeError}`} title={`Could not be made: ${madeError}`} className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-destructive" />}
      {selected && <><span className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-[#f5811e]" /><span className="pointer-events-none absolute inset-y-0 right-0 w-1.5 bg-[#f5811e]" /></>}
      {drag?.mode === 'slip' && <span className="pointer-events-none absolute bottom-1 left-1.5 rounded bg-black/75 px-1.5 font-mono text-[10px] text-white">slip {(-(dx) / zoom).toFixed(2)} s</span>}
      {drag?.mode === 'roll' && <span className="pointer-events-none absolute bottom-1 left-1.5 rounded bg-black/75 px-1.5 font-mono text-[10px] text-white">roll {(dx / zoom).toFixed(2)} s</span>}
    </div>
    </ClipMenu>
  )
}

/** A retimed clip's badge on the timeline: "2×", "curve", "◀" for backwards; '' as recorded. */
export function speedBadge(c: MovieClip): string {
  const s = c.speed
  if (!s) return ''
  return [s.curve ? 'curve' : s.rate !== 1 ? `${Number(s.rate.toFixed(2))}×` : '', s.reverse ? '◀' : ''].filter(Boolean).join(' ')
}

/** "−6 dB": a gain as the timeline names it. */
export const dbLabel = (gain: number) => (gain <= 0 ? '−∞ dB' : `${String(Math.round(toDb(gain)) || 0).replace('-', '−')} dB`)

/**
 * A sound's shape over its clip (board "Sound"): white corner handles to drag in a fade, and the yellow volume line
 * (click it to add a point, drag a point, double-click a point to remove it). The line is drawn through the fades.
 * Every drag is one undo step. `clip` is the clip whose sound this is (a video clip for its own sound).
 */
export function SoundShape({ clip, width, height, locked }: { clip: MovieClip; width: number; height: number; locked: boolean }) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const svg = useRef<SVGSVGElement>(null)
  const [fade, setFade] = useState<{ edge: 'in' | 'out'; sec: number } | null>(null)
  const len = mediaLength(clip)
  if (len <= 0 || width <= 0) return null
  const pxPerSec = width / len
  const line = planLine(clip.volumePoints, clip.inSec, len)
  const fadeIn = fade?.edge === 'in' ? fade.sec : clip.fadeInSec ?? 0
  const fadeOut = fade?.edge === 'out' ? fade.sec : clip.fadeOutSec ?? 0
  const shown = (t: number) => {
    const fi = fadeIn > 0 ? Math.min(1, t / fadeIn) : 1
    const fo = fadeOut > 0 ? Math.min(1, (len - t) / fadeOut) : 1
    return gainAt(line, clip.volume, t) * Math.max(0, Math.min(fi, fo))
  }
  const knots = [...new Set([0, fadeIn, len - fadeOut, len, ...line.map((p) => p.t)])].filter((t) => t >= 0 && t <= len).sort((a, b) => a - b)
  const drawn = knots.map((t) => `${t * pxPerSec},${gainToY(shown(t), height)}`).join(' ')
  const points = (clip.volumePoints ?? []).map((p, i) => ({ i, x: (p.atSec - clip.inSec) * pxPerSec, y: gainToY(p.gain, height) }))
    .filter((p) => p.x >= 0 && p.x <= width)
  const fps = () => getState().editorModel.settings.fps
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  /** Drag point `index` of `start` (a fresh copy of the clip's points); each move is part of one gesture. */
  const dragPoint = (e: React.PointerEvent, start: VolumePoint[], index: number) => {
    const el = e.currentTarget as HTMLElement // an SVG element at run time; the same pointer events
    el.setPointerCapture(e.pointerId)
    const gesture = `line-${clip.id}`
    const lo = index > 0 ? start[index - 1].atSec + 1 / fps() : clip.inSec
    const hi = index < start.length - 1 ? start[index + 1].atSec - 1 / fps() : clip.outSec
    const move = (ev: PointerEvent) => {
      const { x, y } = local(ev)
      const atSec = Math.min(hi, Math.max(lo, snapToFrame(clip.inSec + x / pxPerSec, fps())))
      actions.setVolumePoints(clip.id, start.map((p, i) => (i === index ? { ...p, atSec, gain: yToGain(y, height) } : p)), gesture)
    }
    // A cancelled drag (a touch the browser took over) ends its undo step too, or the next edit joins it (review #27).
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); actions.endGesture() }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const stop = (e: React.PointerEvent) => { e.preventDefault(); e.stopPropagation(); actions.selectClips([clip.id]) }

  const onLine = (e: React.PointerEvent) => {
    if (locked || e.button !== 0) return
    stop(e)
    const { x } = local(e)
    const atSec = snapToFrame(clip.inSec + x / pxPerSec, fps())
    const next = [...(clip.volumePoints ?? []), { atSec, gain: gainAt(line, clip.volume, atSec - clip.inSec) }].sort((a, b) => a.atSec - b.atSec)
    actions.setVolumePoints(clip.id, next, `line-${clip.id}`)
    dragPoint(e, next, next.findIndex((p) => p.atSec === atSec))
  }

  const onFade = (e: React.PointerEvent, edge: 'in' | 'out') => {
    if (locked || e.button !== 0) return
    stop(e)
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const from = edge === 'in' ? clip.fadeInSec ?? 0 : clip.fadeOutSec ?? 0
    const at = (ev: PointerEvent) => Math.min(len, Math.max(0, snapToFrame(from + ((ev.clientX - x0) / pxPerSec) * (edge === 'in' ? 1 : -1), fps())))
    const move = (ev: PointerEvent) => setFade({ edge, sec: at(ev) })
    // A cancelled drag (a touch the browser took over) changes nothing.
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setFade(null)
      const sec = at(ev)
      if (ev.type === 'pointerup' && sec !== from) actions.setClipSound(clip.id, edge === 'in' ? { fadeInSec: sec } : { fadeOutSec: sec })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const handle = 'absolute top-0.5 z-10 size-[11px] rounded-[3px] border-2 border-[#111318] bg-white'
  return (
    <>
      <svg ref={svg} className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <polyline points={drawn} fill="none" stroke="#ffd27a" strokeWidth={1.5} />
        {!locked && (
          <polyline points={drawn} fill="none" stroke="transparent" strokeWidth={10} className="pointer-events-auto cursor-copy"
            data-testid={`volume-line-${clip.id}`} onPointerDown={onLine} />
        )}
        {points.map((p) => (
          <circle key={p.i} cx={p.x} cy={p.y} r={4} fill="#ffd27a" stroke="#111318" strokeWidth={1.5}
            className={cn(!locked && 'pointer-events-auto cursor-grab')} data-testid={`volume-point-${clip.id}`}
            onPointerDown={(e) => { if (locked || e.button !== 0) return; stop(e); dragPoint(e, [...clip.volumePoints!], p.i) }}
            onDoubleClick={(e) => { e.stopPropagation(); if (!locked) actions.setVolumePoints(clip.id, clip.volumePoints!.filter((_q, i) => i !== p.i)) }} />
        ))}
      </svg>
      {!locked && (
        <>
          <span role="slider" aria-label="Fade in" aria-valuenow={fadeIn} title="Drag to fade in" className={cn(handle, 'cursor-ew-resize')}
            style={{ left: Math.min(width - 11, Math.max(0, fadeIn * pxPerSec - 5)) }} onPointerDown={(e) => onFade(e, 'in')} />
          <span role="slider" aria-label="Fade out" aria-valuenow={fadeOut} title="Drag to fade out" className={cn(handle, 'cursor-ew-resize')}
            style={{ left: Math.max(0, Math.min(width - 11, width - fadeOut * pxPerSec - 6)) }} onPointerDown={(e) => onFade(e, 'out')} />
        </>
      )}
      {fade && (
        <span className="pointer-events-none absolute top-0.5 z-10 rounded bg-black/75 px-1 font-mono text-[10px] text-[#ffd27a]"
          style={fade.edge === 'in' ? { left: fade.sec * pxPerSec + 10 } : { right: fade.sec * pxPerSec + 10 }}>
          fade {fade.edge} {fade.sec.toFixed(1)} s
        </span>
      )}
    </>
  )
}

/** A clip on a sound track: its waveform, freely placed. */
export function SoundClipView({ clip, asset, zoom, selected, locked, color, bg, music = false }: Omit<ClipViewProps, 'left' | 'right' | 'tIn' | 'tOut'> & { color: string; bg: string; music?: boolean }) {
  const { drag, onPointerDown } = useClipDrag(clip, { left: null, right: null, video: false })
  const showBeats = useEditorStore((s) => s.session.showBeats)
  const beats = useBeats(asset?.path, music && showBeats)
  const width = mediaLength(clip) * zoom
  // Where its first dip starts, for the "−12 dB while the voice speaks" label.
  const firstDip = clip.ducking?.on ? clip.volumePoints?.find((p) => p.duck && p.atSec >= clip.inSec && p.atSec < clip.outSec) : undefined
  const dip = firstDip ? Math.max(0, (firstDip.atSec - clip.inSec) * zoom) : null
  const dx = drag?.dx ?? 0
  return (
    <ClipMenu clip={clip} asset={asset} kind="sound" locked={locked}>
    <div role="button" tabIndex={0} aria-label={`${asset?.filename ?? 'Missing sound'}${selected ? ', selected' : ''}`} aria-pressed={selected}
      onPointerDown={locked ? undefined : onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className={cn('absolute top-1 bottom-1 overflow-hidden rounded-md outline outline-1 select-none', selected && 'outline-2 outline-[#f5811e]', clip.muted && 'opacity-50')}
      style={{
        left: clip.startSec * zoom + (drag?.mode === 'move' || drag?.mode === 'ripple-start' ? dx : 0),
        width: Math.max(4, width + (drag?.mode === 'ripple-end' ? dx : drag?.mode === 'ripple-start' ? -dx : 0)),
        background: bg, outlineColor: selected ? undefined : color,
      }}>
      <Waveform asset={asset} clip={clip} height={40} color={color} />
      <span className="pointer-events-none absolute left-4 top-0.5 truncate text-[10px] font-bold text-white/90">{asset?.filename ?? 'Missing sound'} · {dbLabel(clip.volume)}{clip.muted ? ' · muted' : ''}</span>
      {!drag && <SoundShape clip={clip} width={Math.max(4, width)} height={38} locked={locked} />}
      {beats && beatTimes(clip, beats).map((t) => (
        <span key={t} data-testid="beat" className="pointer-events-none absolute bottom-0 h-2.5 w-0.5 bg-[#ffd27a]" style={{ left: (t - clip.startSec) * zoom }} />
      ))}
      {dip !== null && clip.ducking && (
        <span className="pointer-events-none absolute top-[18px] z-10 rounded-[5px] bg-[#2a1f3d] px-1.5 text-[10.5px] font-bold text-[#e2d6ff]" style={{ left: dip }}>
          {duckLabel(clip.ducking)}
        </span>
      )}
    </div>
    </ClipMenu>
  )
}

/** A title on the Text track (Main board: blue on navy with a type mark); moves and trims freely, like a sound clip. */
export function TitleClipView({ clip, zoom, selected, locked }: { clip: MovieClip; zoom: number; selected: boolean; locked: boolean }) {
  const { drag, onPointerDown } = useClipDrag(clip, { left: null, right: null, video: false })
  const words = clip.title?.text.split('\n')[0] || 'Title'
  const dx = drag?.dx ?? 0
  return (
    <ClipMenu clip={clip} kind="title" locked={locked}>
    <div role="button" tabIndex={0} aria-label={`Title: ${words}${selected ? ', selected' : ''}`} aria-pressed={selected}
      onPointerDown={locked ? undefined : onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className={cn('absolute top-1 bottom-1 flex items-center gap-1 overflow-hidden rounded-md border px-1.5 select-none', selected ? 'border-2 border-[#f5811e]' : 'border-[#4a6db0]')}
      style={{
        left: clip.startSec * zoom + (drag?.mode === 'move' || drag?.mode === 'ripple-start' ? dx : 0),
        width: Math.max(4, mediaLength(clip) * zoom + (drag?.mode === 'ripple-end' ? dx : drag?.mode === 'ripple-start' ? -dx : 0)),
        background: '#1d2a44',
      }}>
      <Type className="size-3 shrink-0 text-[#c9d9ff]" aria-hidden />
      <span className="pointer-events-none truncate text-[10.5px] font-bold uppercase text-[#c9d9ff]">{words}</span>
    </div>
    </ClipMenu>
  )
}
