'use client'

import { Maximize2, Scissors, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { clipAtTime, clipLength } from '@/lib/video-edit/timeline'
import { shotLabel } from '@/lib/video-edit/film-cut'
import { useEditorStore } from '../editor-store'
import { projectFromModel } from '../editor-state'
import { useEditorActions } from '../editor-actions'
import OtherTakes from './OtherTakes'
import { chapterColor, clock, takeOf } from './film-ui'

/** The selected shot (or the one under the playhead) and what can be done to it (spec §4.4, right panel). */
export default function FilmSide() {
  const model = useEditorStore((s) => s.editorModel)
  const selectedId = useEditorStore((s) => s.session.selectedClipIds[0])
  const playhead = useEditorStore((s) => s.session.playheadSec)
  const actions = useEditorActions()
  const clips = model.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const clip = clips.find((c) => c.id === selectedId) ?? clipAtTime(projectFromModel(model), playhead)
  const asset = clip && model.assets.find((a) => a.id === clip.assetId)
  if (!clip || !asset) {
    return <p className="p-4 text-sm text-muted-foreground">Click a shot on the timeline, or move the playhead onto one.</p>
  }
  const s = asset.shot
  const whole = asset.durationSec || 1
  const length = clipLength(clip, model.settings.fps)
  const [, edge, text] = chapterColor(s?.color)
  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4 text-sm">
      <div>
        <div className="font-heading text-base font-bold">{shotLabel(asset)}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {s?.chapter && <span className="rounded px-1.5 py-0.5 font-semibold" style={{ border: `1px solid ${edge}`, color: text }}>{s.chapter}</span>}
          <span>{takeOf(asset)}</span>
          {clip.id !== selectedId && <span>· under the playhead</span>}
        </div>
      </div>
      <div aria-label="The part of the take in the film" className="relative h-3 rounded bg-muted">
        <span className="absolute inset-y-0 rounded border-2 border-[#f5811e] bg-[#f5811e]/25"
          style={{ left: `${(clip.inSec / whole) * 100}%`, width: `${((clip.outSec - clip.inSec) / whole) * 100}%` }} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Uses</dt><dd className="font-mono">{clock(clip.inSec)} → {clock(clip.outSec)} of {clock(whole)}</dd>
        <dt className="text-muted-foreground">Length</dt><dd className="font-mono">{length.toFixed(2)} s</dd>
        <dt className="text-muted-foreground">Starts at</dt><dd className="font-mono">{clock(clip.startSec)}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => { if (!actions.split()) toast.info('Put the playhead inside this shot to cut it there') }}><Scissors data-icon="inline-start" />Cut at playhead</Button>
        <OtherTakes clipId={clip.id} />
        <Button variant="outline" size="sm" disabled={clip.inSec <= 0 && clip.outSec >= whole} onClick={() => actions.useWholeTake(clip.id)}><Maximize2 data-icon="inline-start" />Use the whole take</Button>
        <Button variant="outline" size="sm" onClick={() => { actions.selectClips([clip.id]); actions.rippleDeleteSelection() }}><Trash2 data-icon="inline-start" />Remove</Button>
      </div>
      <p className="mt-auto text-[11.5px] text-muted-foreground">
        Each shot plays its take’s own sound. Music and voice: Open in Raccoon.
      </p>
    </div>
  )
}
