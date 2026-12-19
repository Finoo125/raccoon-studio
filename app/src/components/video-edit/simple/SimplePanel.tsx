'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Download, Film } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import SimpleAdvancedSwitch from '@/components/SimpleAdvancedSwitch'
import { MediaControls } from '@/components/MediaBar'
import { cn } from '@/lib/utils'
import type { ClipGrade, ProjectShape, Transition } from '@/types/movie'
import { LookStrip } from '@/components/photo-edit/FilterStrip'
import { defaultGrade } from '@/lib/video-edit/grade'
import { buildPlan } from '@/lib/video-edit/plan'
import { commonTransition } from '@/lib/video-edit/advanced-only'
import { startTitle } from '@/lib/video-edit/timeline'
import { useEditorGetState, useEditorStore } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { assetThumbUrl } from '../media'
import { UNREACHABLE, fromUserLook, useBitmap } from '../colour/LookSection'
import SoundChoices from './SoundChoices'
import ToolDownload from '@/components/generation/ToolDownload'
import { SAM3_FILE } from '@/lib/workflows/edit-select'

const BETWEEN: { label: string; t: Transition | null; swatch: string }[] = [
  { label: 'Straight cut', t: null, swatch: 'linear-gradient(90deg, #5d6876 50%, #aab6c4 50%)' },
  { label: 'Crossfade', t: { kind: 'fade', durationSec: 0.5 }, swatch: 'linear-gradient(90deg, #5d6876, #ffa64d)' },
  { label: 'Through black', t: { kind: 'fadeblack', durationSec: 0.5 }, swatch: 'linear-gradient(90deg, #5d6876, #000000, #aab6c4)' },
  { label: 'Slide', t: { kind: 'slideleft', durationSec: 0.5 }, swatch: 'linear-gradient(90deg, #5d6876 45%, #aab6c4 55%)' },
]
const SHAPES: { shape: ProjectShape; label: string; w: number; h: number }[] = [
  { shape: '16:9', label: '16:9 · YouTube', w: 24, h: 13.5 }, { shape: '9:16', label: '9:16 · Reels', w: 10, h: 18 }, { shape: '1:1', label: '1:1', w: 15, h: 15 },
  { shape: '4:5', label: '4:5 · Portrait', w: 14.4, h: 18 },
]

function Title({ children, aside }: { children: React.ReactNode; aside?: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px] font-bold">
      <span className="h-3.5 w-[3px] rounded-sm bg-[#f5811e]" />{children}
      {aside && <span className="ml-auto text-[11.5px] font-medium text-muted-foreground">{aside}</span>}
    </div>
  )
}

/** Simple mode's few big choices (board "Simple", left panel). They write the same project Advanced edits. */
export default function SimplePanel({ onMake }: { onMake: () => void }) {
  const model = useEditorStore((s) => s.editorModel)
  const actions = useEditorActions()
  // Simple's shape fills clips of another shape and follows their faces (SAM 3.1, one clip at a time). Without SAM 3.1
  // they stay centred fills waiting for their faces, and the download is offered once; then their faces are found.
  const [needsSam, setNeedsSam] = useState<string[] | null>(null)
  const findAll = async (ids: string[]) => {
    for (const [k, id] of ids.entries()) {
      if ((await actions.findFace(id))?.missing === 'sam') { setNeedsSam(ids.slice(k)); return }
    }
  }
  const changeShape = async (shape: ProjectShape) => findAll(actions.setShapeSimple(shape))
  const project = projectFromModel(model)
  const common = commonTransition(project)
  const plan = buildPlan(project)
  const clips = project.tracks.find((t) => t.kind === 'video')?.clips.length ?? 0
  const startWords = startTitle(project)?.title?.text ?? ''

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] pt-4">
        <MediaControls current="video" compact />
        <div className="flex items-center gap-2.5">
          <Button variant="outline" size="icon" nativeButton={false} render={<Link href="/video-editing" />} aria-label="All projects"><ArrowLeft /></Button>
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary"><Film className="size-[18px]" /></span>
          <div className="min-w-0">
            <div className="truncate font-heading text-[21px] font-bold italic leading-none">VIDEO EDITING</div>
            <div className="mt-1 truncate text-xs text-muted-foreground">{model.name}: put clips together</div>
          </div>
          <SimpleAdvancedSwitch className="ml-auto" />
        </div>

        <section className="flex flex-col gap-2">
          <Title aside="click a joint below to change just one">Between clips</Title>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Between clips">
            {BETWEEN.map((b) => {
              const on = (b.t?.kind ?? null) === (common?.kind ?? null)
              return (
                <button key={b.label} type="button" aria-pressed={on} onClick={() => actions.setTransitionEverywhere(b.t)}
                  className={cn('flex h-[52px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[11.5px] font-semibold', on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/80')}>
                  <span className="h-3 w-[26px] rounded-sm" style={{ background: b.swatch }} />{b.label}
                </button>
              )
            })}
          </div>
        </section>

        <SoundChoices />

        <LookOnEveryClip />

        <section className="flex flex-col gap-2">
          <Title>Shape</Title>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Shape">
            {SHAPES.map((s) => {
              const on = model.settings.shape === s.shape
              return (
                <button key={s.shape} type="button" aria-pressed={on} onClick={() => void changeShape(s.shape)}
                  className={cn('flex h-[50px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[11.5px] font-semibold', on ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card text-foreground/80')}>
                  <span className="rounded-[2px] border-[1.5px] border-current" style={{ width: s.w, height: s.h }} />{s.label}
                </button>
              )
            })}
          </div>
          <p className="text-[11.5px] text-muted-foreground">A clip of another shape is filled and kept centred on the face.</p>
          {needsSam && <ToolDownload file={SAM3_FILE} name="SAM 3.1" why="Keeping faces in view needs SAM 3.1:" onReady={() => { setNeedsSam(null); void findAll(needsSam) }} />}
        </section>

        <section className="flex flex-col gap-2">
          <Title>Title at the start</Title>
          <input id="title-text" type="text" aria-label="Title at the start" value={startWords} placeholder="No title"
            onChange={(e) => actions.setStartTitle(e.target.value)} onBlur={actions.endGesture}
            className="h-10 rounded-xl border border-border bg-card px-3 text-sm" />
        </section>
      </div>

      <div className="flex shrink-0 flex-col gap-2.5 border-t border-border px-[18px] pb-4 pt-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="rounded-md border border-border px-2 py-0.5">{clips} clip{clips === 1 ? '' : 's'}</span>
          <span className="rounded-md border border-border px-2 py-0.5 font-mono">{(plan.durationFrames / plan.fps).toFixed(1)} s</span>
          <span className="ml-auto">Saves to the Gallery</span>
        </div>
        <Button size="lg" className="h-12 text-[15px] font-extrabold" disabled={clips === 0} onClick={onMake}>
          <Download data-icon="inline-start" />Make the video
        </Button>
      </div>
    </div>
  )
}

/**
 * Board "Simple": one look for every video clip (each keeps its other settings), its strength, and Match the clips'
 * colours against clip 1 (the colour-match route; off takes every match away).
 */
function LookOnEveryClip() {
  const model = useEditorStore((s) => s.editorModel)
  const getState = useEditorGetState()
  const actions = useEditorActions()
  const [matching, setMatching] = useState(false)
  /** The running match: Stop, or leaving the panel, ends it (the server stops its ffmpegs too). */
  const matchRun = useRef<AbortController | null>(null)
  useEffect(() => () => matchRun.current?.abort(), [])
  const clips = model.tracks.find((t) => t.kind === 'video')?.clips ?? []
  const first = clips[0]
  const asset = first && model.assets.find((a) => a.id === first.assetId)
  const source = useBitmap(asset && !asset.offline ? assetThumbUrl(asset) : null)
  const ids = clips.map((c) => c.id)
  const look = (first?.grade ?? defaultGrade()).look
  const same = clips.every((c) => (c.grade ?? defaultGrade()).look.id === look.id)
  const matched = clips.slice(1).some((c) => c.grade?.match)
  const setAll = (fn: (g: ClipGrade) => ClipGrade, gesture?: string) => actions.setGrade(ids, fn, gesture)

  const match = async (on: boolean) => {
    if (!on) { setAll(({ match: _m, ...g }) => g); return } // eslint-disable-line @typescript-eslint/no-unused-vars
    setMatching(true)
    const run = (matchRun.current = new AbortController())
    try {
      const st = getState().editorModel
      const res = await fetch(`/api/movies/${st.projectId}/match`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: run.signal,
        body: JSON.stringify({ project: projectFromModel(st), referenceClipId: ids[0], clipIds: ids.slice(1) }),
      }).catch(() => null)
      if (run.signal.aborted) return
      if (!res) { toast.error(UNREACHABLE); return }
      const data = (await res.json().catch(() => ({}))) as { matches?: Record<string, ClipGrade['match']>; error?: string }
      if (!res.ok || !data.matches) { toast.error(data.error ?? 'The colours could not be matched'); return }
      // One undo step for all of them.
      for (const [id, m] of Object.entries(data.matches)) if (m) actions.setGrade([id], (g) => ({ ...g, match: m }), 'simple-match')
      actions.endGesture()
    } finally { if (matchRun.current === run) { matchRun.current = null; setMatching(false) } }
  }

  return (
    <section className="flex flex-col gap-2" aria-label="Look on every clip">
      <Title aside="on every clip">Look</Title>
      <LookStrip source={source} selectedId={same ? look.id : 'mixed' /* clips differ: no tile lit */} intensity={look.intensity}
        onSelect={(id) => setAll((g) => ({ ...g, look: { id, intensity: 1 } }))}
        onIntensity={(v) => setAll((g) => ({ ...g, look: { ...g.look, intensity: v } }), 'simple-look-strength')}
        onApplyUser={(p) => setAll((g) => fromUserLook(g, p))}
        onEnd={actions.endGesture} columns={5} />
      <label className={cn('flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2', clips.length < 2 && 'opacity-50')}>
        <input type="checkbox" role="switch" className="size-4 accent-[#f5811e]" checked={matched} disabled={clips.length < 2 || matching}
          onChange={(e) => void match(e.target.checked)} />
        <span className="flex min-w-0 flex-col">
          <span className="text-[12.5px] font-semibold">Match the clips&apos; colours</span>
          <span className="text-[11px] text-muted-foreground">{matching ? 'Matching…' : 'Evens out colour and brightness against clip 1'}</span>
        </span>
        {matching && <Button size="sm" variant="ghost" className="ml-auto" onClick={(e) => { e.preventDefault(); matchRun.current?.abort() }}>Stop</Button>}
      </label>
    </section>
  )
}
