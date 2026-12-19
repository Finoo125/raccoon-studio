'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import MaskLayer, { type MaskTool } from './MaskLayer'
import { useZoomPan } from '@/lib/generation/use-zoom-pan'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import { useEditVideoMarks } from '@/lib/generation/edit-video-marks-store'
import { inputViewUrl } from '@/lib/generation/upload'
import { grabFrame } from '@/lib/video/grab-frame'

/**
 * Edit Video's mark mode (spec 2026-11-29): the paused frame as a still you can zoom and pan, with Edit Image's
 * mask layer on it. A frame that already has a key opens on its own still and mask; another frame is grabbed from
 * the player and uploaded once (`onGrabbed`); the canvas holds which still is open, so it can save the key on leaving.
 */
export default function EditVideoMarkStage({ player, frame, still, width, height, tool, brush, spaceHeld, hidden, onGrabbed }: {
  player: { current: HTMLVideoElement | null }
  frame: number
  /** The open still: the key's own, or the one grabbed for this frame; null while it is taken. */
  still: string | null
  width: number
  height: number
  tool: MaskTool
  brush: number
  spaceHeld: boolean
  hidden: boolean
  onGrabbed(image: string): void
}) {
  const open = still

  useEffect(() => {
    let gone = false
    const key = useEditVideoMarks.getState().keys.find((k) => k.frame === frame)
    if (key) {
      // The layer paints the key's mask back when it mounts on this still.
      useEditMask.getState().set({ restore: { image: key.image, mask: key.mask } })
      return
    }
    if (still || !player.current) return
    grabFrame(player.current, frame, width, height).then(
      (image) => { if (!gone) onGrabbed(image) },
      (e: Error) => toast.error(`Could not take this frame: ${e.message}`),
    )
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per frame (the stage is keyed on it)
  }, [frame])

  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { view, dragging, onPointerDown, onPointerMove, endDrag } = useZoomPan(
    stageRef, open ? { w: width, h: height } : null, stage, open, tool === 'move' || spaceHeld,
  )

  return (
    <div
      ref={stageRef}
      className={`absolute inset-0 overflow-hidden bg-background ${hidden ? 'hidden' : ''} ${view && spaceHeld ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      aria-label={`Mark frame ${frame}`}
    >
      {!open ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Taking frame {frame}…
        </div>
      ) : (
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={view ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, width, height } : { visibility: 'hidden' }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- the frame's still, a ComfyUI input file */}
          <img src={inputViewUrl(open)} alt={`Frame ${frame}`} draggable={false} className="absolute inset-0 h-full w-full select-none rounded-sm" />
          <MaskLayer key={open} image={open} width={width} height={height} tool={tool} brush={brush} passThrough={spaceHeld} hidden={hidden} />
        </div>
      )}
    </div>
  )
}
