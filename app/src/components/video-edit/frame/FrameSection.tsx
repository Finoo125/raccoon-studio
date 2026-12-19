'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { clipNeeds, specKey } from '@/lib/video-edit/derive-spec'
import { SAM3_FILE } from '@/lib/workflows/edit-select'
import ToolDownload from '@/components/generation/ToolDownload'
import { useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { SectionTitle } from '../sound/SoundSection'
import { fetchOnce } from '../fetch-once'

const MODES = [{ id: 'fit', name: 'Fit' }, { id: 'fill', name: 'Fill' }, { id: 'crop', name: 'Crop by hand' }] as const
const HINT = {
  fit: 'The whole picture shows, with bars where its shape differs.',
  fill: 'The picture fills the frame; what sticks out is cut off.',
  crop: 'You choose the part that fills the frame: drag the window on the monitor.',
}
const lit = 'border-primary/60 bg-primary/10 text-primary'
const off = 'border-border bg-card text-foreground/85'

function Switch({ label, on, disabled, onChange, hint }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className={cn('flex items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-1.5', disabled && 'opacity-40')}>
      <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="flex min-w-0 flex-col">
        <span className="text-xs font-semibold">{label}</span>
        {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  )
}

/**
 * How the selected clip sits in the frame (board "Advanced", spec §4.5): Fit, Fill or Crop by hand (its window dragged
 * on the monitor), a quarter turn either way, mirror, and for video clips Stabilise and Follow the face (Fill only).
 */
export default function FrameSection({ clip, asset, locked }: { clip: MovieClip; asset: MovieAsset | undefined; locked: boolean }) {
  const actions = useEditorActions()
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  const derived = useEditorStore((s) => s.session.derived)
  const cropping = useEditorStore((s) => s.session.cropping)
  const [finding, setFinding] = useState(false)
  const [faceError, setFaceError] = useState<{ error: string; missing?: 'sam' } | null>(null)
  // Whether this ffmpeg can stabilise (Settings may point at one without libvidstab): asked once per page.
  const [canStabilise, setCanStabilise] = useState(true)
  useEffect(() => { void fetchOnce('/api/movies/caps', (d: { vidstab: boolean }) => d.vidstab).then(setCanStabilise, () => {}) }, [])
  const frame = clip.frame ?? { mode: 'fit' as const }
  const isVideo = asset?.kind === 'video'

  // Stabilise is a made file: its state, or why it could not be made (an ffmpeg without libvidstab says so here).
  const picture = asset && frame.stabilise ? clipNeeds(clip, asset, fps).picture : null
  const pk = picture ? specKey(picture) : null
  const stabState = !pk ? null : derived.files[pk] ? null : derived.failed[pk] ? `Could not be made: ${derived.failed[pk]}` : 'Being made…'

  const follow = async (on: boolean) => {
    setFaceError(null)
    setFinding(on)
    const r = await actions.followFace(clip.id, on)
    setFinding(false)
    setFaceError(r)
  }
  /** A clip following a face that no search is finding (after an undo, a reload): look for it now. */
  const find = async () => {
    setFaceError(null)
    setFinding(true)
    const r = await actions.findFace(clip.id)
    setFinding(false)
    setFaceError(r)
  }
  const following = !!frame.followFace

  return (
    <section className="flex flex-col gap-2" aria-label="Frame">
      <SectionTitle>Frame</SectionTitle>
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Frame mode">
        {MODES.map((m) => (
          <button key={m.id} type="button" aria-pressed={frame.mode === m.id} disabled={locked}
            onClick={() => { actions.setFrame(clip.id, { mode: m.id }); actions.setCropping(m.id === 'crop' ? clip.id : null) }}
            className={cn('h-8 rounded-lg border text-xs font-semibold disabled:opacity-40', frame.mode === m.id ? lit : off)}>{m.name}</button>
        ))}
      </div>
      <p className="text-[11.5px] text-muted-foreground">{HINT[frame.mode]}</p>
      {frame.mode === 'crop' && cropping !== clip.id && (
        <button type="button" disabled={locked} onClick={() => actions.setCropping(clip.id)}
          className="h-8 rounded-lg border border-border bg-card text-xs font-semibold disabled:opacity-40">Change the crop on the monitor</button>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        <button type="button" disabled={locked} onClick={() => actions.turnClip(clip.id, -1)} className={cn('h-8 rounded-lg border text-xs font-semibold disabled:opacity-40', off)}>Turn left</button>
        <button type="button" disabled={locked} onClick={() => actions.turnClip(clip.id, 1)} className={cn('h-8 rounded-lg border text-xs font-semibold disabled:opacity-40', off)}>Turn right</button>
        <button type="button" aria-pressed={!!frame.mirror} disabled={locked} onClick={() => actions.mirrorClip(clip.id)}
          className={cn('h-8 rounded-lg border text-xs font-semibold disabled:opacity-40', frame.mirror ? lit : off)}>Mirror</button>
      </div>
      {isVideo && (
        <>
          <Switch label="Stabilise" on={!!frame.stabilise} disabled={locked || (!canStabilise && !frame.stabilise)}
            hint={!canStabilise ? 'This ffmpeg has no stabiliser.' : stabState ?? 'Steadies the camera; made once, in seconds.'}
            onChange={(on) => actions.setFrame(clip.id, { stabilise: on })} />
          <Switch label="Follow the face" on={following} disabled={locked || frame.mode === 'crop'} onChange={(on) => void follow(on)}
            hint={frame.mode === 'crop' ? 'Works with Fill: the filled picture moves with the face.'
              : finding ? 'Finding the face… (SAM 3.1 in ComfyUI, about 10 s)'
                : faceError?.missing === 'sam' ? 'Needs SAM 3.1: download it below, and the face is found.'
                  : faceError ? faceError.error
                  : following ? (frame.followFace?.path ? 'The fill follows the face.' : 'Face not found yet.') : 'Fills the frame and keeps the face in view.'} />
          {following && !frame.followFace?.path && !finding && !faceError && (
            <Button variant="outline" size="sm" disabled={locked} onClick={() => void find()}>Find the face</Button>
          )}
          {faceError?.missing === 'sam' && (
            <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Follow the face needs SAM 3.1:" onReady={() => void follow(true)} />
          )}
        </>
      )}
    </section>
  )
}
