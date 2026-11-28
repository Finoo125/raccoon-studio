'use client'

import type { PointerEvent } from 'react'
import { Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inputViewUrl } from '@/lib/generation/upload'
import { RELIGHT_FROM, fromWords, relightWords, type RelightSetting } from '@/lib/workflows/edit-tasks'

const COLOURS: { id: RelightSetting['colour']; label: string }[] = [
  { id: 'daylight', label: 'Daylight' }, { id: 'golden', label: 'Golden hour' }, { id: 'blue', label: 'Blue hour' }, { id: 'neon', label: 'Neon' },
]
const STRENGTHS: { id: RelightSetting['strength']; label: string }[] = [{ id: 'soft', label: 'Soft' }, { id: 'medium', label: 'Medium' }, { id: 'hard', label: 'Hard' }]

/**
 * Relight's settings (mockup Tasks): the sun dragged over picture 1 picks where the light comes from (a 3 × 3
 * grid of buttons, so the keyboard reaches every cell), then colour and strength. The words it writes show below.
 */
export default function RelightControl({ value, onChange, picture }: {
  value: RelightSetting
  onChange(v: RelightSetting): void
  /** Picture 1's input file name. */
  picture?: string
}) {
  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const col = Math.min(2, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 3)))
    const row = Math.min(2, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * 3)))
    const from = RELIGHT_FROM[row * 3 + col]
    if (from !== value.from) onChange({ ...value, from })
  }
  const row = <T extends string>(label: string, items: { id: T; label: string }[], cur: T, pick: (id: T) => void, cols = items.length) => (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {items.map((it) => (
          <Button key={it.id} variant={cur === it.id ? 'default' : 'outline'} aria-pressed={cur === it.id} className="h-8 min-w-0 px-1 text-xs" onClick={() => pick(it.id)}>
            {it.label}
          </Button>
        ))}
      </div>
    </div>
  )
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[96px_1fr] gap-3">
        <div className="space-y-1">
          {/* Pointer drags need preventDefault on pointerdown, or Chrome cancels them a few px in. */}
          <div
            className="relative aspect-[3/4] touch-none overflow-hidden rounded-lg bg-muted ring-1 ring-border"
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); pickAt(e) }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) pickAt(e) }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ComfyUI input via the local proxy */}
            {picture && <img src={inputViewUrl(picture)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover opacity-60" />}
            <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
              {RELIGHT_FROM.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-label={`Light ${fromWords(f)}`}
                  aria-pressed={value.from === f}
                  title={`Light ${fromWords(f)}`}
                  className="flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={() => onChange({ ...value, from: f })}
                >
                  {value.from === f && <Sun className="h-6 w-6 fill-[#ffa64d] text-[#ffa64d] drop-shadow-[0_0_6px_rgba(255,166,77,0.9)]" />}
                </button>
              ))}
            </div>
          </div>
          <p className="text-center text-[11px] text-muted-foreground">Drag the sun</p>
        </div>
        <div className="space-y-2">
          {row('Colour', COLOURS, value.colour, (colour) => onChange({ ...value, colour }), 2)}
          {row('Strength', STRENGTHS, value.strength, (strength) => onChange({ ...value, strength }))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{relightWords(value)}</p>
    </div>
  )
}
