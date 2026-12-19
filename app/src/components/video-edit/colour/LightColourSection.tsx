'use client'

import { Palette } from 'lucide-react'
import { Button } from '@/components/ui/button'
import SliderRow from '@/components/photo-edit/SliderRow'
import { adjustmentLabel } from '@/lib/photo-edit/sections'
import { ADJUSTMENT_GROUPS, type Adjustments } from '@/lib/photo-edit/types'
import type { MovieClip } from '@/types/movie'
import { defaultGrade } from '@/lib/video-edit/grade'
import { useEditorActions } from '../editor-actions'

/** The Photo Editor's slider groups, without Dehaze (not offered for video, spec non-goal). */
const GROUPS = ADJUSTMENT_GROUPS.map((g) => ({ label: g.label === 'Color' ? 'Colour' : g.label, keys: g.keys.filter((k) => k !== 'dehaze') }))

/** Board "Advanced", inspector: the Photo Editor's sliders on this clip, and the way into the Colour workspace. */
export default function LightColourSection({ clip, locked }: { clip: MovieClip; locked: boolean }) {
  const actions = useEditorActions()
  const adj = (clip.grade ?? defaultGrade()).adjustments
  const set = (key: keyof Adjustments, v: number) =>
    actions.setGrade([clip.id], (g) => ({ ...g, adjustments: { ...g.adjustments, [key]: v } }), key)

  return (
    <section className="flex flex-col gap-1" aria-label="Light & colour">
      <div className="flex items-center gap-2 text-[13px] font-bold">
        <span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Light &amp; colour
      </div>
      <fieldset disabled={locked} className="contents">
        {GROUPS.map((group) => (
          <div key={group.label} className="flex flex-col">
            <span className="mt-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">{group.label}</span>
            {group.keys.map((key) => (
              <SliderRow key={key} label={adjustmentLabel(key)} value={adj[key]}
                onChange={(v) => set(key, v)} onReset={() => { set(key, 0); actions.endGesture() }} onEnd={actions.endGesture} />
            ))}
          </div>
        ))}
        <Button variant="outline" className="mt-2" onClick={() => actions.setView('colour')}>
          <Palette data-icon="inline-start" />Wheels, curves, colour mixer and scopes
        </Button>
      </fieldset>
    </section>
  )
}
