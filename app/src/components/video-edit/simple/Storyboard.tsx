'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MovieClip } from '@/types/movie'
import { clipLength } from '@/lib/video-edit/timeline'
import { advancedOnly } from '@/lib/video-edit/advanced-only'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { assetThumbUrl, formatSec } from '../media'
import TransitionPicker from '../timeline/TransitionPicker'
import { TRANSITIONS } from '../timeline/transition-kinds'
import { speedBadge } from '../timeline/ClipViews'

const PX_PER_SEC = 58
const DND_CARD = 'application/x-raccoon-card'

/**
 * Simple mode's clips (board "Simple", bottom): one card per clip, as wide as it is long. Drag a card to reorder, drag
 * an edge to shorten, click a joint for its transition. Everything Simple cannot change shows as a chip above.
 */
export default function Storyboard({ onAdd }: { onAdd: () => void }) {
  const model = useEditorStore((s) => s.editorModel)
  const fps = model.settings.fps
  const selected = useEditorStore((s) => s.session.selectedClipIds)
  const actions = useEditorActions()
  const [joint, setJoint] = useState<{ clipId: string; rect: DOMRect } | null>(null)
  const [trim, setTrim] = useState<{ id: string; edge: 'start' | 'end'; dx: number } | null>(null)
  const video = model.tracks.find((t) => t.kind === 'video')
  const clips = video?.clips ?? []
  const chips = advancedOnly(projectFromModel(model))
  const assetOf = (c: MovieClip) => model.assets.find((a) => a.id === c.assetId)
  const musicTracks = model.tracks.filter((t) => t.kind === 'audio' && t.role === 'music')
  const music = musicTracks.flatMap((t) => t.clips)
  const musicMuted = musicTracks.every((t) => t.muted)

  const startTrim = (e: React.PointerEvent<HTMLElement>, c: MovieClip, edge: 'start' | 'end') => {
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const move = (ev: PointerEvent) => setTrim({ id: c.id, edge, dx: ev.clientX - x0 })
    // A cancelled drag (a touch the browser took over) changes nothing.
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setTrim(null)
      const dt = (ev.clientX - x0) / PX_PER_SEC
      if (ev.type === 'pointerup' && Math.abs(dt) * PX_PER_SEC >= 2) actions.trim(c.id, edge, dt)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  return (
    <section aria-label="Your clips" className="flex h-[264px] shrink-0 flex-col gap-2.5 border-t border-border bg-card/40 px-[18px] py-3.5">
      <div className="flex items-center gap-2.5">
        <span className="font-heading text-xs font-bold tracking-widest text-muted-foreground">YOUR CLIPS</span>
        <span className="text-[11.5px] text-muted-foreground">Drag to reorder · drag an edge to shorten · click a joint for its transition</span>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c, i) => (
            <button key={i} type="button" onClick={() => c.clipId && actions.selectClips([c.clipId])}
              className="rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">{c.label}</button>
          ))}
        </div>
      )}
      <div className="flex min-h-0 items-center overflow-x-auto pb-1">
        {clips.map((c, i) => {
          const a = assetOf(c)
          const thumb = a ? assetThumbUrl(a) : null
          const on = selected.includes(c.id)
          const dx = trim?.id === c.id ? trim.dx : 0
          const width = Math.max(90, clipLength(c, fps) * PX_PER_SEC + (trim?.id === c.id ? (trim.edge === 'end' ? dx : -dx) : 0))
          const t = c.transitionIn
          return (
            <div key={c.id} className="flex items-center">
              {i > 0 && (
                <button type="button" aria-label={t ? `Transition: ${TRANSITIONS.find((x) => x.kind === t.kind)?.label}` : 'Add a transition'}
                  onClick={(e) => setJoint(joint?.clipId === c.id ? null : { clipId: c.id, rect: e.currentTarget.getBoundingClientRect() })}
                  className="relative z-10 -mx-2 flex size-[30px] shrink-0 items-center justify-center rounded-full border border-foreground/70 bg-muted text-sm font-bold">
                  {t ? <span className="h-2 w-3.5 rounded-sm bg-gradient-to-r from-[#5d6876] to-[#ffa64d]" /> : '+'}
                </button>
              )}
              {joint?.clipId === c.id && i > 0 && <TransitionPicker clip={c} prev={clips[i - 1]} anchor={joint.rect} onClose={() => setJoint(null)} />}
              <div role="button" tabIndex={0} aria-label={`Clip ${i + 1}, ${formatSec(clipLength(c, fps))}${on ? ', selected' : ''}`} aria-pressed={on}
                draggable onDragStart={(e) => { e.dataTransfer.setData(DND_CARD, c.id); e.dataTransfer.effectAllowed = 'move' }}
                onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_CARD)) e.preventDefault() }}
                onDrop={(e) => { const id = e.dataTransfer.getData(DND_CARD); if (id && id !== c.id) actions.moveToIndex(id, i) }}
                onClick={() => actions.selectClips([c.id])}
                onKeyDown={(e) => { if (e.key === 'Enter') actions.selectClips([c.id]) }}
                className={cn('relative h-[110px] shrink-0 cursor-grab overflow-hidden rounded-xl border border-border bg-muted active:cursor-grabbing', on && 'border-0 outline outline-2 outline-[#f5811e]')}
                style={{ width }}>
                {thumb && <img src={thumb} alt="" draggable={false} className="pointer-events-none size-full object-cover" />}
                <span className="pointer-events-none absolute left-3 top-1.5 rounded-md bg-black/70 px-1.5 text-[11px] font-bold text-white">{i + 1} · {a?.filename.replace(/\.[^.]+$/, '') ?? 'Missing'}</span>
                <span className="pointer-events-none absolute bottom-1.5 right-3 rounded-md bg-black/70 px-1.5 font-mono text-[10.5px] text-white">{formatSec(clipLength(c, fps))}</span>
                {speedBadge(c) && (
                  <span className="pointer-events-none absolute right-3 top-1.5 rounded-md bg-[#f5811e] px-1.5 font-mono text-[10.5px] font-bold text-white">{speedBadge(c)}</span>
                )}
                {(c.muted || c.volume !== 1) && (
                  <span className="pointer-events-none absolute bottom-1.5 left-3 rounded-md bg-black/70 px-1.5 font-mono text-[10.5px] text-white">♪ {c.muted ? 'muted' : `${Math.round(c.volume * 100)}%`}</span>
                )}
                <span aria-hidden="true" onPointerDown={(e) => startTrim(e, c, 'start')} className={cn('absolute inset-y-0 left-0 w-2 cursor-ew-resize', on && 'bg-[#f5811e]')} />
                <span aria-hidden="true" onPointerDown={(e) => startTrim(e, c, 'end')} className={cn('absolute inset-y-0 right-0 w-2 cursor-ew-resize', on && 'bg-[#f5811e]')} />
              </div>
            </div>
          )
        })}
        <button type="button" onClick={onAdd}
          className="ml-3.5 flex h-[110px] w-[150px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs font-semibold text-muted-foreground hover:text-foreground">
          <Plus className="size-5" />Add clips<span className="text-[10.5px] font-normal">Gallery or a file</span>
        </button>
      </div>
      {/* The music under the clips (board "Simple"), as long as it plays at the cards' scale. */}
      {music.map((m) => {
        const a = assetOf(m)
        return (
          <div key={m.id} aria-label="Music" className={cn('flex h-[22px] shrink-0 items-center truncate rounded-md bg-[#10302c] px-2 text-[11px] font-semibold text-[#2fae9b]', musicMuted && 'opacity-50')}
            style={{ marginLeft: m.startSec * PX_PER_SEC, width: Math.max(120, clipLength(m, fps) * PX_PER_SEC) }}>
            ♪ {a?.filename ?? 'Missing sound'} · {Math.round(m.volume * 100)}%{musicMuted ? ' · off' : ''}
          </div>
        )
      })}
    </section>
  )
}
