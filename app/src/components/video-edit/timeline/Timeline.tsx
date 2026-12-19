'use client'

import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, Lock, LockOpen, Magnet, Mic, MousePointer2, Music, Scissors, Trash2, Type, Unlink, Volume2, VolumeX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MovieAsset, MovieClip, MovieTrack } from '@/types/movie'
import { clipLength } from '@/lib/video-edit/timeline'
import { shownLoudness } from '@/lib/video-edit/plan'
import { projectFromModel } from '../editor-state'
import { useEditorStore, useEditorStoreApi } from '../editor-store'
import { selectAssets, selectTracks, selectZoom } from '../editor-selectors'
import { useEditorActions } from '../editor-actions'
import { DND_ASSET, DND_GALLERY, importFile, importGalleryPath } from '../media'
import { SoundClipView, SoundShape, TitleClipView, VideoClipView, Waveform, dbLabel } from './ClipViews'
import TransitionPicker from './TransitionPicker'
import LevelMeter from './LevelMeter'
import { useRecorder } from '../useVoiceRecorder'
import { transitionLabel } from './transition-kinds'

const HEADER_W = 132
/** M asks the timeline for a sound file (the picker lives here, the key in useEditorKeyboard). */
export const ADD_MUSIC_EVENT = 'raccoon:video-edit:add-music'
const TICK_STEPS = [0.25, 0.5, 1, 2, 5, 10, 30, 60]
const ROLE: Record<string, { name: string; color: string; bg: string }> = {
  'clip-sound': { name: 'Clip sound', color: '#7d8a9b', bg: '#1b2028' },
  music: { name: 'Music', color: '#2fae9b', bg: '#10302c' },
  voice: { name: 'Voice', color: '#a88be0', bg: '#2a1f3d' },
}

const formatTake = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

function Key({ k }: { k: string }) {
  return <span className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">{k}</span>
}

/** The gapless timeline (board "Advanced", bottom): video on top, its sound below, every drag ripples. */
export default function Timeline({ projectId }: { projectId: string }) {
  const tracks = useEditorStore(selectTracks)
  const assets = useEditorStore(selectAssets)
  const zoom = useEditorStore(selectZoom)
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  const playhead = useEditorStore((s) => s.session.playheadSec)
  const selected = useEditorStore((s) => s.session.selectedClipIds)
  const tool = useEditorStore((s) => s.session.tool)
  const snapping = useEditorStore((s) => s.session.snapping)
  const showBeats = useEditorStore((s) => s.session.showBeats)
  const markIn = useEditorStore((s) => s.session.markIn)
  const markOut = useEditorStore((s) => s.session.markOut)
  const isPlaying = useEditorStore((s) => s.session.isPlaying)
  // The last export's loudness, only while the mix is still the one it measured (not after an edit or an undo).
  const model = useEditorStore((s) => s.editorModel)
  const measured = model.sound.measured ? shownLoudness(projectFromModel(model)) : undefined
  const actions = useEditorActions()
  const api = useEditorStoreApi()
  const scroller = useRef<HTMLDivElement>(null)
  const musicInput = useRef<HTMLInputElement>(null)
  const recorder = useRecorder()
  const taking = recorder.state === 'recording' || recorder.state === 'saving'
  // M (useEditorKeyboard) asks for a sound file through this event: the file picker lives here.
  useEffect(() => {
    const open = () => musicInput.current?.click()
    window.addEventListener(ADD_MUSIC_EVENT, open)
    return () => window.removeEventListener(ADD_MUSIC_EVENT, open)
  }, [])
  const addMusic = async (files: File[]) => {
    for (const file of files) {
      try {
        const asset = await importFile(projectId, file)
        actions.addAsset(asset)
        const stored = api.getState().editorModel.assets.find((a) => a.path === asset.path)
        if (!stored || !actions.addSound(stored.id, 'music', api.getState().session.playheadSec)) toast.error(`${file.name} has no sound to use`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Could not import ${file.name}`)
      }
    }
  }
  const [joint, setJoint] = useState<{ clipId: string; rect: DOMRect } | null>(null)

  const assetOf = (c: MovieClip) => assets.find((a) => a.id === c.assetId)
  const video = tracks.find((t) => t.kind === 'video')
  const vclips = video?.clips ?? []
  const soundTracks = tracks.filter((t) => t.kind === 'audio')
  const textTrack = tracks.find((t) => t.kind === 'text')
  const hasClipSoundTrack = soundTracks.some((t) => t.role === 'clip-sound')
  const end = Math.max(0, ...tracks.flatMap((t) => t.clips.map((c) => c.startSec + clipLength(c, fps))))
  const contentSec = Math.max(end + 10, 30)
  const width = contentSec * zoom
  const step = TICK_STEPS.find((s) => s * zoom >= 70) ?? 60
  const ticks: number[] = []
  for (let t = 0; t <= contentSec; t += step) ticks.push(Number(t.toFixed(3)))

  const laneSec = (e: React.MouseEvent<HTMLElement> | React.DragEvent<HTMLElement>) =>
    Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom)

  const onDrop = async (e: React.DragEvent<HTMLDivElement>, track: MovieTrack | null) => {
    e.preventDefault()
    const sec = laneSec(e)
    const assetData = e.dataTransfer.getData(DND_ASSET)
    try {
      const assetId = assetData
        ? (JSON.parse(assetData) as { assetId: string }).assetId
        : await importGalleryPath(projectId, (JSON.parse(e.dataTransfer.getData(DND_GALLERY)) as { path: string }).path, actions, api)
      // The clips' own sound row is no track: a sound file dropped there goes to Music.
      if (!track) {
        if (!actions.addSound(assetId, 'music', sec)) toast.error('Detach a clip’s sound first; this row shows it')
        return
      }
      if (!actions.insertAssetAt(assetId, track.id, sec)) toast.error('This can’t go on that track')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add this clip')
    }
  }
  const dropProps = (track: MovieTrack | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes(DND_ASSET) || e.dataTransfer.types.includes(DND_GALLERY)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
    },
    onDrop: (e: React.DragEvent<HTMLDivElement>) => void onDrop(e, track),
  })
  const clickLane = (e: React.MouseEvent<HTMLDivElement>) => { actions.setPlayhead(laneSec(e)); actions.selectClips([]) }
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    const at = (x: number) => actions.setPlayhead(Math.max(0, (x - el.getBoundingClientRect().left) / zoom))
    at(e.clientX)
    const move = (ev: PointerEvent) => at(ev.clientX)
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const fit = () => {
    const w = (scroller.current?.clientWidth ?? 1000) - HEADER_W - 40
    actions.setZoom(w / Math.max(1, end))
  }
  const selectedVideo = selected.find((id) => vclips.some((c) => c.id === id))

  /** A track's header: its id, its name and (board "Sound") what it does, e.g. "from the clips", "ducks". */
  const header = (track: MovieTrack | null, id: string, name: string, color: string, sub?: string) => (
    <div className="sticky left-0 z-20 flex shrink-0 items-center gap-1 border-r border-border bg-card px-2" style={{ width: HEADER_W }}>
      <span className="font-mono text-[10px] font-bold" style={{ color }}>{id}</span>
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-[11.5px] font-semibold text-foreground/85">{name}</span>
        {sub && <span className="truncate text-[9.5px] text-muted-foreground">{sub}</span>}
      </span>
      {track && (
        <>
          {track.kind === 'text' ? (
            // Main board: the Text track's first button hides its titles (a sound track's mutes it).
            <button type="button" aria-label={`${track.hidden ? 'Show' : 'Hide'} ${name} track`} aria-pressed={!!track.hidden}
              onClick={() => actions.setTrackFlag(track.id, 'hidden', !track.hidden)} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
              {track.hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          ) : (
            <button type="button" aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${name}`} aria-pressed={!!track.muted}
              onClick={() => actions.setTrackFlag(track.id, 'muted', !track.muted)} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
              {track.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
            </button>
          )}
          <button type="button" aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${name}`} aria-pressed={!!track.locked}
            onClick={() => actions.setTrackFlag(track.id, 'locked', !track.locked)} className={cn('rounded p-0.5 hover:text-foreground', track.locked ? 'text-primary' : 'text-muted-foreground')}>
            {track.locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
          </button>
        </>
      )}
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      <div role="toolbar" aria-label="Timeline tools" className="flex h-[42px] shrink-0 items-center gap-2 border-b border-border px-3">
        <div className="flex gap-0.5 rounded-lg border border-border bg-background p-0.5">
          <Button variant="ghost" size="icon-sm" aria-label="Select (V)" title="Select (V)" aria-pressed={tool === 'select'} onClick={() => actions.setTool('select')} className={cn(tool === 'select' && 'bg-primary/15 text-primary')}><MousePointer2 /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Blade (B)" title="Blade (B): click a clip to cut it there" aria-pressed={tool === 'blade'} onClick={() => actions.setTool('blade')} className={cn(tool === 'blade' && 'bg-primary/15 text-primary')}><Scissors /></Button>
        </div>
        <Button variant="outline" size="sm" title="Split the clip under the playhead" onClick={() => { if (!actions.split()) toast.info(actions.refusedByLock() ? 'A locked track is in the way: unlock it to split here' : 'Put the playhead inside a clip, away from a transition') }}>Split <Key k="S" /></Button>
        <Button variant="outline" size="sm" title="Delete and close the gap" disabled={selected.length === 0} onClick={actions.rippleDeleteSelection}><Trash2 data-icon="inline-start" />Ripple delete <Key k="⇧Del" /></Button>
        <Button variant="outline" size="sm" title="Put the clip's sound on its own track" disabled={!selectedVideo} onClick={() => selectedVideo && actions.detachSound(selectedVideo)}><Unlink data-icon="inline-start" />Detach sound <Key k="D" /></Button>
        <Button variant="outline" size="sm" title="Add a title at the playhead" onClick={() => { if (!actions.addTitle()) toast.info('Put the playhead over the video') }}><Type data-icon="inline-start" />Text <Key k="T" /></Button>
        <Button variant="outline" size="sm" title="Add a sound file at the playhead, on the Music track" onClick={() => musicInput.current?.click()}><Music data-icon="inline-start" />Music <Key k="M" /></Button>
        <input ref={musicInput} type="file" accept="audio/*" multiple className="hidden" aria-label="Add music"
          onChange={(e) => { void addMusic(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        {taking ? (
          <>
            <Button variant="outline" size="sm" disabled={recorder.state === 'saving'} onClick={recorder.stop} className="border-red-500/60 text-red-400" aria-label="Stop recording (R)">
              <span className="size-2 rounded-full bg-red-500" />{formatTake(recorder.seconds)} · {recorder.state === 'saving' ? 'Saving…' : 'Stop'} <Key k="R" />
            </Button>
            <span className="truncate text-[11px] text-muted-foreground">Headphones keep the video&apos;s sound out of the recording</span>
          </>
        ) : (
          <span title={recorder.blocked ?? 'Record from your microphone while the video plays'}>
            <Button variant="outline" size="sm" disabled={!!recorder.blocked || recorder.state === 'starting'} onClick={() => recorder.start()}>
              <Mic data-icon="inline-start" />Record voice <Key k="R" />
            </Button>
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" aria-pressed={showBeats} title="Show the music's beats; clips snap to them" onClick={actions.toggleBeats}
            className={cn(showBeats && 'border-primary/60 bg-primary/10 text-primary')}>Show beats</Button>
          <Button variant="outline" size="icon-sm" aria-label="Snapping" aria-pressed={snapping} onClick={actions.toggleSnapping} className={cn(snapping && 'border-primary/60 bg-primary/10 text-primary')}><Magnet /></Button>
          <label htmlFor="tl-zoom" className="text-[11.5px] text-muted-foreground">Zoom</label>
          <input id="tl-zoom" type="range" min={8} max={400} value={Math.round(zoom)} onChange={(e) => actions.setZoom(Number(e.target.value))} className="w-24 accent-[#f5811e]" />
          <Button variant="outline" size="sm" onClick={fit}>Fit</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={scroller} className="relative min-h-0 min-w-0 flex-1 overflow-auto">
          <div style={{ width: width + HEADER_W }} className="relative">
            <div className="sticky top-0 z-20 flex h-6 border-b border-border bg-background">
              <div className="sticky left-0 z-20 shrink-0 border-r border-border bg-card" style={{ width: HEADER_W }} />
              <div className="relative flex-1 cursor-pointer" aria-label="Ruler: click or drag to move the playhead" onPointerDown={scrub}>
                {markIn !== null && markOut !== null && markOut > markIn && (
                  <div className="absolute inset-y-0 bg-primary/15" style={{ left: markIn * zoom, width: (markOut - markIn) * zoom }} />
                )}
                {ticks.map((t) => (
                  <span key={t} className="absolute top-0 h-6 border-l border-border pl-1 font-mono text-[10px] leading-[22px] text-muted-foreground" style={{ left: t * zoom }}>
                    {t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : `${t}s`}
                  </span>
                ))}
              </div>
            </div>

            {/* Titles (Main board: T1 above V1) */}
            {textTrack && (
              <div className="flex h-[34px] border-b border-border/60">
                {header(textTrack, 'T1', 'Text', '#8fb0f0')}
                <div className={cn('relative flex-1', textTrack.hidden && 'opacity-40')} onClick={clickLane}>
                  {textTrack.clips.map((c) => (
                    <TitleClipView key={c.id} clip={c} zoom={zoom} selected={selected.includes(c.id)} locked={!!textTrack.locked} />
                  ))}
                </div>
              </div>
            )}

            {/* Video */}
            <div className="flex h-[66px] border-b border-border/60">
              {header(video ?? null, 'V1', 'Video', '#ffa64d')}
              <div className="relative flex-1" onClick={clickLane} {...dropProps(video ?? null)}>
                {vclips.map((c, i) => (
                  <VideoClipView key={c.id} clip={c} asset={assetOf(c)} zoom={zoom} selected={selected.includes(c.id)} locked={!!video?.locked}
                    left={i > 0 ? vclips[i - 1].id : null} right={i < vclips.length - 1 ? vclips[i + 1].id : null}
                    tIn={c.transitionIn?.durationSec ?? 0} tOut={vclips[i + 1]?.transitionIn?.durationSec ?? 0} />
                ))}
                {vclips.slice(1).map((c, k) => {
                  const t = c.transitionIn
                  const x = (c.startSec + (t?.durationSec ?? 0) / 2) * zoom
                  return (
                    // In the clip's lower half and small, so the edges above stay free to trim and roll.
                    <div key={`j-${c.id}`} className="absolute top-[40px] z-10" style={{ left: x - 8 }}>
                      <button type="button" onClick={(e) => { e.stopPropagation(); setJoint(joint?.clipId === c.id ? null : { clipId: c.id, rect: e.currentTarget.getBoundingClientRect() }) }}
                        aria-label={t ? `${transitionLabel(t.kind)}, ${t.durationSec} s: change` : 'Add a transition'} title={t ? `${transitionLabel(t.kind)} ${t.durationSec} s` : 'Add a transition'}
                        className={cn('flex size-4 items-center justify-center text-xs font-bold leading-none', t ? 'rotate-45 rounded-[3px] border border-foreground/80 bg-muted' : 'rounded-full border border-dashed border-muted-foreground bg-card text-foreground/80')}>
                        {!t && '+'}
                      </button>
                      {joint?.clipId === c.id && <TransitionPicker clip={c} prev={vclips[k]} anchor={joint.rect} onClose={() => setJoint(null)} />}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* The clips' own sound (shown under each clip) and any detached sound */}
            {!hasClipSoundTrack && (
              <div className="flex h-[46px] border-b border-border/60">
                {header(null, 'A1', 'Clip sound', '#c4ced9', 'from the clips')}
                <div className="relative flex-1" onClick={clickLane} {...dropProps(null)}>
                  <OwnSound clips={vclips} assetOf={assetOf} zoom={zoom} locked={!!video?.locked} />
                </div>
              </div>
            )}
            {soundTracks.map((t, i) => {
              const role = ROLE[t.role ?? 'music'] ?? ROLE.music
              return (
                <div key={t.id} className="flex h-[46px] border-b border-border/60">
                  {header(t, `A${i + 1}`, role.name, role.color, t.role === 'clip-sound' ? 'from the clips' : t.clips.some((c) => c.ducking?.on) ? 'ducks' : undefined)}
                  <div className={cn('relative flex-1', t.muted && 'opacity-50')} onClick={clickLane} {...dropProps(t)}>
                    {t.role === 'clip-sound' && <OwnSound clips={vclips} assetOf={assetOf} zoom={zoom} locked={!!video?.locked} />}
                    {t.clips.map((c) => (
                      <SoundClipView key={c.id} clip={c} asset={assetOf(c)} zoom={zoom} selected={selected.includes(c.id)} locked={!!t.locked} color={role.color} bg={role.bg} music={t.role === 'music'} />
                    ))}
                  </div>
                </div>
              )
            })}

            <div className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 bg-[#ff8a3d]" style={{ left: HEADER_W + playhead * zoom }} />
          </div>
        </div>
        <LevelMeter playing={isPlaying} measured={measured} />
      </div>
    </div>
  )
}

/**
 * The sound still attached to each video clip, drawn where it plays (it moves with its clip): its fades and volume
 * line edit the video clip, and each joint with a transition shows the crossfade the sound makes there.
 */
function OwnSound({ clips, assetOf, zoom, locked }: { clips: MovieClip[]; assetOf: (c: MovieClip) => MovieAsset | undefined; zoom: number; locked: boolean }) {
  const actions = useEditorActions()
  const selected = useEditorStore((s) => s.session.selectedClipIds)
  const fps = useEditorStore((s) => s.editorModel.settings.fps)
  return (
    <>
      {clips.map((c) => {
        const a = assetOf(c)
        if (!a || a.kind !== 'video' || !a.hasAudio || c.detached) return null
        const w = Math.max(2, clipLength(c, fps) * zoom - 2)
        return (
          <div key={`own-${c.id}`} aria-label={`${a.filename} · its own sound`}
            className={cn('absolute top-1 bottom-1 overflow-hidden rounded-md border border-border bg-[#1b2028]', c.muted && 'opacity-40', selected.includes(c.id) && 'border-[#f5811e]')}
            style={{ left: c.startSec * zoom + 1, width: w }}
            onClick={(e) => { e.stopPropagation(); actions.selectClips([c.id]) }}>
            <Waveform asset={a} clip={c} height={36} color="#7d8a9b" />
            <span className="pointer-events-none absolute left-4 top-0.5 truncate text-[10px] font-bold text-[#c4ced9]">
              {a.filename.replace(/\.[^.]+$/, '')} · its own sound · {c.muted ? 'muted' : dbLabel(c.volume)}
            </span>
            <SoundShape clip={c} width={w} height={36} locked={locked} />
          </div>
        )
      })}
      {clips.map((c) => c.transitionIn && (
        <div key={`x-${c.id}`} aria-label="Crossfade over the cut" className="pointer-events-none absolute top-1 bottom-1 z-10"
          style={{
            left: c.startSec * zoom, width: c.transitionIn.durationSec * zoom,
            background: 'linear-gradient(to bottom right, transparent 48%, rgba(255,210,122,0.8) 50%, transparent 52%), linear-gradient(to top right, transparent 48%, rgba(255,210,122,0.8) 50%, transparent 52%)',
          }} />
      ))}
    </>
  )
}
