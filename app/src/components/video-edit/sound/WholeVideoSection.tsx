'use client'

import { cn } from '@/lib/utils'
import { LOUDNESS_LUFS, type LoudnessTarget } from '@/types/movie'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { SectionTitle } from './SoundSection'

const TARGETS: { id: LoudnessTarget; label: string }[] = [
  { id: 'online', label: 'Online' }, { id: 'podcast', label: 'Podcast' }, { id: 'tv', label: 'TV' },
]

function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2">
      <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="flex min-w-0 flex-col">
        <span className="text-[12.5px] font-semibold">{label}</span>
        {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  )
}

/** The whole video's sound (board "Sound", inspector): even loudness to a target, and remove hiss and hum. */
export default function WholeVideoSection() {
  const sound = useEditorStore((s) => s.editorModel.sound)
  const actions = useEditorActions()
  return (
    <section className="flex flex-col gap-2" aria-label="Whole video">
      <SectionTitle>Whole video</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5">
        <Switch label="Even loudness" on={!!sound.loudness} onChange={(on) => actions.setProjectSound({ loudness: on ? sound.loudness ?? 'online' : undefined })} />
        <Switch label="Remove hiss and hum" hint="Not on music" on={!!sound.denoise} onChange={(on) => actions.setProjectSound({ denoise: on || undefined })} />
      </div>
      <div className={cn('grid grid-cols-3 overflow-hidden rounded-lg border border-border', !sound.loudness && 'opacity-50')} role="group" aria-label="Loudness target">
        {TARGETS.map((t) => {
          const on = (sound.loudness ?? 'online') === t.id
          return (
            <button key={t.id} type="button" aria-pressed={!!sound.loudness && on} disabled={!sound.loudness} onClick={() => actions.setProjectSound({ loudness: t.id })}
              className={cn('h-[34px] text-[11.5px] font-semibold', on && sound.loudness ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'bg-card text-muted-foreground')}>
              {t.label} · {String(LOUDNESS_LUFS[t.id]).replace('-', '−')}
            </button>
          )
        })}
      </div>
      <p className="text-[11px] text-muted-foreground">Measured over the whole export, then set in one pass. Both are heard in the export only (≈).</p>
    </section>
  )
}
