'use client'

import { useState } from 'react'
import SliderRow from '@/components/photo-edit/SliderRow'
import { cn } from '@/lib/utils'
import type { MovieClip } from '@/types/movie'
import { HUE_BANDS, type HslBand } from '@/lib/photo-edit/types'
import { defaultGrade } from '@/lib/video-edit/grade'
import { useEditorActions } from '../editor-actions'

const MODES: { id: keyof HslBand; label: string }[] = [{ id: 'hue', label: 'Hue' }, { id: 'sat', label: 'Saturation' }, { id: 'lum', label: 'Luminance' }]

/** Board "Colour": the Photo Editor's colour mixer, Hue / Saturation / Luminance over its eight bands, on this clip. */
export default function MixerPanel({ clip }: { clip: MovieClip }) {
  const actions = useEditorActions()
  const [mode, setMode] = useState<keyof HslBand>('hue')
  const hsl = (clip.grade ?? defaultGrade()).hsl
  const set = (band: (typeof HUE_BANDS)[number], v: number) =>
    actions.setGrade([clip.id], (g) => ({ ...g, hsl: { ...g.hsl, [band]: { ...g.hsl[band], [mode]: v } } }), `hsl:${band}:${mode}`)
  return (
    <section aria-label="Colour mixer" className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-[13px] font-bold"><span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Colour mixer</div>
      <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-border text-[11px] font-semibold" role="group" aria-label="Mixer">
        {MODES.map((m) => (
          <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
            className={cn('py-1', mode === m.id ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'text-muted-foreground')}>{m.label}</button>
        ))}
      </div>
      {HUE_BANDS.map((band) => (
        <SliderRow key={band} label={band[0].toUpperCase() + band.slice(1)} value={hsl[band][mode]}
          onChange={(v) => set(band, v)} onReset={() => { set(band, 0); actions.endGesture() }} onEnd={actions.endGesture} />
      ))}
    </section>
  )
}
