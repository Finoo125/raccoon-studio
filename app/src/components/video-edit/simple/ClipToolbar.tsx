'use client'

import { useState } from 'react'
import { Crop, Gauge, Palette, Trash2, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { LookStrip } from '@/components/photo-edit/FilterStrip'
import { defaultGrade } from '@/lib/video-edit/grade'
import { assetThumbUrl } from '../media'
import { fromUserLook, lookTitle, useBitmap } from '../colour/LookSection'
import { useEditorStore } from '../editor-store'
import { selectSelectedClip } from '../editor-selectors'
import { useEditorActions } from '../editor-actions'
import { cn } from '@/lib/utils'
import ToolDownload from '@/components/generation/ToolDownload'
import { SAM3_FILE } from '@/lib/workflows/edit-select'
import type { MovieClip } from '@/types/movie'
import { EditWithAiButton } from '../EditWithAi'

/**
 * The floating bar over the preview for the selected clip (board "Simple"): Split here, Speed (the same speed and
 * backwards; a picture has none), Look, Volume, Turn & crop (turns, mirror, Fit / Fill, keep the face in view), Edit with AI and Remove.
 */
export default function ClipToolbar() {
  const selected = useEditorStore(selectSelectedClip)
  const actions = useEditorActions()
  const asset = selected?.asset
  const source = useBitmap(asset && !asset.offline ? assetThumbUrl(asset) : null)
  if (!selected || selected.track.kind !== 'video') return null
  const name = selected.asset?.filename.replace(/\.[^.]+$/, '') ?? 'Clip'
  const index = selected.track.clips.findIndex((c) => c.id === selected.clip.id) + 1
  return (
    <div role="toolbar" aria-label="Selected clip"
      className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-2xl">
      <span className="max-w-[220px] truncate px-2.5 text-xs font-bold text-primary">Clip {index} · {name}</span>
      <span className="h-5 w-px bg-border" />
      <Button variant="ghost" size="sm" onClick={() => { if (!actions.split()) toast.info(actions.refusedByLock() ? 'A track locked in Advanced is in the way: unlock it there to split' : 'Move the playhead into this clip, away from a transition') }}>Split here</Button>
      {selected.asset?.kind === 'video' && <SpeedButton clip={selected.clip} />}
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="sm" />}><Palette data-icon="inline-start" />{lookTitle(selected.clip.grade) || 'Look'}</PopoverTrigger>
        <PopoverContent className="w-[340px]" aria-label="Look of this clip">
          <LookStrip source={source} selectedId={(selected.clip.grade ?? defaultGrade()).look.id} intensity={(selected.clip.grade ?? defaultGrade()).look.intensity}
            onSelect={(id) => actions.setGrade([selected.clip.id], (g) => ({ ...g, look: { id, intensity: 1 } }))}
            onIntensity={(v) => actions.setGrade([selected.clip.id], (g) => ({ ...g, look: { ...g.look, intensity: v } }), 'look-strength')}
            onApplyUser={(p) => actions.setGrade([selected.clip.id], (g) => fromUserLook(g, p))}
            onEnd={actions.endGesture} />
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="sm" />}><Volume2 data-icon="inline-start" />{selected.clip.muted ? 'Muted' : `Volume ${Math.round(selected.clip.volume * 100)}%`}</PopoverTrigger>
        <PopoverContent className="w-[280px]" aria-label="Volume of this clip">
          <label htmlFor="simple-volume" className="flex items-center gap-2.5 text-xs text-muted-foreground">
            Level
            <input id="simple-volume" type="range" min={0} max={200} step={5} value={Math.round(selected.clip.volume * 100)} className="flex-1 accent-[#f5811e]"
              onChange={(e) => actions.setLevel(selected.clip.id, Math.max(0.01, Number(e.target.value) / 100), 'simple-volume')}
              onPointerUp={actions.endGesture} onKeyUp={actions.endGesture} />
            <span className="w-11 text-right font-mono text-foreground">{Math.round(selected.clip.volume * 100)}%</span>
          </label>
          <Button variant="outline" size="sm" className="mt-2.5 w-full" aria-pressed={!!selected.clip.muted}
            onClick={() => actions.setClipSound(selected.clip.id, { muted: !selected.clip.muted })}>
            {selected.clip.muted ? 'Sound off: turn it on' : 'Mute this clip'}
          </Button>
        </PopoverContent>
      </Popover>
      <TurnCropButton clip={selected.clip} video={selected.asset?.kind === 'video'} />
      {selected.asset?.kind === 'video' && <EditWithAiButton clip={selected.clip} className="border-0 bg-transparent" />}
      <span className="h-5 w-px bg-border" />
      <Button variant="ghost" size="icon-sm" aria-label="Remove clip" className="text-destructive" onClick={actions.rippleDeleteSelection}><Trash2 /></Button>
    </div>
  )
}

const RATES = [0.25, 0.5, 1, 1.5, 2]
const pill = (on: boolean) => cn('h-8 rounded-lg border text-xs font-semibold disabled:opacity-40', on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/85')

/** Simple's Speed: the same speed throughout and Play backwards (a curve, freezes and slow parts are Advanced's). */
function SpeedButton({ clip }: { clip: MovieClip }) {
  const actions = useEditorActions()
  const speed = clip.speed ?? { rate: 1 }
  const label = `Speed ${speed.curve ? 'curve' : `${Number(speed.rate.toFixed(2))}×`}${speed.reverse ? ' ◀' : ''}`
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" />}><Gauge data-icon="inline-start" />{label}</PopoverTrigger>
      <PopoverContent className="w-[300px]" aria-label="Speed of this clip">
        {clip.detached ? (
          <p className="text-xs text-muted-foreground">Its sound is set in Advanced on its own track, so its speed is too.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-5 gap-1.5">
              {RATES.map((r) => (
                <button key={r} type="button" aria-pressed={!speed.curve && speed.rate === r} className={pill(!speed.curve && speed.rate === r)}
                  onClick={() => actions.setSpeed(clip.id, { ...speed, rate: r, curve: undefined })}>{r}×</button>
              ))}
            </div>
            <button type="button" aria-pressed={!!speed.reverse} className={pill(!!speed.reverse)}
              onClick={() => actions.setSpeed(clip.id, { ...speed, reverse: !speed.reverse })}>Play backwards</button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** Simple's Turn & crop: quarter turns, mirror, Fit / Fill and keeping the face in view (a hand crop is Advanced's). */
function TurnCropButton({ clip, video }: { clip: MovieClip; video: boolean }) {
  const actions = useEditorActions()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ error: string; missing?: 'sam' } | null>(null)
  const frame = clip.frame ?? { mode: 'fit' as const }
  const follow = async (on: boolean) => {
    setBusy(on)
    setError(null)
    setError(await actions.followFace(clip.id, on))
    setBusy(false)
  }
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" />}><Crop data-icon="inline-start" />Turn &amp; crop</PopoverTrigger>
      <PopoverContent className="w-[300px]" aria-label="Turn and crop this clip">
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-3 gap-1.5">
            <button type="button" className={pill(false)} onClick={() => actions.turnClip(clip.id, -1)}>Turn left</button>
            <button type="button" className={pill(false)} onClick={() => actions.turnClip(clip.id, 1)}>Turn right</button>
            <button type="button" aria-pressed={!!frame.mirror} className={pill(!!frame.mirror)} onClick={() => actions.mirrorClip(clip.id)}>Mirror</button>
          </div>
          {frame.mode === 'crop' ? (
            <p className="text-xs text-muted-foreground">Cropped by hand in Advanced.</p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {(['fit', 'fill'] as const).map((m) => (
                <button key={m} type="button" aria-pressed={frame.mode === m} className={pill(frame.mode === m)} onClick={() => actions.setFrame(clip.id, { mode: m })}>
                  {m === 'fit' ? 'Fit' : 'Fill'}
                </button>
              ))}
            </div>
          )}
          {video && frame.mode !== 'crop' && (
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={!!frame.followFace} onChange={(e) => void follow(e.target.checked)} />
              Keep the face in view
            </label>
          )}
          {busy && <p className="text-[11.5px] text-muted-foreground">Finding the face…</p>}
          {error && !error.missing && <p className="text-[11.5px] text-destructive">{error.error}</p>}
          {error?.missing === 'sam' && <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Keeping the face in view needs SAM 3.1:" onReady={() => void follow(true)} />}
        </div>
      </PopoverContent>
    </Popover>
  )
}
