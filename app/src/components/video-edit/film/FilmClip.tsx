'use client'

import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { clipLength } from '@/lib/video-edit/timeline'
import { shotLabel, stripBox } from '@/lib/video-edit/film-cut'
import { stripCount } from '@/lib/video-edit/strip'
import { useEditorStore } from '../editor-store'
import { cursorFor, useClipDrag } from '../timeline/useClipDrag'
import FilmClipMenu from './FilmClipMenu'

/**
 * One shot on the light editor's track: a filmstrip of the part of the take it uses (the whole take's strip, sized and
 * shifted), its name, orange handles when selected. Edges trim (ripple), the middle drags it to a new place.
 */
export default function FilmClip({ clip, asset, zoom, selected, track }: {
  clip: MovieClip; asset: MovieAsset | undefined; zoom: number; selected: boolean
  /** Every clip on the track: a move shows a drop line where it would land. */
  track: MovieClip[]
}) {
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  // No neighbours: an edge drag is always a ripple trim here (a roll is the trim view's "Move both together").
  const { drag, onPointerDown } = useClipDrag(clip, { left: null, right: null, video: true })
  const width = clipLength(clip, fps) * zoom
  const dx = drag?.dx ?? 0
  const move = drag?.mode === 'move'
  // The editor's own rule (moveClipTo → indexAt): the clip goes before the first other clip whose middle is past its new start.
  let dropSec: number | null = null
  if (move) {
    const others = track.filter((c) => c.id !== clip.id)
    const at = others.filter((c) => c.startSec + clipLength(c, fps) / 2 < clip.startSec + dx / zoom).length
    const last = others[others.length - 1]
    dropSec = at < others.length ? others[at].startSec : last ? last.startSec + clipLength(last, fps) : 0
  }
  const box = asset && !asset.offline ? stripBox(clip, asset, width) : null
  const strip = box ? `/api/movies/media/strip?path=${encodeURIComponent(asset!.path)}&n=${stripCount(box.width)}&h=56` : null
  const style: React.CSSProperties = {
    left: clip.startSec * zoom + (move || drag?.mode === 'ripple-start' ? dx : 0),
    width: Math.max(4, width + (drag?.mode === 'ripple-end' ? dx : drag?.mode === 'ripple-start' ? -dx : 0)),
    cursor: cursorFor(drag?.mode === 'slip' ? 'move' : drag?.mode ?? null),
  }
  const label = shotLabel(asset) || 'Missing clip'
  return (
    <>
    {dropSec !== null && <span aria-hidden className="pointer-events-none absolute -top-1 z-30 h-[66px] w-0.5 bg-[#f5811e]" style={{ left: dropSec * zoom - 1 }} />}
    <FilmClipMenu clip={clip} asset={asset}>
      <div role="button" tabIndex={0} aria-label={`${label}${selected ? ', selected' : ''}`} aria-pressed={selected}
        onPointerDown={(e) => { if (!e.altKey) onPointerDown(e) }}
        onClick={(e) => e.stopPropagation()}
        className={cn('absolute top-1 h-14 overflow-hidden rounded-md bg-muted outline outline-1 outline-border select-none', selected && 'outline-2 outline-[#f5811e]', drag && 'z-20 opacity-90')}
        style={style}>
        {strip && box && <img src={strip} alt="" draggable={false} className="pointer-events-none absolute inset-y-0 max-w-none" style={{ left: box.left, width: box.width, height: '100%', objectFit: 'fill' }} />}
        {asset?.offline && <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10.5px] text-destructive">Take missing</span>}
        <span className="pointer-events-none absolute left-1.5 top-1 max-w-[calc(100%-12px)] truncate rounded bg-black/75 px-1.5 text-[10.5px] font-bold text-white">{label}</span>
        {selected && <><span className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-[#f5811e]" /><span className="pointer-events-none absolute inset-y-0 right-0 w-1.5 bg-[#f5811e]" /></>}
      </div>
    </FilmClipMenu>
    </>
  )
}
