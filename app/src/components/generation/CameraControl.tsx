'use client'

import { useRef, useState, type PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { inputViewUrl } from '@/lib/generation/upload'
import { dragCamera, project, stagePoint } from '@/lib/generation/camera-stage'
import { cameraWords, snapTurn, turnLabel, type CAMERA_AVOID, type CameraSetting } from '@/lib/workflows/edit-tasks'

const HEIGHTS: { id: CameraSetting['height']; label: string }[] = [{ id: 'below', label: 'From below' }, { id: 'eye', label: 'Eye level' }, { id: 'above', label: 'From above' }]
const DISTANCES: { id: CameraSetting['distance']; label: string }[] = [{ id: 'closer', label: 'Closer' }, { id: 'same', label: 'Same' }, { id: 'farther', label: 'Farther' }]
/** The stage's size, where the floor's centre sits on it, the floor ring's radius, picture 1's height, how far above it is seen from. */
const W = 240, H = 200, OX = W / 2, OY = 128, R = 72, CARD_H = 64, TILT = 30
const TICKS = [0, 45, 90, 135, 180, -45, -90, -135]
const ORANGE = '#f5811e'

/** A stage point (x right, y down from the floor, z toward the viewer) on the stage's SVG. */
function at(x: number, y: number, z: number) {
  const q = project({ x, y, z }, TILT)
  return { x: OX + q.u, y: OY + q.v }
}
const FLOOR = Array.from({ length: 49 }, (_, i) => {
  const a = (i / 48) * 2 * Math.PI
  const q = at(R * Math.sin(a), 0, R * Math.cos(a))
  return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`
}).join(' ')
/** Picture 1 as the stage draws it: standing on the floor's centre, foreshortened by the tilt. */
const CARD_DRAWN_H = CARD_H * Math.cos((TILT * Math.PI) / 180)

/**
 * Camera angle's settings (mockup CameraAngle, 3D since 2026-11-27): picture 1 stands on a floor ring, seen from a
 * little above and in front, and the camera marker moves around it. A drag sets Turn (left/right, 45° steps, 0° = the
 * front, positive to the right) and Height (up/down); Distance moves the marker in and out. Turn is also a range input
 * for the keyboard; Height and Distance are button rows. The words it writes show below.
 */
export default function CameraControl({ value, onChange, picture, avoid }: {
  value: CameraSetting
  onChange(v: CameraSetting): void
  /** Settings the edit model failed in our tests: greyed, or (a turn on the slider) named under it. */
  avoid?: (typeof CAMERA_AVOID)[keyof typeof CAMERA_AVOID]
  /** Picture 1's input file name. */
  picture?: string
}) {
  // Where the drag started and the setting then: each move is measured from there, so the steps never drift.
  // One pointer at a time (a second finger or a right-click never takes over the drag).
  const drag = useRef<{ id: number; x: number; y: number; start: CameraSetting } | null>(null)
  // Behind is one setting (180) but both ends of the slider: keep the thumb at the end it was reached from,
  // or Home would jump it to the right end and leave ArrowRight with nowhere to go.
  const [behindEnd, setBehindEnd] = useState<-180 | 180>(180)
  const dragTo = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const next = dragCamera(d.start, e.clientX - d.x, e.clientY - d.y, avoid?.height)
    if (next.turn === value.turn && next.height === value.height) return
    // A drag reaching behind from the left half keeps the slider's thumb on the left end too.
    if (next.turn === 180 && value.turn !== 180) setBehindEnd(value.turn < 0 ? -180 : 180)
    // The distance is the buttons' alone: one picked mid-drag stays.
    onChange({ ...value, turn: next.turn, height: next.height })
  }
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null
  }
  // The camera relative to the picture's centre, lifted onto the stage (the floor is y = 0, up is negative). Behind
  // the picture it is drawn under it, so the see-through picture shows it there.
  const p = stagePoint(value, R)
  const cam = at(p.x, p.y - CARD_H / 2, p.z)
  const foot = at(p.x, 0, p.z)
  const aim = at(0, -CARD_H / 2, 0)
  const camera = (
    <g>
      <line x1={cam.x} y1={cam.y} x2={aim.x} y2={aim.y} stroke={ORANGE} strokeOpacity={0.55} strokeDasharray="4 3" />
      <line x1={cam.x} y1={cam.y} x2={foot.x} y2={foot.y} stroke={ORANGE} strokeOpacity={0.7} strokeDasharray="2 3" />
      <circle cx={foot.x} cy={foot.y} r={2.5} fill={ORANGE} fillOpacity={0.7} />
      <circle cx={cam.x} cy={cam.y} r={9} fill={ORANGE} stroke="#1a0e02" strokeWidth={1.5} />
    </g>
  )
  const behind = p.z < 0
  // Just under the floor line, so a camera at From below (or Farther, in front) never covers the word.
  const label = (x: number, z: number, text: string, anchor: 'start' | 'middle' | 'end' = 'middle') => {
    const q = at(x, 0, z)
    return <text x={q.x} y={q.y + 14} textAnchor={anchor} fill="currentColor" className="text-[9px] font-semibold">{text}</text>
  }
  const words = cameraWords(value)
  const row = <T extends string>(label: string, items: { id: T; label: string }[], cur: T, pick: (id: T) => void, off: readonly string[] = []) => (
    <div className="grid grid-cols-[64px_1fr] items-center gap-2">
      <span className="text-xs font-semibold">{label}</span>
      <div className="grid grid-cols-3 gap-1">
        {items.map((it) => (
          <Button
            key={it.id}
            variant={cur === it.id ? 'default' : 'outline'}
            aria-pressed={cur === it.id}
            disabled={off.includes(it.id) && cur !== it.id}
            title={off.includes(it.id) ? avoid?.why : undefined}
            className="h-8 min-w-0 px-1 text-xs"
            onClick={() => pick(it.id)}
          >
            {it.label}
          </Button>
        ))}
      </div>
    </div>
  )
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Drag left or right to go around, up or down for the height. Small moves keep the scene closest.</p>
      {/* Pointer drags need preventDefault on pointerdown, or Chrome cancels them a few px in. */}
      <div
        className="relative mx-auto cursor-grab touch-none select-none active:cursor-grabbing"
        style={{ width: W, height: H }}
        aria-hidden
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: value }
        }}
        onPointerMove={dragTo}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {/* Behind picture 1: the floor, its step marks and labels, and the camera when it is behind. */}
        <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full text-muted-foreground">
          <path d={FLOOR} fill="currentColor" fillOpacity={0.07} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="3 4" />
          {TICKS.map((t) => {
            const a = (t * Math.PI) / 180
            const q = at(R * Math.sin(a), 0, R * Math.cos(a))
            return <circle key={t} cx={q.x} cy={q.y} r={2} fill="currentColor" fillOpacity={0.5} />
          })}
          {label(0, R + 22, 'FRONT')}
          {label(-R - 8, 0, 'LEFT', 'end')}
          {label(R + 8, 0, 'RIGHT', 'start')}
          {behind && camera}
        </svg>
        {/* Picture 1 standing on the floor's centre; it fades while the camera is behind it, so the camera shows through. */}
        <div className={`pointer-events-none absolute -translate-x-1/2 ${behind ? 'opacity-45' : 'opacity-90'}`} style={{ left: OX, top: OY - CARD_DRAWN_H }}>
          {picture ? (
            // eslint-disable-next-line @next/next/no-img-element -- ComfyUI input via the local proxy
            <img
              src={inputViewUrl(picture)}
              alt=""
              draggable={false}
              style={{ height: CARD_DRAWN_H }}
              className="block w-auto max-w-[88px] rounded-sm object-contain ring-1 ring-border"
            />
          ) : (
            <div className="rounded-sm border border-border bg-muted" style={{ height: CARD_DRAWN_H, width: 40 }} />
          )}
        </div>
        {/* In front of it: the camera, with its line of sight to the picture and a pole down to the floor. Behind the
            picture only its outline shows here: straight behind and low, the picture covers the whole marker. */}
        <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full">
          {behind
            ? <circle cx={cam.x} cy={cam.y} r={9} fill="none" stroke={ORANGE} strokeWidth={1.5} strokeDasharray="3 2" />
            : camera}
        </svg>
      </div>
      <div className="grid grid-cols-[64px_1fr_72px] items-center gap-2">
        <label htmlFor="camera-turn" className="text-xs font-semibold">Turn</label>
        <input
          id="camera-turn"
          type="range"
          min={-180}
          max={180}
          step={45}
          value={value.turn === 180 ? behindEnd : value.turn}
          aria-valuetext={turnLabel(value.turn)}
          className="accent-[#f5811e]"
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Math.abs(v) === 180) setBehindEnd(v < 0 ? -180 : 180)
            onChange({ ...value, turn: snapTurn(v) })
          }}
        />
        <span className="text-right text-xs tabular-nums text-muted-foreground">{turnLabel(value.turn)}</span>
      </div>
      {avoid?.turn.includes(value.turn) && <p className="text-xs text-amber-400">{turnLabel(value.turn)}: {avoid.why[0].toLowerCase()}{avoid.why.slice(1)}.</p>}
      {row('Height', HEIGHTS, value.height, (height) => onChange({ ...value, height }), avoid?.height)}
      {row('Distance', DISTANCES, value.distance, (distance) => onChange({ ...value, distance }))}
      <p className="text-xs text-muted-foreground">{words || 'Move the camera, or say how below.'}</p>
    </div>
  )
}
