'use client'

import { useEffect, useState, type RefObject } from 'react'
import { fitView, pan, wheelFactor, zoomAt, type View } from './canvas-view'

/**
 * A stage you can zoom and pan (Edit Image's canvas, Edit Video's mark stage): the wheel zooms at the cursor, a
 * drag pans when `canPan` (the Move tool, or Space held). The view is keyed on `key` (the picture), so a new
 * picture starts fitted without an effect; `reset` fits it again.
 */
export function useZoomPan(
  stageRef: RefObject<HTMLDivElement | null>,
  size: { w: number; h: number } | null,
  stage: { w: number; h: number },
  key: string | null,
  canPan: boolean,
) {
  const [zoom, setZoom] = useState<{ key: string; view: View } | null>(null)
  const view: View | null = size && stage.w > 0
    ? zoom?.key === key ? zoom.view : fitView(size, stage)
    : null
  const setView = (v: View) => { if (key) setZoom({ key, view: v }) }

  useEffect(() => {
    const el = stageRef.current
    if (!el || !size || !key || stage.w === 0) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const at = { x: e.clientX - r.left, y: e.clientY - r.top }
      // From the latest view: a trackpad sends several wheel events per frame, and each would start from the same render.
      setZoom((z) => ({ key, view: zoomAt(z?.key === key ? z.view : fitView(size, stage), wheelFactor(e.deltaY), at) }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const [drag, setDrag] = useState<{ x: number; y: number; view: View } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (!view || !canPan || e.button !== 0) return
    e.preventDefault() // Chrome cancels a hand-rolled drag ~8 px in otherwise
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ x: e.clientX, y: e.clientY, view })
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag) setView(pan(drag.view, e.clientX - drag.x, e.clientY - drag.y))
  }
  const endDrag = () => setDrag(null)

  return { view, setView, reset: () => setZoom(null), dragging: drag !== null, onPointerDown, onPointerMove, endDrag }
}
