'use client'

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip, TransitionKind } from '@/types/movie'
import { maxTransitionSec } from '@/lib/video-edit/timeline'
import { useEditorGetState, useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { assetThumbUrl } from '../media'
import { TRANSITIONS, TRANSITION_LENGTHS } from './transition-kinds'

/**
 * What happens at one joint (board "Split, transitions, speed": opens when you click a joint). A transition overlaps
 * the two clips, so the video gets shorter by its length; the sound crossfades with it.
 */
export default function TransitionPicker({ clip, prev, onClose, anchor }: { clip: MovieClip; prev: MovieClip; onClose: () => void; anchor: DOMRect }) {
  const actions = useEditorActions()
  const getState = useEditorGetState()
  const assets = useEditorStore((s) => s.editorModel.assets)
  const ref = useRef<HTMLDivElement>(null)
  const assetOf = (c: MovieClip): MovieAsset | undefined => assets.find((a) => a.id === c.assetId)
  const thumbA = assetOf(prev) ? assetThumbUrl(assetOf(prev)!) : null
  const thumbB = assetOf(clip) ? assetThumbUrl(assetOf(clip)!) : null
  const current = clip.transitionIn
  const length = current?.durationSec ?? 0.5
  const max = maxTransitionSec(projectFromModel(getState().editorModel), clip.id)

  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey) }
  }, [onClose])

  const pick = (kind: TransitionKind | null, durationSec = length) =>
    actions.setTransition(clip.id, kind ? { kind, durationSec: Math.min(durationSec, max) } : null)

  return (
    <div ref={ref} role="dialog" aria-label="Transition between two clips"
      className="fixed z-50 w-[430px] rounded-xl border border-border bg-popover p-3 shadow-2xl"
      // Fixed, above the joint: inside the timeline's scroll area it would be clipped.
      style={{ left: Math.min(Math.max(8, anchor.left + anchor.width / 2 - 215), window.innerWidth - 438), bottom: window.innerHeight - anchor.top + 8 }}>
      <div className="mb-2 flex items-center gap-2">
        <span className="font-heading text-sm font-bold italic">BETWEEN THESE CLIPS</span>
        <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Close" onClick={onClose}><X /></Button>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <button type="button" aria-pressed={!current} onClick={() => pick(null)}
          className={cn('flex flex-col gap-1 rounded-lg border p-1 text-[11px] font-semibold', !current ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground')}>
          <span className="flex h-10 overflow-hidden rounded">
            {thumbA && <img src={thumbA} alt="" className="h-full w-1/2 object-cover" />}{thumbB && <img src={thumbB} alt="" className="h-full w-1/2 object-cover" />}
          </span>Straight cut
        </button>
        {TRANSITIONS.map((t) => (
          <button key={t.kind} type="button" aria-pressed={current?.kind === t.kind} onClick={() => pick(t.kind)}
            className={cn('flex flex-col gap-1 rounded-lg border p-1 text-[11px] font-semibold', current?.kind === t.kind ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground')}>
            <span className="relative h-10 overflow-hidden rounded">
              {thumbA && <img src={thumbA} alt="" className="absolute inset-0 size-full object-cover" />}
              {thumbB && <img src={thumbB} alt="" className="absolute inset-0 size-full object-cover" style={t.preview} />}
              {t.over && <span className="absolute inset-0" style={t.over} />}
            </span>{t.label}
          </button>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-2 text-xs text-muted-foreground">
        <span>Length</span>
        <div className="flex overflow-hidden rounded-md border border-border font-mono text-[11px]" role="group" aria-label="Length">
          {TRANSITION_LENGTHS.map((l) => (
            <button key={l} type="button" disabled={!current || l > max + 1e-9} aria-pressed={!!current && Math.abs(length - l) < 0.02}
              onClick={() => current && pick(current.kind, l)}
              className={cn('px-2 py-1 disabled:opacity-40', current && Math.abs(length - l) < 0.02 ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : '')}>{l} s</button>
          ))}
        </div>
        <span className="text-[11px]">The sound crossfades too</span>
      </div>
      <Button variant="outline" size="sm" className="mt-2.5 w-full" disabled={!current}
        onClick={() => { if (current) actions.setTransitionEverywhere(current); onClose() }}>Use on every joint</Button>
    </div>
  )
}
