'use client'

import { useEffect, useState } from 'react'
import { Scissors } from 'lucide-react'
import SimpleAdvancedSwitch from '@/components/SimpleAdvancedSwitch'
import { GuideChip } from '@/components/GuideLink'
import { Button } from '@/components/ui/button'
import { useVideoForm } from './video-form-context'
import { GenerateButton, GroupHeader, ModelSwitch, RenderPanel, RenderSummary, SectionLabel, SeedField } from './VideoFormPanels'
import { EditClipField, EditFollowRow, EditJoinsRow, EditPicturesRow, EditWhereRow, FirstFrameField, FollowFrameOptions, NewSoundFields, SwapPersonWords, TaskPictureField } from './EditVideoPanels'
import { SwapFaceFields } from './EditVideoSwapPanel'
import VideoEditTaskGrid from './VideoEditTaskGrid'
import PromptReview from './PromptReview'
import VideoPromptHelperDialog, { VideoPromptHelperButton } from './VideoPromptHelper'
import ToolDownload from './ToolDownload'
import { H3_EDIT, H3_EDIT_FFP_LORA, type H3EditKind } from '@/lib/workflows/minimax-h3'
import { MINIMAX_H3_ASSETS } from '@/lib/models/minimax-h3-assets'
import type { StarterFile } from '@/lib/models/starter'
import { TESTED_CHECKPOINTS, looseRefuses, usesViggle, videoTaskClipProblem, type VideoEditTask } from '@/lib/workflows/video-edit-tasks'
import { MAX_VERSIONS, versionSeeds } from '@/lib/generation/edit-versions'
import { hasPicturesRow } from '@/lib/video/edit-video-block'

/** Each edit LoRA as a download in place; module-level, so ToolDownload sees one stable file. */
const fileOf = (name: string): StarterFile | null => {
  const a = MINIMAX_H3_ASSETS.find((x) => x.name === name)
  return a?.url ? { name: a.name, folder: a.folder, url: a.url, sizeMb: a.sizeMb } : null
}
const EDIT_FILES: Record<H3EditKind, StarterFile | null> = {
  vfx: fileOf(H3_EDIT.vfx.lora), style: fileOf(H3_EDIT.style.lora), head: fileOf(H3_EDIT.head.lora), person: fileOf(H3_EDIT.person.lora),
}
/** Follow an edited frame's own file (the vfx edit LoRA's first-frame version). */
const FFP_FILE = fileOf(H3_EDIT_FFP_LORA)
const KIND_NAME: Record<H3EditKind, string> = { vfx: 'the edit file', style: 'the Restyle file', head: 'the Swap head file', person: 'the Swap person file' }
/** The group each file's download stands under: the first whose tasks need it. */
const KIND_GROUP: Record<H3EditKind, VideoEditTask['group']> = { vfx: 'person', head: 'person', person: 'person', style: 'scene' }
/** Measured in the part 3 round on PRISM only (spec 2026-11-30); the other tasks on PRISM and 10Eros Max. */
const PRISM_ONLY: VideoEditTask['id'][] = ['swap-person', 'new-sound']
const CONSENT = 'Only swap in a person who has agreed to it.'

/**
 * Edit Video's panel (spec 2026-11-28, Part 1): Model, Clip, What to do, What to
 * change, the task's picture, Advanced's options, and the pinned footer with
 * Versions. Simple shows the first five and the footer.
 */
export default function EditVideoForm() {
  const { params, set, simple, task, pickTask, editReady, setEditReady, cutting, cutRange, cutFrames, handleGenerate, editBlock, isGenerating, hasActiveJob } = useVideoForm()
  const [helperOpen, setHelperOpen] = useState(false)
  // Ctrl Enter (Cmd on a Mac) generates from anywhere on the page, the words box included; never over a dialog.
  const canGenerate = !editBlock && !isGenerating && !cutting && (!hasActiveJob || task.tool === 'cut')
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !canGenerate) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      e.preventDefault()
      void handleGenerate()
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [canGenerate, handleGenerate])
  const loose = !simple && params.editFollow === 'loose'
  const viggle = !simple && usesViggle(params)
  const clip = params.editSourceFrames && params.editSourceWidth && params.editSourceHeight
    ? { frames: params.editSourceFrames, fps: params.editSourceFps, width: params.editSourceWidth, height: params.editSourceHeight }
    : null
  const checkpoint = params.h3Checkpoint ?? 'base'

  const reasonFor = (t: VideoEditTask): string | null => {
    if (loose && looseRefuses(t)) return 'Exactly only'
    const offer = t.offers[checkpoint]
    if (!t.tool && offer !== true) return offer
    const fit = clip ? videoTaskClipProblem(t, clip) : null
    if (fit) return fit
    // Loosely needs no edit file at all. Follow an edited frame loads its own file (Viggle's when that engine is picked).
    if (t.firstFrame && !loose) return !editReady.ffp && !viggle ? 'Needs the first-frame file: download it below' : null
    if (t.kind && !loose && !editReady[t.kind]) return `Needs ${KIND_NAME[t.kind]}: download it below`
    return null
  }
  const downloads = (group: VideoEditTask['group']) =>
    (['vfx', 'head', 'person', 'style'] as const).filter((k) => KIND_GROUP[k] === group && !editReady[k] && EDIT_FILES[k]).map((k) => (
      <ToolDownload
        key={k}
        file={EDIT_FILES[k]!}
        name={KIND_NAME[k].replace(/^the /, '')}
        why={k === 'vfx' ? 'Change something, Outfit, the Scene tasks and Remove need the edit file:' : k === 'head' ? 'Swap head needs its file:' : k === 'person' ? 'Swap person needs its file:' : 'Restyle needs its file:'}
        onReady={() => setEditReady((r) => ({ ...r, [k]: true }))}
      />
    ))
  const swapping = task.id === 'swap-head' || task.id === 'swap-face' || task.id === 'swap-person'
  // The Face swap box under the model (spec 2026-12-02) is the swap-face task: no H3, so no task grid.
  const faceSwap = task.id === 'swap-face'
  const versions = Math.min(MAX_VERSIONS, Math.max(1, params.versions ?? 1))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/25">
          <Scissors className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight leading-none">Edit video</h2>
          <p className="text-xs text-muted-foreground mt-1">{faceSwap ? 'Face swap' : 'MiniMax H3'}</p>
        </div>
        <GuideChip slug="edit-video" className="ml-auto" />
        <SimpleAdvancedSwitch />
      </div>

      <ModelSwitch
        h3Only
        faceSwap={{ selected: faceSwap, onSelect: () => pickTask('swap-face'), onLeave: () => pickTask('change') }}
      />

      <EditClipField />

      {!faceSwap && <div className="space-y-2">
        <SectionLabel>What to do</SectionLabel>
        <VideoEditTaskGrid
          task={task.id}
          onPick={pickTask}
          reasonFor={reasonFor}
          notes={{
            person: (
              <>
                {swapping && <p className="text-xs text-muted-foreground">{CONSENT}</p>}
                {downloads('person')}
                {!editReady.ffp && FFP_FILE && (
                  <ToolDownload
                    file={FFP_FILE}
                    name="the first-frame file"
                    why="Follow an edited frame needs its file:"
                    onReady={() => setEditReady((r) => ({ ...r, ffp: true }))}
                  />
                )}
              </>
            ),
            scene: <>{downloads('scene')}</>,
          }}
        />
        {PRISM_ONLY.includes(task.id) ? checkpoint !== 'prism' && (
          <p className="text-[11px] text-muted-foreground">{task.label} was tested on PRISM.</p>
        ) : !TESTED_CHECKPOINTS.includes(checkpoint) && (
          <p className="text-[11px] text-muted-foreground">Tasks were tested on PRISM and 10Eros Max.</p>
        )}
      </div>}

      {!task.tool && !task.sound && <EditWhereRow />}

      {task.sound ? (
        <NewSoundFields />
      ) : task.kind === 'person' ? (
        <SwapPersonWords />
      ) : task.id === 'swap-face' ? (
        <>
          <p className="text-xs text-muted-foreground">{CONSENT}</p>
          <SwapFaceFields />
        </>
      ) : task.words === 'none' ? (
        <div className="space-y-1">
          <GroupHeader>{task.label}</GroupHeader>
          <p className="text-xs text-muted-foreground">{task.hint}</p>
          {task.id === 'cut' && (
            <p className="text-xs text-muted-foreground" role="status">
              {cutRange && cutFrames
                ? `The part from ${cutRange.startSec.toFixed(1)} s, ${(cutFrames / 24).toFixed(1)} s long.`
                : 'Drag the two handles under the clip to the part you want to keep.'}
            </p>
          )}
        </div>
      ) : (
        <>
          {/* The writer writes a whole instruction, so it is offered where the words are the instruction. */}
          {task.id === 'change' && (
            <div className="flex justify-end">
              <VideoPromptHelperButton onOpen={() => setHelperOpen(true)} />
            </div>
          )}
          <VideoPromptHelperDialog open={helperOpen} onClose={() => setHelperOpen(false)} />
          {task.firstFrame && <FirstFrameField />}
          <PromptReview
            prompt={params.prompt}
            onPromptChange={(v) => set('prompt', v)}
            label={task.kind === 'head' ? 'New face' : task.firstFrame ? 'What changed' : task.words === 'optional' ? 'Words (optional)' : 'What to change'}
            placeholder={task.placeholder}
          />
          {task.firstFrame && <FollowFrameOptions />}
        </>
      )}

      {/* Advanced keeps today's pictures block (roles, descriptions, the face swap) where the words decide
          what a picture is for, and for the head swap's describer; Follow an edited frame keeps it on Standard
          (Viggle renders the frame alone); every other task takes one picture. */}
      {!simple && hasPicturesRow(params, task) ? <EditPicturesRow /> : <TaskPictureField />}

      {!simple && !task.tool && (
        <>
          {!task.sound && <EditFollowRow />}
          {!task.sound && <EditJoinsRow />}
          <GroupHeader>Render</GroupHeader>
          {/* New sound is a plain pass whose picture is the original: the finishing switches would do nothing. */}
          <RenderPanel seed={false} finish={!task.sound} />
        </>
      )}

      {/* Pinned to the bottom of the scroll container, as on Generate Video (no bottom padding on the scroller). */}
      <div className="sticky bottom-0 -mx-5 space-y-2 border-t border-border bg-card/95 px-5 pb-5 pt-3 backdrop-blur">
        {!task.tool && (
          <div className="flex items-center gap-2" role="group" aria-label="Versions">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" title="Versions of this edit to pick from">Versions</span>
            <div className="flex gap-1">
              {versionSeeds(1, MAX_VERSIONS).map((n) => (
                <Button
                  key={n}
                  variant={versions === n ? 'default' : 'outline'}
                  className="h-8 w-8 p-0 text-xs font-semibold"
                  aria-pressed={versions === n}
                  aria-label={`${n} version${n > 1 ? 's' : ''}`}
                  onClick={() => set('versions', n)}
                >
                  {n}
                </Button>
              ))}
            </div>
          </div>
        )}
        {!simple && !task.tool && <SeedField />}
        {!task.tool && <RenderSummary />}
        <GenerateButton />
        {cutting && <p className="text-[11px] text-muted-foreground" role="status">Cutting…</p>}
      </div>
    </div>
  )
}
