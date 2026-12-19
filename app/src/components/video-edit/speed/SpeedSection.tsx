'use client'

import { cn } from '@/lib/utils'
import type { ClipSpeed, CurvePreset, MovieAsset, MovieClip } from '@/types/movie'
import { clipLength, freezeLengthFrom, mediaLength } from '@/lib/video-edit/timeline'
import { CURVE_PRESETS, MAX_RATE, MIN_RATE_CONSTANT } from '@/lib/video-edit/timing'
import { clipNeeds, specKey } from '@/lib/video-edit/derive-spec'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { SectionTitle } from '../sound/SoundSection'
import SpeedCurveEditor, { curvePath } from './SpeedCurveEditor'

const RATES = [0.25, 0.5, 1, 1.5, 2]
const PRESETS: { id: CurvePreset; name: string }[] = [
  { id: 'montage', name: 'Montage' }, { id: 'hero', name: 'Hero' }, { id: 'bullet', name: 'Bullet' },
  { id: 'ramp-up', name: 'Ramp up' }, { id: 'ramp-down', name: 'Ramp down' }, { id: 'by-hand', name: 'By hand' },
]
const SLOW: { id: NonNullable<ClipSpeed['slow']>; name: string }[] = [
  { id: 'repeat', name: 'Repeat frames' }, { id: 'blend', name: 'Blend' }, { id: 'rife', name: 'Smooth (RIFE)' },
]
const lit = 'border-primary/60 bg-primary/10 text-primary'
const off = 'border-border bg-card text-foreground/85'
const sec = (s: number) => `${s.toFixed(1)} s`
const times = (r: number) => `${Number(r.toFixed(2))}×`

function Toggle({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={cn('flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs font-semibold', disabled && 'opacity-40')}>
      <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}
    </label>
  )
}

/**
 * A video clip's speed (boards "Advanced" and "Split, transitions, speed"), everything visible: same speed or a curve
 * (six presets, or by hand), play backwards, keep the pitch, freeze the frame under the playhead, and how slow parts
 * are made. Off, with the reason, while the clip's sound lives on its own track.
 */
export default function SpeedSection({ clip, asset, locked }: { clip: MovieClip; asset: MovieAsset; locked: boolean }) {
  const actions = useEditorActions()
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  const derived = useEditorStore((s) => s.session.derived)
  const speed: ClipSpeed = clip.speed ?? { rate: 1 }
  const curve = speed.curve
  const disabled = locked || !!clip.detached
  const set = (patch: Partial<ClipSpeed>, gesture?: string) => {
    const next = { ...speed, ...patch }
    if (patch.curve === undefined && 'curve' in patch) delete next.curve
    actions.setSpeed(clip.id, next, gesture)
  }
  // The made copy for slow parts, if this clip needs one: its state for the Slow parts note.
  const dense = clipNeeds(clip, asset, fps).picture
  const denseKey = dense?.kind === 'dense' ? specKey(dense) : null
  const denseState = !denseKey ? null : derived.files[denseKey] ? 'Made' : derived.failed[denseKey] ? `Could not be made: ${derived.failed[denseKey]}` : 'Being made…'

  return (
    <section className="flex flex-col gap-2" aria-label="Speed">
      <SectionTitle aside={`${sec(mediaLength(clip))} → ${sec(clipLength(clip, fps))}`}>Speed</SectionTitle>
      {clip.detached && <p className="text-[11.5px] text-muted-foreground">Its sound is on its own track. Put the clip&apos;s own sound back to change its speed.</p>}

      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Speed kind">
        <button type="button" aria-pressed={!curve} disabled={disabled} onClick={() => set({ curve: undefined })}
          className={cn('h-9 rounded-lg border text-xs font-semibold disabled:opacity-40', !curve ? lit : off)}>Same speed throughout</button>
        <button type="button" aria-pressed={!!curve} disabled={disabled}
          onClick={() => !curve && set({ curve: { preset: 'by-hand', points: [{ at: 0, rate: speed.rate }, { at: 1, rate: speed.rate }] } })}
          className={cn('h-9 rounded-lg border text-xs font-semibold disabled:opacity-40', curve ? lit : off)}>Speed curve</button>
      </div>

      {!curve ? (
        <>
          <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Same speed">
            {RATES.map((r) => (
              <button key={r} type="button" aria-pressed={speed.rate === r} disabled={disabled} onClick={() => set({ rate: r })}
                className={cn('h-8 rounded-lg border font-mono text-xs font-semibold disabled:opacity-40', speed.rate === r ? lit : off)}>{times(r)}</button>
            ))}
          </div>
          <label htmlFor="clip-speed" className="flex items-center gap-2.5 text-xs text-muted-foreground">
            <span className="w-14">Speed</span>
            <input id="clip-speed" type="range" min={Math.log2(MIN_RATE_CONSTANT)} max={Math.log2(MAX_RATE)} step={0.05} value={Math.log2(speed.rate)} disabled={disabled}
              className="flex-1 accent-[#f5811e]" onChange={(e) => set({ rate: Number((2 ** Number(e.target.value)).toFixed(2)) }, `speed-${clip.id}`)}
              onPointerUp={actions.endGesture} onKeyUp={actions.endGesture} />
            <span className="w-12 text-right font-mono text-foreground">{times(speed.rate)}</span>
          </label>
        </>
      ) : (
        <>
          <SpeedCurveEditor points={curve.points} disabled={disabled} onEnd={actions.endGesture}
            onChange={(points, gesture) => set({ curve: { preset: 'by-hand', points } }, gesture)} />
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Curve presets">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" aria-pressed={curve.preset === p.id} disabled={disabled}
                onClick={() => set({ curve: { preset: p.id, points: CURVE_PRESETS[p.id] } })}
                className={cn('flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1 text-[11px] font-semibold disabled:opacity-40', curve.preset === p.id ? lit : off)}>
                <svg viewBox="0 0 70 30" className="h-5 w-full" aria-hidden><path d={curvePath(CURVE_PRESETS[p.id], 70, 30, 3)} fill="none" stroke="currentColor" strokeWidth={1.6} /></svg>
                {p.name}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Toggle label="Play backwards" on={!!speed.reverse} disabled={disabled} onChange={(v) => set({ reverse: v })} />
        <Toggle label="Keep the pitch" on={speed.keepPitch !== false} disabled={disabled} onChange={(v) => set({ keepPitch: v })} />
      </div>

      <button type="button" disabled={disabled} onClick={() => actions.addFreeze(clip.id)}
        className="h-9 rounded-lg border border-border bg-card text-xs font-semibold disabled:opacity-40">Freeze this frame · 2 s</button>
      {(clip.freezes ?? []).map((f, i) => (
        <div key={`${f.atSec}-${f.durationSec}`} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground">
          Frozen at {f.atSec.toFixed(2)} s ·
          {/* Set on Enter or when it loses focus: one undo step, not one per keystroke. */}
          <input type="number" aria-label="Freeze length" min={0.5} max={10} step={0.1} defaultValue={f.durationSec} disabled={disabled}
            onBlur={(e) => {
              const sec = freezeLengthFrom(e.target.value)
              if (sec !== null && sec !== f.durationSec) actions.setFreezeLength(clip.id, i, sec)
              // Show what is stored: an emptied field, or a value that snaps back to this one, keeps this element.
              e.target.value = String(f.durationSec)
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
            className="h-6 w-14 rounded border border-border bg-transparent px-1 text-right text-foreground" /> s
          <button type="button" disabled={disabled} onClick={() => actions.removeFreeze(clip.id, i)} className="ml-auto text-foreground hover:text-destructive disabled:opacity-40">Remove</button>
        </div>
      ))}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Slow parts</span>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Slow parts">
          {SLOW.map((m) => {
            const on = (speed.slow ?? 'repeat') === m.id
            return (
              <button key={m.id} type="button" aria-pressed={on} disabled={disabled} onClick={() => set({ slow: m.id })}
                className={cn('h-8 rounded-lg border text-[11.5px] font-semibold disabled:opacity-40', on ? lit : off)}>{m.name}</button>
            )
          })}
        </div>
        <p className="text-[11.5px] text-muted-foreground">
          {speed.slow === 'rife' ? 'RIFE runs in ComfyUI, about 20 s.' : speed.slow === 'blend' ? 'Blends neighbouring frames, made in a second.' : 'Shows each frame longer.'}
          {denseState ? ` ${denseState}` : ''}
        </p>
      </div>
    </section>
  )
}
