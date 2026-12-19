'use client'

import { useEffect, useRef, useState } from 'react'
import { Link2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { jointsOf, shotLabel } from '@/lib/video-edit/film-cut'
import { useEditorStore, useEditorStoreApi } from '../editor-store'
import { projectFromModel } from '../editor-state'
import { useEditorActions } from '../editor-actions'

const STEPS = [-10, -1, 1, 10]
const frameUrl = (path: string, t: number) => `/api/movies/media/frame?path=${encodeURIComponent(path)}&t=${Math.max(0, t).toFixed(3)}`

/**
 * One cut, frame by frame (spec §4.4, trim view): the last frame before it and the first after it, from the files at
 * their exact times. Each side steps on its own (a ripple trim); "Move both together" rolls the cut (the film keeps its
 * length). Every step is one undo step.
 */
export default function TrimView({ leftId, rightId, onClose }: { leftId: string; rightId: string; onClose: () => void }) {
  const model = useEditorStore((s) => s.editorModel)
  const actions = useEditorActions()
  const [stopAt, setStopAt] = useState<number | null>(null)
  const fps = model.settings.fps
  const clips = model.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const left = clips.find((c) => c.id === leftId)
  const right = clips.find((c) => c.id === rightId)
  const joint = jointsOf(projectFromModel(model)).find((j) => j.leftId === leftId && j.rightId === rightId)
  const la = left && model.assets.find((a) => a.id === left.assetId)
  const ra = right && model.assets.find((a) => a.id === right.assetId)

  const api = useEditorStoreApi()
  const stopWatch = useRef<(() => void) | null>(null)
  useEffect(() => () => stopWatch.current?.(), [])
  /** Play across the cut: from 2 s before it, stopping 2 s after it (or when the patron stops it). */
  const playAcross = (at: number) => {
    stopWatch.current?.()
    const until = at + 2
    actions.setPlayhead(Math.max(0, at - 2))
    setStopAt(until)
    actions.setIsPlaying(true)
    const unsub = api.subscribe((st) => {
      if (st.session.isPlaying && st.session.playheadSec < until) return
      unsub()
      stopWatch.current = null
      if (st.session.isPlaying) actions.setIsPlaying(false)
      setStopAt(null)
    })
    stopWatch.current = unsub
  }

  // The two shots are no longer neighbours (an undo, a move elsewhere): nothing to show.
  if (!left || !right || !joint || !la || !ra) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
        <DialogContent className="sm:max-w-sm"><DialogHeader><DialogTitle>This cut is gone</DialogTitle></DialogHeader>
          <Button onClick={onClose}>Done</Button>
        </DialogContent>
      </Dialog>
    )
  }
  const f = 1 / fps
  const side = (title: string, label: string, src: string | null, note: string, step: (n: number) => void) => (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="text-xs text-muted-foreground">{title} · <span className="font-semibold text-foreground">{label}</span></div>
      <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md bg-black">
        {src ? <img src={src} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-destructive">Take missing</span>}
      </div>
      <div className="text-[11px] text-muted-foreground">{note}</div>
      <div className="flex gap-1.5">
        {STEPS.map((n) => (
          <Button key={n} variant="outline" size="sm" className="flex-1 font-mono" onClick={() => step(n)}>{n > 0 ? `+${n}` : `−${-n}`}</Button>
        ))}
      </div>
    </div>
  )
  // While it plays across the cut the dialog steps aside, so the monitor shows it; it comes back when the playback stops.
  return (
    <Dialog open={stopAt === null} onOpenChange={(o) => { if (!o && stopAt === null) onClose() }}>
      <DialogContent className="sm:max-w-[880px]">
        <DialogHeader><DialogTitle>Trim the cut</DialogTitle></DialogHeader>
        <div className="flex gap-4">
          {side('Last frame before the cut', shotLabel(la), la.offline ? null : frameUrl(la.path, left.outSec - f),
            `Ends at ${left.outSec.toFixed(2)} s of its take`, (n) => actions.trim(leftId, 'end', n * f))}
          {side('First frame after the cut', shotLabel(ra), ra.offline ? null : frameUrl(ra.path, right.inSec),
            `Starts at ${right.inSec.toFixed(2)} s of its take`, (n) => actions.trim(rightId, 'start', n * f))}
        </div>
        {joint.continued && (
          <p className="flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
            <Link2 className="size-3.5 shrink-0 text-primary" />
            The shot after continues this one: trim both by the same amount (Move both together), or the motion jumps.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Move both together</span>
          <Button variant="outline" size="sm" onClick={() => actions.roll(leftId, -f)}>◀ 1 frame</Button>
          <Button variant="outline" size="sm" onClick={() => actions.roll(leftId, f)}>1 frame ▶</Button>
          <div className="flex-1" />
          <Button variant="outline" size="sm" onClick={() => playAcross(joint.atSec)}><Play data-icon="inline-start" />Play across the cut</Button>
          <Button size="sm" onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
