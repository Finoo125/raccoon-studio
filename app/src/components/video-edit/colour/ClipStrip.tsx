'use client'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { defaultGrade, gradeKeepingMatch, isNeutralGrade } from '@/lib/video-edit/grade'
import { useEditorActions } from '../editor-actions'
import { assetThumbUrl } from '../media'

/**
 * Board "Colour": every video clip, GRADED where it has a grade. A click picks the clip to grade (or, while matching,
 * the clip to match to); a middle-click gives that clip this clip's grade.
 */
export default function ClipStrip({ clips, assets, current, picking, onPick }: {
  clips: MovieClip[]
  assets: MovieAsset[]
  current: MovieClip
  /** "Match to clip…" is waiting for its reference. */
  picking: boolean
  onPick: (clip: MovieClip) => void
}) {
  const actions = useEditorActions()
  const grade = current.grade ?? defaultGrade()
  return (
    <section className="flex flex-col gap-2" aria-label="Clip strip">
      <div className="flex items-center gap-2">
        <span className="font-heading text-xs font-bold tracking-widest text-muted-foreground">CLIPS</span>
        {picking && <span className="text-[11px] font-semibold text-primary">Pick the clip to match to</span>}
      </div>
      <ul aria-label="Clips" className="flex gap-2 overflow-x-auto pb-1">
        {clips.map((c, i) => {
          const a = assets.find((x) => x.id === c.assetId)
          const thumb = a && !a.offline ? assetThumbUrl(a) : null
          return (
            <li key={c.id} role="listitem" tabIndex={0} aria-current={c.id === current.id}
              onClick={() => onPick(c)} onKeyDown={(e) => { if (e.key === 'Enter') onPick(c) }}
              onAuxClick={(e) => { if (e.button === 1 && c.id !== current.id) { e.preventDefault(); actions.setGrade([c.id], (to) => gradeKeepingMatch(grade, to)) } }}
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault() /* no autoscroll */ }}
              className={cn('relative h-[64px] w-[112px] shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-muted',
                c.id === current.id ? 'border-0 outline outline-2 outline-[#f5811e]' : 'border-border', picking && c.id !== current.id && 'ring-1 ring-primary/60')}>
              {thumb && <img src={thumb} alt="" draggable={false} className="pointer-events-none size-full object-cover" />}
              <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-bold text-white">{i + 1}</span>
              {!isNeutralGrade(c.grade) && <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-[#f5811e] px-1 text-[9px] font-bold text-black">GRADED</span>}
            </li>
          )
        })}
      </ul>
      <p className="text-[10.5px] text-muted-foreground">Middle-click a clip to give it this clip&apos;s grade. Match to clip evens out colour and brightness against the one you pick.</p>
      <Button variant="outline" size="sm" onClick={() => actions.gradeAll(current.id)}>Use this grade on all {clips.length} clips</Button>
    </section>
  )
}
