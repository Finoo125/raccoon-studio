'use client'

import { useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { mediaLength } from '@/lib/video-edit/timeline'
import { simpleSoundMode, type SimpleSoundMode } from '@/lib/video-edit/simple-sound'
import { useEditorStore, useEditorStoreApi } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { formatSec, importFile } from '../media'

const CHOICES: { mode: SimpleSoundMode; label: string }[] = [
  { mode: 'own', label: 'The clips\' own sound' }, { mode: 'under', label: 'Music under the clips' }, { mode: 'only', label: 'Only music' },
]
const DUCK = { on: true, listensTo: ['voice', 'clip-sound'] as ('voice' | 'clip-sound')[], reduceDb: 12 }

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-[38px] items-center gap-2.5 rounded-xl border border-border bg-card px-3 text-[12px] font-semibold">
      <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={on} onChange={(e) => onChange(e.target.checked)} />{label}
    </label>
  )
}

/**
 * Simple's sound (board "Simple", left panel): the clips' own sound, music under the clips, or only music; the music
 * file (Choose / Change, fitted to the video), its level, Quieter when people talk and Even loudness. They write the
 * project Advanced edits: track mutes, one music clip, its volume and ducking, the project's loudness.
 */
export default function SoundChoices() {
  const model = useEditorStore((s) => s.editorModel)
  const api = useEditorStoreApi()
  const actions = useEditorActions()
  const input = useRef<HTMLInputElement>(null)
  const after = useRef<SimpleSoundMode | null>(null)
  const project = projectFromModel(model)
  const mode = simpleSoundMode(project)
  const music = model.tracks.filter((t) => t.kind === 'audio' && t.role === 'music').flatMap((t) => t.clips)
  const first = music[0]
  const song = first && model.assets.find((a) => a.id === first.assetId)
  const ducking = music.some((c) => c.ducking?.on)

  const choose = (m: SimpleSoundMode) => {
    if (m !== 'own' && music.length === 0) { after.current = m; input.current?.click(); return }
    actions.setSimpleSoundMode(m)
  }
  const pick = async (file: File) => {
    try {
      const asset = await importFile(model.projectId, file)
      actions.addAsset(asset)
      const stored = api.getState().editorModel.assets.find((a) => a.path === asset.path)
      if (!stored || !actions.setSimpleMusic(stored.id)) { toast.error(`${file.name} has no sound to use`); return }
      if (after.current) actions.setSimpleSoundMode(after.current)
      else if (mode === 'own') actions.setSimpleSoundMode('under')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not import ${file.name}`)
    } finally { after.current = null }
  }
  const everyMusic = (fn: (id: string) => void, gesture: boolean) => { music.forEach((c) => fn(c.id)); if (!gesture) actions.endGesture() }

  return (
    <section className="flex flex-col gap-2" aria-label="Sound">
      <div className="flex items-center gap-2 text-[13px] font-bold"><span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />Sound</div>
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Sound">
        {CHOICES.map((c) => (
          <button key={c.mode} type="button" aria-pressed={mode === c.mode} onClick={() => choose(c.mode)}
            className={cn('h-[44px] rounded-xl border px-1 text-[11.5px] font-semibold', mode === c.mode ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/80')}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2">
        <span className="text-[#2fae9b]">♪</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[12.5px] font-semibold">{song ? song.filename : 'No music yet'}</span>
          <span className="text-[11px] text-muted-foreground">
            {first ? `${formatSec(mediaLength(first))}${first.fadeOutSec ? ' · fades out at the end' : ''}` : 'Music plays under the clips, fitted to the video'}
          </span>
        </span>
        <Button variant="outline" size="sm" onClick={() => { after.current = null; input.current?.click() }}>{first ? 'Change' : 'Choose music'}</Button>
        <input ref={input} type="file" accept="audio/*" className="hidden" aria-label="Choose music"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); else after.current = null; e.target.value = '' }} />
      </div>
      <label htmlFor="music-level" className={cn('flex items-center gap-2.5 text-xs text-muted-foreground', !first && 'opacity-50')}>
        <span className="w-[74px]">Music level</span>
        <input id="music-level" type="range" min={0} max={100} step={5} value={Math.round((first?.volume ?? 0.5) * 100)} disabled={!first} className="flex-1 accent-[#f5811e]"
          onChange={(e) => everyMusic((id) => actions.setLevel(id, Math.max(0.01, Number(e.target.value) / 100), 'simple-music-level'), true)}
          onPointerUp={actions.endGesture} onKeyUp={actions.endGesture} />
        <span className="w-10 text-right font-mono text-foreground">{Math.round((first?.volume ?? 0.5) * 100)}%</span>
      </label>
      <div className="grid grid-cols-2 gap-1.5">
        <Switch label="Quieter when people talk" on={ducking}
          onChange={(on) => everyMusic((id) => {
            const d = music.find((c) => c.id === id)?.ducking
            actions.setDucking(id, on ? { ...(d ?? DUCK), on: true } : { ...(d ?? DUCK), on: false }, 'simple-duck')
          }, false)} />
        <Switch label="Even loudness" on={!!model.sound.loudness} onChange={(on) => actions.setProjectSound({ loudness: on ? 'online' : undefined })} />
      </div>
    </section>
  )
}
