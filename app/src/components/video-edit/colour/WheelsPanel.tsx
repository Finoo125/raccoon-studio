'use client'

import ColorWheel from '@/components/photo-edit/ColorWheel'
import SliderRow from '@/components/photo-edit/SliderRow'
import type { MovieClip } from '@/types/movie'
import type { WheelStop } from '@/lib/photo-edit/types'
import { defaultGrade } from '@/lib/video-edit/grade'
import { useEditorActions } from '../editor-actions'

const ZONES = [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights']] as const

/** Board "Colour": the Photo Editor's three wheels (each with its Lum), Blending and Balance, on this clip. */
export default function WheelsPanel({ clip }: { clip: MovieClip }) {
  const actions = useEditorActions()
  const w = (clip.grade ?? defaultGrade()).wheels
  const setStop = (zone: (typeof ZONES)[number][0], patch: Partial<WheelStop>) =>
    actions.setGrade([clip.id], (g) => ({ ...g, wheels: { ...g.wheels, [zone]: { ...g.wheels[zone], ...patch } } }), `wheel:${zone}`)
  const setField = (key: 'blending' | 'balance', v: number) =>
    actions.setGrade([clip.id], (g) => ({ ...g, wheels: { ...g.wheels, [key]: v } }), `wheel:${key}`)
  return (
    <section aria-label="Colour wheels" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 text-[13px] font-bold"><span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Colour wheels
        <span className="ml-auto text-[11px] font-medium text-muted-foreground">the Photo Editor&apos;s wheels</span></div>
      <div className="grid grid-cols-3 justify-items-center gap-2">
        {ZONES.map(([zone, label]) => (
          <ColorWheel key={zone} label={label} stop={w[zone]} onChange={(p) => setStop(zone, p)} onEnd={actions.endGesture} />
        ))}
      </div>
      <SliderRow label="Blending" value={w.blending} min={0} max={100} onChange={(v) => setField('blending', v)} onReset={() => setField('blending', 100)} onEnd={actions.endGesture} />
      <SliderRow label="Balance" value={w.balance} onChange={(v) => setField('balance', v)} onReset={() => setField('balance', 0)} onEnd={actions.endGesture} />
    </section>
  )
}
