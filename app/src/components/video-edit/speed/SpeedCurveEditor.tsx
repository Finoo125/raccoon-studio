'use client'

import { useRef } from 'react'
import type { SpeedPoint } from '@/types/movie'
import { MAX_RATE, MIN_RATE_CURVE } from '@/lib/video-edit/timing'

const W = 280
const H = 110
const PAD = 8
const TOP = Math.log2(MAX_RATE)
const BOTTOM = Math.log2(MIN_RATE_CURVE)

const xOf = (at: number) => PAD + at * (W - 2 * PAD)
const yOf = (rate: number) => PAD + ((TOP - Math.log2(rate)) / (TOP - BOTTOM)) * (H - 2 * PAD)
const rateOfY = (y: number) => {
  const v = TOP - ((y - PAD) / (H - 2 * PAD)) * (TOP - BOTTOM)
  return Number(Math.min(MAX_RATE, Math.max(MIN_RATE_CURVE, 2 ** v)).toFixed(2))
}
const atOfX = (x: number) => Math.min(1, Math.max(0, (x - PAD) / (W - 2 * PAD)))

/** The curve as an SVG path (straight between points: they interpolate in log2(rate), the axis's scale). */
export const curvePath = (points: SpeedPoint[], w = W, h = H, pad = PAD) =>
  points.map((p, i) => `${i ? 'L' : 'M'}${(pad + p.at * (w - 2 * pad)).toFixed(1)} ${(pad + ((TOP - Math.log2(Math.max(MIN_RATE_CURVE, p.rate))) / (TOP - BOTTOM)) * (h - 2 * pad)).toFixed(1)}`).join(' ')

/**
 * The speed curve (board "Split, transitions, speed"): 4× at the top, 0.1× at the bottom, on a log scale. Drag a point,
 * click the field to add one, double-click a point to remove it; the first and last points stay at the clip's ends.
 * `onChange` gets a gesture key per drag, so a drag is one undo step.
 */
export default function SpeedCurveEditor({ points, disabled, onChange, onEnd }: {
  points: SpeedPoint[]; disabled?: boolean; onChange: (points: SpeedPoint[], gesture?: string) => void; onEnd: () => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const at = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }
  const drag = (i: number) => (e: React.PointerEvent<SVGCircleElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const key = `curve-${Date.now()}`
    const move = (ev: PointerEvent) => {
      const p = at(ev)
      const lo = i === 0 ? 0 : points[i - 1].at + 0.02
      const hi = i === points.length - 1 ? 1 : points[i + 1].at - 0.02
      const next = points.map((q, j) => (j !== i ? q : {
        at: i === 0 ? 0 : i === points.length - 1 ? 1 : Number(Math.min(hi, Math.max(lo, atOfX(p.x))).toFixed(3)),
        rate: rateOfY(p.y),
      }))
      onChange(next, key)
    }
    // A cancelled pointer (a system gesture, a lost capture) ends the drag as letting go does.
    const up = () => {
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.removeEventListener(t, up)
      el.removeEventListener('pointermove', move)
      onEnd()
    }
    el.addEventListener('pointermove', move)
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(t, up)
  }
  const add = (e: React.MouseEvent) => {
    if (disabled) return
    const p = at(e)
    const a = Number(atOfX(p.x).toFixed(3))
    if (a <= 0.02 || a >= 0.98 || points.some((q) => Math.abs(q.at - a) < 0.02)) return
    onChange([...points, { at: a, rate: rateOfY(p.y) }].sort((x, y) => x.at - y.at))
  }
  const remove = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (disabled || i === 0 || i === points.length - 1) return
    onChange(points.filter((_, j) => j !== i))
  }
  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Speed curve" onClick={add}
      className="w-full cursor-crosshair rounded-lg border border-border bg-card">
      {[4, 1, 0.1].map((r) => (
        <g key={r}>
          <line x1={PAD} x2={W - PAD} y1={yOf(r)} y2={yOf(r)} className="stroke-border" strokeDasharray={r === 1 ? undefined : '3 3'} />
          <text x={W - PAD - 2} y={yOf(r) - 3} textAnchor="end" className="fill-muted-foreground text-[9px]">{r}×</text>
        </g>
      ))}
      <path d={curvePath(points)} fill="none" stroke="#f5811e" strokeWidth={2} />
      {points.map((p, i) => (
        <circle key={i} cx={xOf(p.at)} cy={yOf(p.rate)} r={5} role="button" aria-label={`Point ${i + 1}: ${p.rate}×`}
          className="cursor-grab fill-[#ffa64d] stroke-background" strokeWidth={2}
          onPointerDown={drag(i)} onDoubleClick={remove(i)} onClick={(e) => e.stopPropagation()} />
      ))}
    </svg>
  )
}
