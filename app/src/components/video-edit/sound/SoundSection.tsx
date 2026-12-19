'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Unlink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import type { MovieClip, MovieTrack } from '@/types/movie'
import { soundClipsOf, soundSourceOf } from '@/lib/video-edit/timeline'
import { fromDb, toDb } from '@/lib/video-edit/sound'
import { useEditorGetState, useEditorStore, useEditorStoreApi } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { importFile } from '../media'
import { useRecorder } from '../useVoiceRecorder'
import DuckingSection from './DuckingSection'

const MIN_DB = -30
const MAX_DB = 12

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-[13px] font-bold">
      <span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />{children}
      {aside && <span className="ml-auto text-[11px] font-medium text-muted-foreground">{aside}</span>}
    </div>
  )
}

function SecondsField({ id, label, value, disabled, onCommit }: { id: string; label: string; value: number; disabled?: boolean; onCommit: (v: number) => void }) {
  return (
    <label htmlFor={id} className="flex h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-xs text-muted-foreground">
      {label}
      <input id={id} key={`${id}-${value}`} type="number" min={0} step={0.1} defaultValue={Number(value.toFixed(2))} disabled={disabled}
        className="ml-auto w-14 bg-transparent text-right font-mono text-foreground outline-none"
        onBlur={(e) => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n !== value) onCommit(Math.max(0, n)) }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      <span>s</span>
    </label>
  )
}

/** One of the four sources: lit when it is where the sound comes from. */
function Choice({ on, className, ...props }: React.ComponentProps<'button'> & { on: boolean }) {
  return (
    <button type="button" aria-pressed={on} {...props}
      className={cn('h-10 rounded-lg border text-xs font-semibold disabled:opacity-40', on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/85', className)} />
  )
}

const dbText = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1).replace('-', '−').replace('.0', '')} dB`

/**
 * The selected clip's sound (board "Sound", right column): where it comes from (its own, a file, another clip's sound,
 * the microphone), its level in dB and its fades, Fit to the video for music and voice, Detach for a video clip.
 */
export default function SoundSection({ clip, track }: { clip: MovieClip; track: MovieTrack }) {
  const actions = useEditorActions()
  const api = useEditorStoreApi()
  const getState = useEditorGetState()
  const recorder = useRecorder()
  const model = useEditorStore((s) => s.editorModel)
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const project = projectFromModel(model)
  const source = soundSourceOf(project, clip.id)
  const isVideo = track.kind === 'video'
  const locked = !!track.locked
  // A video clip whose own sound is detached is changed on the Clip sound track; a replaced one by its replacement.
  const elsewhere = isVideo && clip.detached
  const others = soundClipsOf(project).filter((c) => c.id !== clip.id)
  const db = Math.max(MIN_DB, Math.min(MAX_DB, toDb(clip.volume)))

  const takeFile = async (file: File) => {
    setBusy(true)
    try {
      const asset = await importFile(getState().editorModel.projectId, file)
      actions.addAsset(asset)
      const stored = api.getState().editorModel.assets.find((a) => a.path === asset.path)
      if (!stored || !actions.setSoundSource(clip.id, 'file', stored.id)) toast.error(`${file.name} has no sound to use`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not import ${file.name}`)
    } finally { setBusy(false) }
  }
  // A take for this clip starts where the clip starts; the moment playback took to start comes off its head.
  const record = () => recorder.start({
    atSec: clip.startSec,
    onSaved: (a, startSec) => { if (!actions.setSoundSource(clip.id, 'file', a.id, Math.max(0, clip.startSec - startSec))) toast.error('This clip is locked') },
  })

  return (
    <>
      <section className="flex flex-col gap-2" aria-label="Where the sound comes from">
        <SectionTitle>Where the sound comes from</SectionTitle>
        <div className="grid grid-cols-2 gap-1.5">
          <Choice on={source === 'own'} disabled={locked || (!isVideo && !clip.linkedTo)} onClick={() => actions.setSoundSource(clip.id, 'own')}>A clip&apos;s own sound</Choice>
          <Choice on={source === 'file'} disabled={locked || busy} onClick={() => fileInput.current?.click()}>A sound file</Choice>
          <Popover>
            <PopoverTrigger render={<Choice on={source === 'clip'} disabled={locked || others.length === 0}>Sound of another clip</Choice>} />
            <PopoverContent className="w-[260px] p-1.5" aria-label="Sound of another clip">
              {others.map((c, i) => {
                const a = model.assets.find((x) => x.id === c.assetId)
                return (
                  <button key={c.id} type="button" className="flex w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                    onClick={() => actions.setSoundSource(clip.id, 'clip', c.id)}>
                    Clip {videoIndex(project, c.id) || i + 1} · {a?.filename.replace(/\.[^.]+$/, '') ?? 'Clip'}
                  </button>
                )
              })}
            </PopoverContent>
          </Popover>
          <span title={recorder.blocked ?? undefined} className="grid">
            <Choice on={source === 'mic'} disabled={locked || !!recorder.blocked || recorder.state !== 'idle'} onClick={record}>
              {recorder.state === 'recording' ? 'Recording… (R stops)' : 'Record with the mic'}
            </Choice>
          </span>
        </div>
        <input ref={fileInput} type="file" accept="audio/*,video/*" className="hidden" aria-label="Use a sound file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void takeFile(f); e.target.value = '' }} />
      </section>

      <section className="flex flex-col gap-2.5" aria-label="Level and fades">
        <SectionTitle aside={elsewhere ? 'its sound is on the Clip sound track' : undefined}>Level and fades</SectionTitle>
        {elsewhere ? (
          <p className="text-[11.5px] text-muted-foreground">Select its sound on the Clip sound track to change the level and the fades.</p>
        ) : (
          <>
            <label htmlFor="clip-volume" className="flex items-center gap-2.5 text-xs text-muted-foreground">
              <span className="w-14">Volume</span>
              <input id="clip-volume" type="range" min={MIN_DB} max={MAX_DB} step={0.5} value={db} disabled={locked}
                className="flex-1 accent-[#f5811e]" onChange={(e) => actions.setLevel(clip.id, fromDb(Number(e.target.value)), `level-${clip.id}`)}
                onPointerUp={actions.endGesture} onKeyUp={actions.endGesture} />
              <span className="w-16 text-right font-mono text-foreground">{clip.muted ? 'muted' : dbText(db)}</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <SecondsField id="fade-in" label="Fade in" value={clip.fadeInSec ?? 0} disabled={locked} onCommit={(v) => actions.setClipSound(clip.id, { fadeInSec: v })} />
              <SecondsField id="fade-out" label="Fade out" value={clip.fadeOutSec ?? 0} disabled={locked} onCommit={(v) => actions.setClipSound(clip.id, { fadeOutSec: v })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" aria-pressed={!!clip.muted} disabled={locked} onClick={() => actions.setClipSound(clip.id, { muted: !clip.muted })}>
                {clip.muted ? 'Sound off' : 'Mute'}
              </Button>
              {isVideo ? (
                <Button variant="outline" disabled={locked} onClick={() => actions.detachSound(clip.id)} title="Put this clip's sound on its own track (D)">
                  <Unlink data-icon="inline-start" />Detach sound
                </Button>
              ) : (
                <Button variant="outline" disabled={locked} onClick={() => { if (!actions.fitToVideo(clip.id)) toast.info('It already ends with the video and fades out') }}>
                  Fit to the video
                </Button>
              )}
            </div>
            {!isVideo && <p className="text-[11px] text-muted-foreground">Fit to the video: cut at the end and fade out.</p>}
          </>
        )}
      </section>
      {track.role === 'music' && <DuckingSection clip={clip} locked={locked} />}
    </>
  )
}

const videoIndex = (p: ReturnType<typeof projectFromModel>, clipId: string) =>
  (p.tracks.find((t) => t.kind === 'video')?.clips.findIndex((c) => c.id === clipId) ?? -1) + 1
