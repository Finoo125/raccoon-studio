'use client'

import { useEffect, useRef } from 'react'
import { Link2, Magnet, Minus, Plus, Scissors, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { clipLength } from '@/lib/video-edit/timeline'
import { chapterBands, jointsOf, shotLabel, trayShots } from '@/lib/video-edit/film-cut'
import { useEditorStore } from '../editor-store'
import { projectFromModel } from '../editor-state'
import { useEditorActions } from '../editor-actions'
import FilmClip from './FilmClip'
import { chapterColor } from './film-ui'

const TICK_STEPS = [0.25, 0.5, 1, 2, 5, 10, 30, 60]
/** A tray tile dragged onto the track carries its shot's node. */
const DND_SHOT = 'application/x-raccoon-film-shot'

function Key({ k }: { k: string }) {
  return <span className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">{k}</span>
}

/**
 * The light editor's timeline (spec §4.4): one gap-free video track with a chapter band above it, the shots as
 * filmstrips of their used part, ⛓ where a shot continues the one before, and "Not in the cut" below.
 */
export default function FilmTimeline({ onOpenTrim }: { onOpenTrim: (leftId: string, rightId: string) => void }) {
  const model = useEditorStore((s) => s.editorModel)
  const zoom = useEditorStore((s) => s.session.zoom)
  const selected = useEditorStore((s) => s.session.selectedClipIds)
  const snapping = useEditorStore((s) => s.session.snapping)
  const actions = useEditorActions()
  const scroller = useRef<HTMLDivElement>(null)
  const project = projectFromModel(model)
  const fps = model.settings.fps
  const clips = model.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const assetOf = (id: string) => model.assets.find((a) => a.id === id)
  const last = clips[clips.length - 1]
  const end = last ? last.startSec + clipLength(last, fps) : 0
  const contentSec = Math.max(end + 5, 20)
  const step = TICK_STEPS.find((s) => s * zoom >= 70) ?? 60
  const ticks: number[] = []
  for (let t = 0; t <= contentSec; t += step) ticks.push(Number(t.toFixed(3)))
  const tray = trayShots(project)

  const fit = () => actions.setZoom(((scroller.current?.clientWidth ?? 1000) - 40) / Math.max(1, end))
  // The whole film in view when it opens.
  const fitted = useRef(false)
  useEffect(() => { if (!fitted.current && end > 0) { fitted.current = true; fit() } })

  const laneSec = (clientX: number, el: HTMLElement) => Math.max(0, (clientX - el.getBoundingClientRect().left) / zoom)
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    actions.setPlayhead(laneSec(e.clientX, el))
    const move = (ev: PointerEvent) => actions.setPlayhead(laneSec(ev.clientX, el))
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const cut = () => { if (!actions.split()) toast.info('Put the playhead inside a shot to cut it there') }

  return (
    <div className="flex h-full flex-col">
      <div role="toolbar" aria-label="Timeline tools" className="flex h-[42px] shrink-0 items-center gap-2 border-b border-border px-3">
        <Button variant="outline" size="sm" title="Cut the shot at the playhead" onClick={cut}><Scissors data-icon="inline-start" />Cut <Key k="S" /></Button>
        <Button variant="outline" size="sm" title="Take the shot out of the cut (it waits under the timeline)" disabled={selected.length === 0} onClick={actions.rippleDeleteSelection}>
          <Trash2 data-icon="inline-start" />Remove <Key k="Del" />
        </Button>
        <span className="text-[11px] text-muted-foreground">Drag a shot to move it · drag its edge to trim · double-click a cut to trim it frame by frame</span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon-sm" aria-label="Snap" title="Snap to cuts and the playhead" aria-pressed={snapping} onClick={actions.toggleSnapping} className={cn(snapping && 'border-primary/60 bg-primary/10 text-primary')}><Magnet /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => actions.setZoom(zoom / 1.5)}><Minus /></Button>
          <input aria-label="Zoom" type="range" min={1} max={400} value={Math.round(zoom)} onChange={(e) => actions.setZoom(Number(e.target.value))} className="w-24 accent-[#f5811e]" />
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => actions.setZoom(zoom * 1.5)}><Plus /></Button>
          <Button variant="outline" size="sm" onClick={fit}>Fit</Button>
        </div>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
        <div style={{ width: contentSec * zoom + 24 }} className="relative pl-3">
          <div className="relative h-6 cursor-pointer border-b border-border" aria-label="Ruler: click or drag to move the playhead" onPointerDown={scrub}>
            {ticks.map((t) => (
              <span key={t} className="absolute top-0 h-6 border-l border-border pl-1 font-mono text-[10px] leading-[22px] text-muted-foreground" style={{ left: t * zoom }}>
                {t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : `${t}s`}
              </span>
            ))}
          </div>
          <div className="relative h-5" aria-label="Chapters">
            {chapterBands(project).map((b) => {
              const [bg, edge, text] = chapterColor(b.color)
              return (
                <span key={`${b.chapter}-${b.startSec}`} className="absolute top-0.5 h-4 truncate rounded-sm px-1.5 text-[10px] font-semibold leading-4"
                  style={{ left: b.startSec * zoom, width: Math.max(2, (b.endSec - b.startSec) * zoom - 2), background: bg, borderTop: `2px solid ${edge}`, color: text }}>
                  {b.chapter}
                </span>
              )
            })}
          </div>
          <div className="relative h-[66px]" aria-label="The film's shots"
            onClick={(e) => { actions.setPlayhead(laneSec(e.clientX, e.currentTarget)); actions.selectClips([]) }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_SHOT)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
            onDrop={(e) => {
              const node = e.dataTransfer.getData(DND_SHOT)
              if (!node) return
              e.preventDefault()
              const sec = laneSec(e.clientX, e.currentTarget)
              actions.putBackShot(node, clips.filter((c) => c.startSec + clipLength(c, fps) / 2 < sec).length)
            }}>
            {clips.map((c) => (
              <FilmClip key={c.id} clip={c} asset={assetOf(c.assetId)} zoom={zoom} selected={selected.includes(c.id)} track={clips} />
            ))}
            {jointsOf(project).map((j) => (
              <button key={j.rightId} type="button" className="absolute bottom-0 z-20 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                style={{ left: j.atSec * zoom }} onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => { e.stopPropagation(); onOpenTrim(j.leftId, j.rightId) }}
                aria-label={`${j.continued ? 'A continuing cut' : 'Cut'}: double-click to trim it frame by frame`}
                title={j.continued ? 'This shot continues the one before: double-click to trim the cut' : 'Double-click to trim the cut frame by frame'}>
                {j.continued ? <Link2 className="size-3 text-primary" /> : <span className="h-2.5 w-px bg-current" />}
              </button>
            ))}
          </div>
          <PlayheadLine zoom={zoom} />
        </div>
      </div>

      <div aria-label="Not in the cut" className="flex h-[58px] shrink-0 items-center gap-2 overflow-x-auto border-t border-border bg-background/40 px-3">
        <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">Not in the cut</span>
        {tray.length === 0 && <span className="text-[11px] text-muted-foreground/70">Every shot is in. A shot you remove waits here.</span>}
        {tray.map((a) => (
          <button key={a.id} type="button" draggable disabled={a.offline}
            onDragStart={(e) => { e.dataTransfer.setData(DND_SHOT, a.shot!.node); e.dataTransfer.effectAllowed = 'move' }}
            onClick={() => { if (!actions.putBackShot(a.shot!.node)) toast.info('This shot’s take is missing') }}
            title="Click to put it back where it sits on the film path, or drag it onto the track"
            className="flex h-10 shrink-0 items-center gap-2 rounded-md border border-dashed border-border bg-card px-1.5 text-left text-[11px] hover:border-primary/60 disabled:opacity-40">
            <img src={`/api/movies/media/strip?path=${encodeURIComponent(a.path)}&n=1&h=56`} alt="" className="h-8 w-14 rounded object-cover" draggable={false} />
            <span className="max-w-40 truncate font-semibold">{shotLabel(a)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** The playhead's line: its own component, so playback moves only it, not every shot of the timeline (minor 11). */
function PlayheadLine({ zoom }: { zoom: number }) {
  const playhead = useEditorStore((s) => s.session.playheadSec)
  return <div className="pointer-events-none absolute bottom-0 top-0 z-30 w-0.5 bg-[#ff8a3d]" style={{ left: 12 + playhead * zoom }} />
}
