'use client'

import { useEffect, useRef, useState } from 'react'
import { HistogramChart } from '@/components/photo-edit/HistogramView'
import { cn } from '@/lib/utils'
import { SCOPE_COLS, VECTOR_N, type ScopeData } from '@/lib/video-edit/scopes'

type Mode = 'waveform' | 'parade' | 'histogram'
const MODES: { id: Mode; label: string }[] = [{ id: 'waveform', label: 'Waveform' }, { id: 'parade', label: 'Parade' }, { id: 'histogram', label: 'Histogram' }]

/** Where each primary and secondary lands on the vectorscope (BT.709), for its labels. */
const TARGETS = ([['R', [1, 0, 0]], ['Mg', [1, 0, 1]], ['B', [0, 0, 1]], ['Cy', [0, 1, 1]], ['G', [0, 1, 0]], ['Yl', [1, 1, 0]]] as const).map(([name, [r, g, b]]) => {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return { name, x: ((b - y) / 1.8556 + 0.5), y: (0.5 - (r - y) / 1.5748) }
})

/** Counts as brightness: a log curve, so one pixel shows and a crowded level does not blind the rest. */
const glow = (n: number) => (n === 0 ? 0 : Math.min(255, 60 + 40 * Math.log2(1 + n)))

function drawLevels(ctx: CanvasRenderingContext2D, planes: { data: Uint16Array; rgb: [number, number, number] }[]) {
  const W = SCOPE_COLS * planes.length
  const img = ctx.createImageData(W, 256)
  planes.forEach(({ data, rgb }, k) => {
    for (let level = 0; level < 256; level++) for (let c = 0; c < SCOPE_COLS; c++) {
      const v = glow(data[level * SCOPE_COLS + c])
      if (!v) continue
      const o = ((255 - level) * W + k * SCOPE_COLS + c) * 4
      img.data[o] = (rgb[0] * v) / 255; img.data[o + 1] = (rgb[1] * v) / 255; img.data[o + 2] = (rgb[2] * v) / 255; img.data[o + 3] = 255
    }
  })
  ctx.putImageData(img, 0, 0)
}

/** Board "Colour": the scopes of the frame on screen. */
export default function Scopes({ data }: { data: ScopeData | null }) {
  const [mode, setMode] = useState<Mode>('waveform')
  const levels = useRef<HTMLCanvasElement>(null)
  const vector = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctx = levels.current?.getContext('2d')
    if (!ctx || !data || mode === 'histogram') return
    if (mode === 'waveform') drawLevels(ctx, [{ data: data.waveform, rgb: [190, 255, 190] }])
    else drawLevels(ctx, [{ data: data.parade[0], rgb: [255, 90, 90] }, { data: data.parade[1], rgb: [90, 255, 120] }, { data: data.parade[2], rgb: [100, 150, 255] }])
  }, [data, mode])

  useEffect(() => {
    const ctx = vector.current?.getContext('2d')
    if (!ctx || !data) return
    const img = ctx.createImageData(VECTOR_N, VECTOR_N)
    for (let i = 0; i < data.vector.length; i++) {
      const v = glow(data.vector[i])
      if (v) { img.data[i * 4] = v * 0.8; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v * 0.8; img.data[i * 4 + 3] = 255 }
    }
    ctx.putImageData(img, 0, 0)
  }, [data])

  return (
    <section aria-label="Scopes" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="font-heading text-xs font-bold tracking-widest text-muted-foreground">SCOPES</span>
        <div className="ml-auto grid grid-cols-3 overflow-hidden rounded-lg border border-border text-[11px] font-semibold" role="group" aria-label="Scope">
          {MODES.map((m) => (
            <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
              className={cn('px-2.5 py-1', mode === m.id ? 'bg-gradient-to-br from-[#ffa64d] to-[#f5811e] text-primary-foreground' : 'text-muted-foreground')}>{m.label}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          {mode === 'histogram'
            ? <HistogramChart histogram={data?.histogram ?? null} />
            : <canvas ref={levels} width={mode === 'parade' ? SCOPE_COLS * 3 : SCOPE_COLS} height={256} className="block h-[140px] w-full rounded-md border border-border bg-black/60" />}
          {mode !== 'histogram' && (
            <div className="pointer-events-none absolute inset-y-0 left-1 flex flex-col justify-between py-0.5 font-mono text-[9px] text-muted-foreground">
              {[100, 75, 50, 25, 0].map((v) => <span key={v}>{v}</span>)}
            </div>
          )}
        </div>
        <div className="relative size-[140px] shrink-0" aria-label="Vectorscope">
          <canvas ref={vector} width={VECTOR_N} height={VECTOR_N} className="block size-full rounded-full border border-border bg-black/60" />
          {TARGETS.map((t) => (
            <span key={t.name} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 font-mono text-[9px] font-bold text-muted-foreground"
              style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}>{t.name}</span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <span className="rounded-md border border-border px-2 py-1">Clipped highlights <b className="float-right font-mono">{data ? `${data.clippedPct.toFixed(1)}%` : '—'}</b></span>
        <span className="rounded-md border border-border px-2 py-1">Crushed shadows <b className="float-right font-mono">{data ? `${data.crushedPct.toFixed(1)}%` : '—'}</b></span>
      </div>
      <p className="text-[10.5px] leading-snug text-muted-foreground">
        Parade: the three colour channels side by side. Red riding above blue means a warm picture.
        Vectorscope: how strong each colour is. The line from the centre to R/Yl is where skin sits.
      </p>
    </section>
  )
}
