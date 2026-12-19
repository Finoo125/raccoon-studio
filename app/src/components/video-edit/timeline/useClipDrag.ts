'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import type { MovieClip } from '@/types/movie'
import { clipLength } from '@/lib/video-edit/timeline'
import { beatTimes } from '@/lib/video-edit/beats'
import { beatsOf } from './beats-cache'
import { useEditorGetState } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { trimModeAt, type TrimMode } from './trim-mode'

const SNAP_PX = 8

/** Edges and the playhead a drag snaps to (every clip on every track, except the one dragged), and `extra` (beats). */
function snapTargets(tracks: { clips: MovieClip[] }[], except: string, playhead: number, fps: number, extra: number[] = []): number[] {
  const out = [0, playhead, ...extra]
  for (const t of tracks) for (const c of t.clips) if (c.id !== except) out.push(c.startSec, c.startSec + clipLength(c, fps))
  return out
}

export interface ClipDrag { mode: TrimMode; dx: number }

/**
 * Pointer drags on a clip: move, ripple trim, roll or slip, picked by where the drag starts (`trimModeAt`). The clip
 * follows the pointer visually; the edit lands once, on release, so one drag is one undo step. With the Blade tool a
 * click cuts there instead.
 */
export function useClipDrag(clip: MovieClip, opts: { left: string | null; right: string | null; video: boolean }) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const [drag, setDrag] = useState<ClipDrag | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    // Without this Chrome cancels a hand-rolled drag a few pixels in (memory: pointer-drag-cancels).
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const { session, editorModel } = getState()
    const zoom = session.zoom

    if (session.tool === 'blade') {
      // Time from where the box sits on the lane (a clip's box starts at the middle of its transition, not at startSec).
      actions.setPlayhead((el.offsetLeft + e.clientX - rect.left) / zoom)
      actions.selectClips([clip.id])
      if (!actions.split()) toast.info('Cut inside the clip, away from a transition')
      return
    }
    const ids = session.selectedClipIds
    actions.selectClips(e.shiftKey ? (ids.includes(clip.id) ? ids : [...ids, clip.id]) : [clip.id])

    const nearCut = e.clientX - rect.left < rect.width / 2 ? (opts.left ? 'left' : null) : opts.right ? 'right' : null
    const mode = trimModeAt(e.clientX - rect.left, rect.width, opts.video ? nearCut : null, e.altKey && opts.video)
    const startX = e.clientX
    // With Show beats on, the beats of the music clips (other than this one) are targets too.
    const beats = session.showBeats
      ? editorModel.tracks.filter((t) => t.kind === 'audio' && t.role === 'music').flatMap((t) => t.clips).filter((c) => c.id !== clip.id)
        .flatMap((c) => { const a = editorModel.assets.find((x) => x.id === c.assetId); return a ? beatTimes(c, beatsOf(a.path)) : [] })
      : []
    const targets = snapTargets(editorModel.tracks, clip.id, session.playheadSec, editorModel.settings.fps, beats)
    el.setPointerCapture(e.pointerId)

    const snapDx = (dx: number) => {
      if (!getState().session.snapping) return dx
      const edge = mode === 'ripple-start' ? clip.startSec : mode === 'move' ? clip.startSec : clip.startSec + clipLength(clip, getState().editorModel.settings.fps)
      const t = edge + dx / zoom
      let best = dx
      let bestPx = SNAP_PX
      for (const s of targets) {
        const px = Math.abs((s - t) * zoom)
        if (px < bestPx) { best = (s - edge) * zoom; bestPx = px }
      }
      return best
    }
    const onMove = (ev: PointerEvent) => setDrag({ mode, dx: snapDx(ev.clientX - startX) })
    const onUp = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      setDrag(null)
      const dt = snapDx(ev.clientX - startX) / zoom
      if (Math.abs(dt * zoom) < 2) return
      if (mode === 'move') actions.moveClipTo(clip.id, clip.startSec + dt)
      else if (mode === 'ripple-start') actions.trim(clip.id, 'start', dt)
      else if (mode === 'ripple-end') actions.trim(clip.id, 'end', dt)
      else if (mode === 'slip') actions.slip(clip.id, -dt)
      else if (mode === 'roll') {
        const leftId = nearCut === 'left' ? opts.left : clip.id
        if (leftId) actions.roll(leftId, dt)
      }
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
  }

  return { drag, onPointerDown }
}

/** The cursor that tells which drag a position starts. */
export function cursorFor(mode: TrimMode | null): string {
  return mode === 'move' ? 'grab' : mode === 'slip' ? 'ew-resize' : mode === 'roll' ? 'col-resize' : 'ew-resize'
}
