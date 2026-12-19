'use client'

import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { centredCrop, frameBox } from '@/lib/video-edit/frame-box'
import { useEditorGetState, useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'

type Crop = { x: number; y: number; w: number; h: number }

/**
 * Crop by hand on the monitor (spec §4.5): while it is on, the monitor shows the clip whole (fit) and this draws its
 * window, a rectangle of the project's shape. Drag inside to move it, drag its corner to size it (the shape is kept).
 * Each drag is one undo step. Done ends it; Reset goes back to the largest centred window.
 */
export default function CropOverlay({ clipId }: { clipId: string }) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const model = useEditorStore((s) => s.editorModel)
  const host = useRef<HTMLDivElement>(null)
  const clip = model.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
  const asset = clip && model.assets.find((a) => a.id === clip.assetId)
  if (!clip || !asset) return null
  const { width: W, height: H } = model.settings
  const turned = (clip.frame?.turn ?? 0) % 2 === 1
  const [sw, sh] = turned ? [asset.height ?? H, asset.width ?? W] : [asset.width ?? W, asset.height ?? H]
  const fit = frameBox('fit', sw, sh, W, H)
  const crop: Crop = clip.frame?.crop ?? centredCrop(sw, sh, W, H)
  // The window's height for a width, as fractions of the picture: the project's shape in pixels.
  const hFor = (w: number) => (w * sw * H) / (W * sh)

  const drag = (kind: 'move' | 'size') => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const start = getState().editorModel.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)?.frame?.crop ?? crop
    const rect = host.current!.getBoundingClientRect()
    // Screen pixels → fractions of the picture.
    const fx = (dx: number) => (dx / rect.width) * (W / fit.dw)
    const fy = (dy: number) => (dy / rect.height) * (H / fit.dh)
    const x0 = e.clientX, y0 = e.clientY
    const gesture = `crop-${clipId}-${Date.now()}`
    const move = (ev: PointerEvent) => {
      let next: Crop
      if (kind === 'move') {
        next = { ...start, x: Math.min(1 - start.w, Math.max(0, start.x + fx(ev.clientX - x0))), y: Math.min(1 - start.h, Math.max(0, start.y + fy(ev.clientY - y0))) }
      } else {
        const maxW = Math.min(1 - start.x, ((1 - start.y) * W * sh) / (sw * H))
        const w = Math.min(maxW, Math.max(0.05, start.w + fx(ev.clientX - x0)))
        next = { ...start, w, h: hFor(w) }
      }
      actions.setFrame(clipId, { crop: next }, gesture)
    }
    // A cancelled pointer (a system gesture, a lost capture) ends the drag as letting go does.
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
    <div ref={host} className="absolute inset-0" aria-label="Crop window">
      <div role="button" aria-label="Move the crop window" tabIndex={0} onPointerDown={drag('move')}
        className="absolute cursor-move border-2 border-[#f5811e] shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
        style={{ left: pct(fit.ox + crop.x * fit.dw, W), top: pct(fit.oy + crop.y * fit.dh, H), width: pct(crop.w * fit.dw, W), height: pct(crop.h * fit.dh, H) }}>
        <span role="button" aria-label="Size the crop window" tabIndex={0} onPointerDown={drag('size')}
          className="absolute -bottom-1.5 -right-1.5 size-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-[#f5811e]" />
      </div>
      <div className="absolute bottom-2 right-2 flex gap-1.5">
        <Button variant="outline" size="xs" onClick={() => actions.setFrame(clipId, { crop: centredCrop(sw, sh, W, H) })}>Reset</Button>
        <Button size="xs" onClick={() => actions.setCropping(null)}>Done</Button>
      </div>
    </div>
  )
}
