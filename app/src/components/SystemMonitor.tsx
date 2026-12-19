'use client'

import { cn } from '@/lib/utils'
import { useSystemMonitor } from '@/lib/comfyui/system-monitor'

/** Load colour: quiet grey for ordinary use, amber from 80 %, red from 90 % (so normal RAM use no longer reads as a warning). */
function colorFor(v: number): string | undefined {
  if (v >= 90) return 'var(--destructive)'
  if (v >= 80) return '#f59e0b'
  return undefined
}

function Meter({ label, value }: { label: string; value: number | null }) {
  const has = value !== null
  const warn = has ? colorFor(value) : undefined
  return (
    <div className="flex w-10 flex-col gap-[3px]">
      <span className="text-[9px] font-semibold uppercase leading-none tracking-[0.08em] text-muted-foreground">{label}</span>
      <span
        className={cn('text-[13px] font-semibold leading-none tabular-nums', !has && 'text-muted-foreground')}
        style={{ color: warn }}
      >
        {has ? `${value}%` : '—'}
      </span>
      <div className="h-[3px] overflow-hidden rounded-full bg-muted">
        {has && (
          <div
            className="h-full rounded-full bg-muted-foreground/55 transition-[width,background-color] duration-500 ease-out"
            style={{ width: `${value}%`, backgroundColor: warn }}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Live CPU/RAM/VRAM meters for the top bar's Load group, fed by ComfyUI-Crystools over the
 * websocket. Each reads label, number, thin bar; "—" while ComfyUI/Crystools isn't streaming.
 */
export default function SystemMonitor() {
  const { cpu, ram, vram } = useSystemMonitor()
  return (
    <div className="flex h-9 items-center gap-3 px-2.5" title="System usage (CPU / RAM / VRAM)">
      <Meter label="CPU" value={cpu} />
      <Meter label="RAM" value={ram} />
      <Meter label="VRAM" value={vram} />
    </div>
  )
}
