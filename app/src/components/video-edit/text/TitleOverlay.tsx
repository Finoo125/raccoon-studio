'use client'

import { useRef, useState } from 'react'
import { clipLength } from '@/lib/video-edit/timeline'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { layoutOn } from '../title-png'

/**
 * The selected title on the monitor (part 7, D4): while it is on screen, a frame around its text that moves it where it
 * is dragged (`TitleSpec.at`, fractions of the frame, kept inside it by the layout). One drag is one undo step.
 */
export default function TitleOverlay() {
  const actions = useEditorActions()
  const model = useEditorStore((s) => s.editorModel)
  const selected = useEditorStore((s) => s.session.selectedClipIds)
  const playhead = useEditorStore((s) => s.session.playheadSec)
  const host = useRef<HTMLDivElement>(null)
  // A canvas to measure the title's lines with (the export's own layout, `layoutOn`).
  const [measure] = useState(() => (typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')))
  const { width: W, height: H, fps } = model.settings
  const clip = selected.length === 1 ? model.tracks.find((t) => t.kind === 'text')?.clips.find((c) => c.id === selected[0]) : undefined
  if (!clip?.title || playhead < clip.startSec || playhead >= clip.startSec + clipLength(clip, fps)) return null
  if (!measure) return null
  const track = model.tracks.find((t) => t.kind === 'text')
  // A hidden Text track shows no title, so nothing to move; a locked one shows where the title is, not a move cursor.
  if (track?.hidden) return null
  const { block } = layoutOn(measure, clip.title, W, H)
  const locked = !!track?.locked

  const drag = (e: React.PointerEvent<HTMLElement>) => {
    if (locked) return
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    // From where the title is drawn, not its stored `at`: one dragged past an edge stays at the edge, and the next drag
    // must move it at once (starting from the overshoot left a dead zone).
    const start = { x: block.x / W, y: block.y / H }
    const rect = host.current!.getBoundingClientRect()
    const x0 = e.clientX, y0 = e.clientY
    const gesture = `title-at-${clip.id}-${e.timeStamp}`
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    const move = (ev: PointerEvent) => {
      actions.setTitle(clip.id, { at: { x: clamp(start.x + (ev.clientX - x0) / rect.width), y: clamp(start.y + (ev.clientY - y0) / rect.height) } }, gesture)
    }
    const up = () => {
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.removeEventListener(t, up)
      el.removeEventListener('pointermove', move)
      actions.endGesture()
    }
    el.addEventListener('pointermove', move)
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(t, up)
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  return (
    <div ref={host} className="pointer-events-none absolute inset-0">
      <div role="button" aria-label={locked ? 'The title (its track is locked)' : 'Move the title'} aria-disabled={locked} tabIndex={0} onPointerDown={drag}
        className={`pointer-events-auto absolute rounded-sm border border-dashed ${locked ? 'cursor-default border-[#f5811e]/35' : 'cursor-move border-[#f5811e]/90'}`}
        style={{ left: pct(block.x, W), top: pct(block.y, H), width: pct(block.w, W), height: pct(block.h, H) }} />
    </div>
  )
}
