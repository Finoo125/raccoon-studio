'use client'

import { cn } from '@/lib/utils'
import type { DuckSource, MovieClip } from '@/types/movie'
import { useEditorActions } from '../editor-actions'
import { SectionTitle } from './SoundSection'

const SOURCES: { id: DuckSource; label: string }[] = [{ id: 'voice', label: 'Voice' }, { id: 'clip-sound', label: 'Clip sound' }]
const DEFAULT = { on: true, listensTo: ['voice', 'clip-sound'] as DuckSource[], reduceDb: 12 }

/** What a ducking music clip's dip says on the timeline. */
export function duckLabel(d: NonNullable<MovieClip['ducking']>): string {
  const who = d.listensTo.length === 2 ? 'people talk' : d.listensTo[0] === 'voice' ? 'the voice speaks' : 'the clips speak'
  return `−${d.reduceDb} dB while ${who}`
}

/**
 * "Quieter when people talk" for a music clip (board "Sound"): on, what it listens to (Voice, Clip sound: one at least),
 * and how far it goes down. The dips are made by measuring (useDucking) and show as points on its volume line.
 */
export default function DuckingSection({ clip, locked }: { clip: MovieClip; locked: boolean }) {
  const actions = useEditorActions()
  const d = clip.ducking ?? { ...DEFAULT, on: false }
  const set = (patch: Partial<typeof d>, gesture?: string) => actions.setDucking(clip.id, { ...d, ...patch }, gesture)
  return (
    <section className="flex flex-col gap-2.5" aria-label="Quieter when people talk">
      <SectionTitle>Quieter when people talk</SectionTitle>
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={d.on} disabled={locked}
            aria-label="Quieter when people talk" onChange={(e) => set({ on: e.target.checked })} />
          <span className="text-muted-foreground">Listens to</span>
        </label>
        {SOURCES.map((s) => {
          const on = d.listensTo.includes(s.id)
          return (
            <button key={s.id} type="button" aria-pressed={on} disabled={locked || !d.on || (on && d.listensTo.length === 1)}
              onClick={() => set({ listensTo: on ? d.listensTo.filter((x) => x !== s.id) : [...d.listensTo, s.id] })}
              className={cn('rounded-full px-2.5 py-0.5 text-[11.5px] font-bold disabled:cursor-default', on ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'border border-border text-muted-foreground', !d.on && 'opacity-50')}>
              {s.label}
            </button>
          )
        })}
      </div>
      <label htmlFor="duck-by" className={cn('flex items-center gap-2.5 text-xs text-muted-foreground', !d.on && 'opacity-50')}>
        <span className="w-14">Lower by</span>
        <input id="duck-by" type="range" min={3} max={24} step={1} value={d.reduceDb} disabled={locked || !d.on} className="flex-1 accent-[#f5811e]"
          onChange={(e) => set({ reduceDb: Number(e.target.value) }, `duck-${clip.id}`)} onPointerUp={actions.endGesture} onKeyUp={actions.endGesture} />
        <span className="w-14 text-right font-mono text-foreground">{d.reduceDb} dB</span>
      </label>
    </section>
  )
}
