'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { inputViewUrl } from '@/lib/generation/upload'
import { useVideoForm } from './video-form-context'
import { useVideoFaceSwap } from '@/lib/generation/useVideoFaceSwap'
import { useDescribePicture, useDescriberAvailability } from '@/lib/generation/useDescribePicture'
import { clearAutoDescription, pickDescriber, takeDescription } from '@/lib/video/describe'
import { Input } from '@/components/ui/input'
import PromptReview from './PromptReview'
import { H3_REF_ROLES, h3EditPlan, h3EditPictures, h3EditKind, H3_EDIT_PICTURE_MAX, orderedRefImages } from '@/lib/workflows/minimax-h3'
import { editSourceRef, editBlockReason, editRenderSeconds, withEditKindChange, withEditEngine } from '@/lib/video/edit-source'
import { EDIT_JOIN_OVERLAP } from '@/lib/workflows/h3-edit-chunks'
import { FieldLabel, RefFileInput, SourceImageInput, ToggleRow } from './VideoFormPanels'
import { useEditVideoMarks } from '@/lib/generation/edit-video-marks-store'
import { useEditMask } from '@/lib/generation/edit-mask-store'
import ToolDownload from './ToolDownload'
import { MINIMAX_H3_ASSETS } from '@/lib/models/minimax-h3-assets'
import type { StarterFile } from '@/lib/models/starter'
import { matchColourOn, VIGGLE_LORA, viggleCardProblem, viggleClipProblem } from '@/lib/workflows/h3-follow-frame'
import { usesViggle } from '@/lib/workflows/video-edit-tasks'
import { faceCheckedNone, faceCheckPending } from '@/lib/video/edit-video-block'

/** Marked area holds the rest of the clip to the source, so it renders Exactly and with no edited first frame. */
const markedArea = (p: { editWhere?: 'whole' | 'area' }, where: 'whole' | 'either' | 'area') => where !== 'whole' && p.editWhere === 'area'

/** Where (spec 2026-11-29): the whole clip, or only the area marked on it. Both modes, as on Edit Image. */
export function EditWhereRow() {
  const { params, set, task } = useVideoForm()
  // A frame being marked counts as soon as it has a stroke (its key comes when it is left), as Generate counts it.
  const hasKey = useEditVideoMarks((s) => s.keys.length > 0)
  const layerMarked = useEditMask((s) => s.marked)
  const hasMark = hasKey || layerMarked
  const fixed = task.where !== 'either'
  const where = fixed ? (task.where === 'area' ? 'area' : 'whole') : params.editWhere === 'area' ? 'area' : 'whole'
  return (
    <div className="space-y-1.5">
      <FieldLabel>Where</FieldLabel>
      <div className="grid grid-cols-2 gap-2">
        {(['whole', 'area'] as const).map((w) => (
          <Button
            key={w}
            variant={where === w ? 'default' : 'outline'}
            className="h-9 gap-1.5 text-xs"
            disabled={fixed}
            aria-pressed={where === w}
            onClick={() => {
              set('editWhere', w)
              // Picking Marked area with nothing marked opens mark mode on the clip, as a mark tool does.
              if (w === 'area' && !hasMark) useEditVideoMarks.getState().set({ markAsk: true })
            }}
          >
            {w === 'whole' ? 'Whole clip' : 'Marked area'}
            {w === 'area' && hasMark && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-label="marked" />}
          </Button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {fixed
          ? `${task.label} changes the whole clip.`
          : where === 'area'
            ? 'Only the marked area is made anew; the rest of the clip stays as it is. Mark it on the clip with the tools above it, then press Follow it.'
            : 'The whole clip is made anew, as asked. Mark an area on the clip to change only that.'}
      </p>
    </div>
  )
}

/**
 * Edit Video's panel pieces (spec 2026-11-28): the clip and its facts, Follow the
 * original, the edited first frame, Joins, and the pictures. They were one block
 * (the Edit mode of Generate Video) until Edit got its own page; the task grid
 * replaced the old "Edit" kind row.
 */

/** The clip to edit. Read (size, length, sound, frame rate) whenever one arrives without its facts. */
export function EditClipField() {
  const { params, setParams, clipError, setClipError, task, renderParams } = useVideoForm()
  const source = params.editSource
  const probed = !!params.editSourceFrames

  // An upload here, a clip from the Gallery or Recent, a History step: each arrives without its facts.
  useEffect(() => {
    if (!source || probed || clipError) return
    let alive = true
    fetch('/api/video/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editSourceRef(source)),
    })
      .then(async (r) => {
        const j = await r.json()
        // 404 = the file is not on disk any more; every other failure is worth another try.
        if (r.status === 404) throw Object.assign(new Error('gone'), { gone: true })
        if (!r.ok) throw new Error(j.error ?? r.statusText)
        return j as { width: number; height: number; frames: number; hasAudio: boolean; fps?: number }
      })
      .then((f) => {
        if (!alive) return
        setParams((p) => p.editSource === source
          ? { ...p, editSourceWidth: f.width, editSourceHeight: f.height, editSourceFrames: f.frames, editSourceHasAudio: f.hasAudio, editSourceFps: f.fps }
          : p)
      })
      .catch((e) => {
        if (!alive) return
        // Stops the retries and says why the clip cannot be used: gone (a History step whose file was deleted),
        // or what went wrong reading it, with Try again under the clip.
        const message = e instanceof Error ? e.message : String(e)
        setClipError(source, message)
        if (!(e as { gone?: boolean }).gone) toast.error(`Could not read the clip: ${message}`)
      })
    return () => { alive = false }
  }, [source, probed, clipError, setParams, setClipError])

  // The clip's own problem (still reading, gone, too long); what the task needs shows on Generate.
  const note = source ? editBlockReason(params, clipError) : null
  // Recomputed every render, never stored: it follows the size and the join, as rendered (a marked area renders Exactly).
  const parts = h3EditPlan(renderParams)?.length ?? 1
  const seconds = params.editSourceFrames ? params.editSourceFrames / 24 : 0
  const renders = editRenderSeconds(renderParams)

  return (
    <div className="space-y-1.5">
      <FieldLabel>Clip to edit</FieldLabel>
      <RefFileInput
        accept="video/*"
        label="Pick a clip"
        value={source ? editSourceRef(source).filename : undefined}
        onChange={(f) => setParams((p) => ({
          ...p, editSource: f, editSourceWidth: undefined, editSourceHeight: undefined,
          editSourceFrames: undefined, editSourceHasAudio: undefined, editSourceFps: undefined,
          // A first frame belongs to the clip it was cut from.
          editFirstFrame: undefined,
        }))}
      />
      {source && probed && (
        <p className="text-[11px] text-muted-foreground">
          {params.editSourceWidth}×{params.editSourceHeight}, {seconds.toFixed(1)} s
          {params.editSourceHasAudio ? ' — its sound is kept' : ' — no sound'}
          {!task.tool && !params.editSourceHasAudio && ', H3 makes a soundtrack'}
          {!task.tool && parts > 1 && ` · renders in ${parts} parts, joined automatically`}
          {!task.tool && renders !== null && seconds - renders > 0.05 && ` · renders ${renders.toFixed(1)} s`}
        </p>
      )}
      {note && <p className={`text-[11px] ${clipError ? 'text-destructive' : 'text-muted-foreground'}`}>{note}</p>}
      {source && clipError && clipError !== 'gone' && (
        <Button variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setClipError(source, null)}>Try again</Button>
      )}
    </div>
  )
}

/** Follow the original: Exactly keeps the take, Loosely performs it again (Change something only). */
export function EditFollowRow() {
  const { params, setParams, task } = useVideoForm()
  const marked = markedArea(params, task.where)
  const loose = !marked && params.editFollow === 'loose'
  return (
    <div className="space-y-1.5">
      <FieldLabel>Follow the original</FieldLabel>
      <div className="grid grid-cols-2 gap-2">
        {(['exact', 'loose'] as const).map((f) => (
          <Button
            key={f}
            variant={(loose ? 'loose' : 'exact') === f ? 'default' : 'outline'}
            className="h-9 text-xs"
            disabled={marked}
            onClick={() => setParams((p) => withEditKindChange(p, { editFollow: f }))}
          >
            {f === 'exact' ? 'Exactly' : 'Loosely'}
          </Button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {marked ? 'Marked area keeps the rest of the clip, so it follows it exactly' : loose
          ? 'Re-performs the clip from its motion — faster, can change a person’s build, follows poses and framing more loosely. “Change something” only; works best with Describe pictures on.'
          : 'Keeps the take: same motion, framing and timing, only what you ask for changes.'}
      </p>
    </div>
  )
}

/** Viggle Remake's file as a download in place; module-level, so ToolDownload sees one stable file. */
const VIGGLE_FILE: StarterFile | null = (() => {
  const a = MINIMAX_H3_ASSETS.find((x) => x.name === VIGGLE_LORA)
  return a?.url ? { name: a.name, folder: a.folder, url: a.url, sizeMb: a.sizeMb } : null
})()

/**
 * Follow an edited frame's picture (spec 2026-11-30 part 3): the clip's first frame, already edited. It arrives from
 * Edit Image's "Use in Edit Video", or is dropped here.
 */
export function FirstFrameField() {
  const { params, setParams } = useVideoForm()
  return (
    <div className="space-y-1.5">
      <FieldLabel>First frame</FieldLabel>
      <SourceImageInput
        compact
        value={params.editFirstFrame}
        previewUrl={params.editFirstFrame ? inputViewUrl(params.editFirstFrame) : undefined}
        onChange={(f) => setParams((p) => ({ ...p, editFirstFrame: f }))}
        onB64={() => {}}
        onDims={() => {}}
        hint="The clip’s first frame, already edited: use Edit the first frame on the canvas, or drop a picture."
      />
    </div>
  )
}

/**
 * Follow an edited frame's engine and colour match, Advanced only (Simple renders Standard with the match). Standard |
 * Viggle: Viggle greys on a card or a clip it cannot take, and offers its file in place when picked without it.
 */
export function FollowFrameOptions() {
  const { params, setParams, simple, editReady, setEditReady, vramGb } = useVideoForm()
  if (simple) return null
  const viggle = usesViggle(params)
  const viggleWhy = viggleCardProblem(vramGb) ?? (params.editSourceFrames ? viggleClipProblem(params.editSourceFrames) : null)
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <FieldLabel>Engine</FieldLabel>
        <div className="grid grid-cols-2 gap-2">
          {(['standard', 'viggle'] as const).map((e) => (
            <Button
              key={e}
              variant={(viggle ? 'viggle' : 'standard') === e ? 'default' : 'outline'}
              className="h-9 text-xs"
              aria-pressed={(viggle ? 'viggle' : 'standard') === e}
              disabled={e === 'viggle' && !viggle && !!viggleWhy}
              title={e === 'viggle' ? viggleWhy ?? 'Viggle Remake: holds the edited colour by itself' : 'The edit file, with the colour match'}
              onClick={() => setParams((p) => withEditEngine(p, e))}
            >
              {e === 'standard' ? 'Standard' : 'Viggle'}
            </Button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {viggle
            ? 'Viggle Remake holds the edited colour by itself. Up to 14 s, on 24 GB cards.'
            : viggleWhy ? `Viggle: ${viggleWhy}.` : 'Carries the edited frame through the clip, in parts when it is long.'}
        </p>
        {viggle && !editReady.viggle && VIGGLE_FILE && (
          <ToolDownload file={VIGGLE_FILE} name="Viggle" why="Viggle needs its file:" onReady={() => setEditReady((r) => ({ ...r, viggle: true }))} />
        )}
      </div>
      {!viggle && (
        <div className="space-y-1.5">
          <ToggleRow
            label="Match the edited colours"
            on={matchColourOn(params)}
            title="Brings what changed back to the edited frame's colour in every frame"
            // A job from before the task (Change something + first frame) becomes the task once the switch is touched.
            onChange={(on) => setParams((p) => ({ ...p, editVideoTask: 'follow-frame', editMatchColour: on }))}
          />
        </div>
      )}
    </div>
  )
}

/** How the parts of a long edit are joined; nothing while the clip renders in one go. */
export function EditJoinsRow() {
  const { setParams, task, renderParams } = useVideoForm()
  // What renders: a leftover Loosely under Marked area renders Exactly, in Exactly's parts.
  const plan = h3EditPlan(renderParams)
  if ((plan?.length ?? 1) <= 1) return null
  // What will render, not what was clicked: a first frame forces Seamless.
  const join = plan?.[1]?.overlap === EDIT_JOIN_OVERLAP.fast ? 'fast' : 'seamless'
  const joinLocked = !!renderParams.editFirstFrame && !!task.firstFrame && renderParams.editFollow !== 'loose'
  return (
    <div className="space-y-1.5">
      <FieldLabel>Joins</FieldLabel>
      <div className="grid grid-cols-2 gap-2">
        {(['seamless', 'fast'] as const).map((j) => (
          <Button
            key={j}
            variant={join === j ? 'default' : 'outline'}
            className="h-9 text-xs"
            disabled={j === 'fast' && joinLocked}
            onClick={() => setParams((p) => ({ ...p, editJoin: j }))}
          >
            {j === 'seamless' ? 'Seamless' : 'Fast'}
          </Button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {joinLocked
          ? 'With a first frame the parts always join seamlessly — each part starts from the one before.'
          : join === 'fast'
          ? 'Parts render on their own — quicker; a big change can show a small jump where they meet.'
          : 'Each part continues from the last 1.6 s of the one before — no visible joins, about a quarter more render time.'}
      </p>
    </div>
  )
}

const TASK_PICTURE: Record<'outfit' | 'location' | 'character', { label: string; hint: string }> = {
  outfit: { label: 'Outfit picture', hint: 'A picture of the outfit. A face in it is left out.' },
  location: { label: 'Picture of the place', hint: 'A picture of the new background.' },
  character: { label: 'Face picture', hint: 'One clear picture of the new face.' },
}

/** Swap person's picture: the whole person, not a face. */
const PERSON_PICTURE = { label: 'Person picture', hint: 'One clear picture of the new person, head to toe.' }

/** The one picture a task takes (Outfit, New background, Swap head, Swap person): slot 0, in the task's role. */
export function TaskPictureField() {
  const { params, setParams, task } = useVideoForm()
  if (!task.picture) return null
  const { role, need } = task.picture
  const shown = task.kind === 'person' ? PERSON_PICTURE : TASK_PICTURE[role]
  const file = params.editPictures?.[0]
  return (
    <div className="space-y-1.5">
      <FieldLabel>{shown.label}{need === 'optional' ? ' (optional)' : ''}</FieldLabel>
      <SourceImageInput
        compact
        value={file}
        previewUrl={file ? inputViewUrl(file) : undefined}
        onChange={(f) => setParams((p) => ({
          ...p,
          editPictures: [f, ...(p.editPictures ?? []).slice(1)],
          editPictureRoles: [role, ...(p.editPictureRoles ?? []).slice(1)],
          editPictureNotes: [undefined, ...(p.editPictureNotes ?? []).slice(1)],
          editFaceChecked: undefined,
        }))}
        onB64={() => {}}
        onDims={() => {}}
        hint={shown.hint}
      />
    </div>
  )
}

/**
 * Edit's pictures and what each is for. Own params, not reference mode's — a
 * picture left there must never reach an edit. A Person picture is checked for
 * a face once, and only then is the in-graph face swap offered (a faceless
 * reference would fail the render at its last step).
 */
export function EditPicturesRow() {
  const { params, setParams } = useVideoForm()
  const { probe, detectPictureFace } = useVideoFaceSwap()
  const pictures = params.editPictures ?? []
  const head = h3EditKind(params) === 'head'
  const max = head ? 1 : H3_EDIT_PICTURE_MAX
  const [shown, setShown] = useState(1)
  // A filled slot can sit past `shown` after a remount — never hide one, it renders.
  const lastFilled = pictures.reduce((n, f, i) => (f ? i : n), -1)
  // Swap head shows the one slot the builder renders: the Person picture, else
  // the first in role order (`h3EditPictures`).
  const headPick = orderedRefImages(pictures, params.editPictureRoles)
  // A task's own picture is always slot 0 (Edit Video); only a job from before tasks picks by role.
  const headSlot = params.editVideoTask ? 0 : (headPick.find((x) => x.role === 'character') ?? headPick[0])?.slot ?? 0
  const slots = head
    ? [headSlot]
    : Array.from({ length: Math.min(max, Math.max(shown, lastFilled + 1)) }, (_, i) => i)
  const [swapAvailable, setSwapAvailable] = useState(false)
  const [checked, setChecked] = useState<{ file: string; found: boolean | null } | null>(null)
  // Bumped on every upload and retry: an upload can overwrite a picture under the
  // SAME name, and the check is keyed by name, so a name alone cannot tell.
  const [checkRun, setCheckRun] = useState(0)

  useEffect(() => {
    let alive = true
    void probe().then((c) => { if (alive) setSwapAvailable(c.available) })
    return () => { alive = false }
  }, [probe])

  const person = h3EditPictures(params).find((x) => x.role === 'character')?.file
  useEffect(() => {
    if (!person || !swapAvailable || params.editFaceChecked === person) return
    let alive = true
    detectPictureFace(person)
      .then((found) => {
        if (!alive) return
        setChecked({ file: person, found })
        if (found) setParams((p) => ({ ...p, editFaceChecked: person }))
      })
      .catch(() => { if (alive) setChecked({ file: person, found: null }) })
    return () => { alive = false }
  }, [person, swapAvailable, params.editFaceChecked, checkRun, detectPictureFace, setParams])

  const faceStatus = !person
    ? null
    : params.editFaceChecked === person
      ? 'ok'
      : checked?.file === person
        ? (checked.found === false ? 'none' : 'error')
        : 'checking'

  const recheck = () => {
    setChecked(null)
    setCheckRun((n) => n + 1)
  }

  // ── Describe pictures (optional): Built-in (Krea2's 4B) or an Ollama vision model ──
  // The words are what move a person — the edit LoRA takes only outfits and
  // places from a picture (measured 2026-10-03).
  const { describe } = useDescribePicture()
  const { builtinReady, visionModels, loaded: availLoaded } = useDescriberAvailability()
  const [describeErr, setDescribeErr] = useState<Record<number, string>>({})
  // slot -> what is being described there, so a late answer for a replaced
  // picture (or a changed role or describer) is dropped, never written.
  const inflight = useRef(new Map<number, string>())
  // slot -> the describe that failed there: not retried on every keystroke,
  // only by "Describe again", a new picture, role or describer.
  const failed = useRef(new Map<number, string>())
  // slot -> uploads so far: a re-upload under the SAME name is a new picture.
  const uploads = useRef(new Map<number, number>())
  const describeWith = params.editDescribeWith ?? ''
  const describeOn = describeWith === 'builtin'
    ? builtinReady
    : describeWith.startsWith('ollama:') && visionModels.includes(describeWith.slice('ollama:'.length))
  // A stored describer that is gone (model removed, Krea2 deleted) falls back to off.
  useEffect(() => {
    if (availLoaded && describeWith && !describeOn) setParams((p) => ({ ...p, editDescribeWith: undefined }))
  }, [availLoaded, describeWith, describeOn, setParams])
  const notes = params.editPictureNotes ?? []
  // Reads the stable state fields, not the arrays rebuilt every render above, so
  // it runs when a picture, role or note changes — not on every render.
  const { editPictures, editPictureRoles, editPictureNotes } = params
  useEffect(() => {
    if (!describeOn) return
    const pics = editPictures ?? []
    const rls = editPictureRoles ?? []
    const nts = editPictureNotes ?? []
    const isHead = head
    const order = orderedRefImages(pics, rls)
    // Swap head describes only the one face that renders; otherwise every picture.
    const targets = isHead ? [(order.find((x) => x.role === 'character') ?? order[0])?.slot ?? 0] : pics.map((_, i) => i)
    for (const i of targets) {
      const file = pics[i]
      if (!file || nts[i] !== undefined) continue
      const role = isHead ? 'character' : rls[i] ?? null
      const key = `${file}#${uploads.current.get(i) ?? 0}|${role}|${describeWith}|${isHead}`
      if (inflight.current.get(i) === key || failed.current.get(i) === key) continue
      inflight.current.set(i, key)
      describe(file, role, isHead, describeWith)
        .then((text) => {
          if (inflight.current.get(i) !== key) return
          inflight.current.delete(i)
          setDescribeErr((e) => ({ ...e, [i]: '' }))
          setParams((p) => {
            const nowRole = isHead ? 'character' : p.editPictureRoles?.[i] ?? null
            if (p.editPictures?.[i] !== file || nowRole !== role || p.editDescribeWith !== describeWith) return p
            // Typed while it was describing: the user's words win.
            if (p.editPictureNotes?.[i] !== undefined) return p
            const next = [...(p.editPictureNotes ?? [])]
            next[i] = text
            return { ...p, editPictureNotes: next }
          })
        })
        .catch((err) => {
          if (inflight.current.get(i) !== key) return
          inflight.current.delete(i)
          failed.current.set(i, key)
          setDescribeErr((e) => ({ ...e, [i]: err instanceof Error ? err.message : String(err) }))
        })
    }
  }, [describeOn, describeWith, editPictures, editPictureRoles, editPictureNotes, head, describe, setParams])
  const setNote = (i: number, note: string | undefined) => {
    if (note === undefined) {
      inflight.current.delete(i)
      failed.current.delete(i)
    }
    setParams((p) => {
      const next = [...(p.editPictureNotes ?? [])]
      next[i] = note
      return { ...p, editPictureNotes: next }
    })
  }

  const setSlot = (i: number, file: string | undefined) => {
    recheck()
    uploads.current.set(i, (uploads.current.get(i) ?? 0) + 1)
    setParams((p) => {
      const files = [...(p.editPictures ?? [])]
      files[i] = file
      const roles = [...(p.editPictureRoles ?? [])]
      // The first picture defaults to the person — the common case; clearing a
      // picture clears its role so the next one does not inherit it. Swap
      // head's one slot is always the face.
      if (!file) roles[i] = undefined
      else if (head) roles[i] = 'character'
      else if (!roles[i] && !roles.includes('character')) roles[i] = 'character'
      const notesNext = [...(p.editPictureNotes ?? [])]
      notesNext[i] = undefined
      // Any upload invalidates the face check, even under the same file name,
      // and the old picture's description.
      return { ...p, editPictures: files, editPictureRoles: roles, editFaceChecked: undefined, editPictureNotes: notesNext }
    })
  }

  return (
    <div className="space-y-1.5">
      <FieldLabel>{head ? 'Face picture — the new head' : 'Pictures (optional) — a person, outfit, place…'}</FieldLabel>
      <select
        className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground"
        value={describeOn ? describeWith : ''}
        onChange={(e) => {
          inflight.current.clear()
          failed.current.clear()
          setDescribeErr({})
          // A new describer describes every picture again.
          setParams((p) => ({ ...p, editDescribeWith: e.target.value || undefined, editPictureNotes: undefined }))
        }}
        aria-label="Describe pictures"
        title="Writes a description of each picture into the prompt — the edit takes a person's look only from words."
      >
        <option value="">Describe pictures: off</option>
        <option value="builtin" disabled={!builtinReady}>
          {builtinReady ? 'Describe with the built-in model (Krea2)' : 'Built-in model — install Krea2 on the Models page'}
        </option>
        {visionModels.map((m) => <option key={m} value={`ollama:${m}`}>Describe with Ollama: {m}</option>)}
      </select>
      {slots.map((i) => (
        <div key={i} className="space-y-1">
          {!head && pictures[i] && (
            <select
              className="h-6 rounded border border-border bg-background px-1 text-[11px] text-muted-foreground"
              value={params.editPictureRoles?.[i] ?? ''}
              onChange={(e) => setParams((p) => {
                const roles = [...(p.editPictureRoles ?? [])]
                roles[i] = e.target.value || undefined
                // A different role asks a different question.
                const notesNext = [...(p.editPictureNotes ?? [])]
                notesNext[i] = undefined
                return { ...p, editPictureRoles: roles, editPictureNotes: notesNext }
              })}
              aria-label={`What picture ${i + 1} is for`}
            >
              <option value="">What is it for?</option>
              {/* ponytail: no face close-up in Edit — its pictures go through the edit LoRA and the in-graph swap, never measured with one. */}
              {H3_REF_ROLES.filter((r) => r.id !== 'face').map((r) => <option key={r.id} value={r.id}>{r.id === 'character' ? 'Person' : r.label}</option>)}
            </select>
          )}
          <SourceImageInput
            value={pictures[i]}
            previewUrl={pictures[i] ? inputViewUrl(pictures[i]) : undefined}
            onChange={(f) => setSlot(i, f)}
            onB64={() => {}}
            onDims={() => {}}
            hint={head ? 'A clear picture of the new face — drag & drop supported.' : 'A person, an outfit or a place — drag & drop supported.'}
          />
          {describeOn && pictures[i] && (
            <div className="space-y-0.5">
              <textarea
                className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                rows={2}
                value={notes[i] ?? ''}
                placeholder={notes[i] === undefined ? 'describing…' : 'No description — type one, or describe again.'}
                onChange={(e) => setNote(i, e.target.value)}
                aria-label={`Description of picture ${i + 1}`}
              />
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => { setDescribeErr((e) => ({ ...e, [i]: '' })); setNote(i, undefined) }} className="text-[11px] text-muted-foreground underline hover:text-foreground">
                  Describe again
                </button>
                {describeErr[i] && <span className="text-[11px] text-destructive">{describeErr[i]}</span>}
              </div>
            </div>
          )}
        </div>
      ))}
      {!head && slots.length < max && (
        <button
          type="button"
          onClick={() => setShown(Math.min(slots.length + 1, max))}
          className="w-full rounded-lg border border-dashed border-border py-1.5 text-xs text-muted-foreground hover:bg-muted/40"
        >
          + Add picture
        </button>
      )}
      {person && h3EditKind(params) !== 'style' && swapAvailable && (
        <ToggleRow
          label="Also swap the face to this person"
          on={params.editSwapFace !== false && faceStatus === 'ok'}
          disabled={faceStatus !== 'ok'}
          note={faceStatus === 'checking' ? 'checking the face…' : faceStatus === 'none' ? 'no face found in this picture' : faceStatus === 'error' ? 'could not check' : undefined}
          title="Edits change hair, outfit and body but only half the face; this swaps the face to the picture afterwards, in the same job."
          onChange={(on) => setParams((p) => ({ ...p, editSwapFace: on }))}
        />
      )}
      {faceStatus === 'error' && h3EditKind(params) !== 'style' && swapAvailable && (
        <button type="button" onClick={recheck} className="text-[11px] text-muted-foreground underline hover:text-foreground">
          Check the face again
        </button>
      )}
      {/* Measured 2026-10-03: the edit LoRA takes outfits and places from a
          picture, but not a person's identity — the face comes from the swap,
          the rest of the look from the words. */}
      {person && !head && h3EditKind(params) !== 'style' && (
        <p className="text-[11px] text-muted-foreground">
          {describeOn
            ? 'The face comes from this picture, the rest of the look from its description.'
            : 'The face comes from this picture. Describe the new hair and clothes in the instruction — or switch on Describe pictures.'}
        </p>
      )}
    </div>
  )
}

/**
 * Swap person's words (spec 2026-11-30): the describer writes the person, head to toe, into the empty box when the
 * picture arrives; typed words always win and a stale answer is dropped (`takeDescription`). Without a describer the
 * box asks the user to type it.
 */
export function SwapPersonWords() {
  const { params, setParams, set, task } = useVideoForm()
  const { describe } = useDescribePicture()
  const { builtinReady, visionModels, loaded } = useDescriberAvailability()
  const describer = loaded ? pickDescriber(params.editDescribeWith, builtinReady, visionModels) : null
  const file = params.editPictures?.[0]
  const empty = !params.prompt.trim()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ file: string; message: string } | null>(null)
  // The face swap afterwards is always on for Swap person (owner, 2026-11-30): the builder swaps only a picture
  // checked for a face (`editFaceChecked`), so the check runs as soon as the picture arrives, and Generate waits for
  // its answer (`faceCheckPending`). No face, a failed check or no swap node answer `faceCheckedNone`: it renders unswapped.
  const { probe, detectPictureFace } = useVideoFaceSwap()
  const [swapAvailable, setSwapAvailable] = useState<boolean | null>(null)
  const [face, setFace] = useState<{ file: string; found: boolean | null } | null>(null)
  useEffect(() => {
    let alive = true
    void probe().then((c) => { if (alive) setSwapAvailable(c.available) })
    return () => { alive = false }
  }, [probe])
  const checkedFace = params.editFaceChecked
  const facePending = faceCheckPending(params)
  useEffect(() => {
    if (!file || swapAvailable === null || !facePending) return
    const answer = (found: boolean) =>
      setParams((p) => (p.editPictures?.[0] === file ? { ...p, editFaceChecked: found ? file : faceCheckedNone(file) } : p))
    if (!swapAvailable) {
      answer(false)
      return
    }
    let alive = true
    detectPictureFace(file)
      .then((found) => {
        if (!alive) return
        setFace({ file, found })
        answer(found)
      })
      .catch(() => {
        if (!alive) return
        setFace({ file, found: null })
        answer(false)
      })
    return () => { alive = false }
  }, [file, swapAvailable, facePending, detectPictureFace, setParams])
  // Each picture is described once; "Describe again" clears the mark.
  const tried = useRef(new Set<string>())
  // What the describer last wrote, so a replaced picture can drop it (`clearAutoDescription`).
  const lastAuto = useRef<{ file: string; text: string } | null>(null)
  useEffect(() => {
    setParams((p) => clearAutoDescription(p, lastAuto.current))
  }, [file, setParams])
  const run = (f: string, with_: string) => {
    tried.current.add(f)
    setBusy(f)
    setError(null)
    describe(f, 'body', false, with_)
      .then((text) => {
        lastAuto.current = { file: f, text: text.trim() }
        setParams((p) => takeDescription(p, { file: f, text }))
      })
      .catch((e) => setError({ file: f, message: e instanceof Error ? e.message : String(e) }))
      .finally(() => setBusy((b) => (b === f ? null : b)))
  }
  useEffect(() => {
    if (!file || !empty || !describer || tried.current.has(file)) return
    run(file, describer)
    // `run` is recreated each render; the effect keys on what decides a describe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, empty, describer])
  return (
    <div className="space-y-1">
      <PromptReview
        prompt={params.prompt}
        onPromptChange={(v) => set('prompt', v)}
        label="Describe them"
        placeholder={describer || !loaded ? task.placeholder : `${task.placeholder} — no describer is installed, so type it`}
      />
      {busy && busy === file && <p className="text-[11px] text-muted-foreground" role="status">Describing the person…</p>}
      {file && facePending && <p className="text-[11px] text-muted-foreground" role="status">Checking the picture for a face…</p>}
      {file && swapAvailable && checkedFace === faceCheckedNone(file) && face?.file === file && (
        <p className="text-[11px] text-muted-foreground" role="status">
          {face.found === false ? 'No face found in the picture: the face is not swapped in afterwards.' : 'Could not check the picture for a face; the face is not swapped in afterwards.'}
        </p>
      )}
      {error && error.file === file && (
        <p className="text-[11px] text-destructive">
          Could not describe the picture: {error.message}{' '}
          <button type="button" className="underline" onClick={() => describer && run(file!, describer)}>Describe again</button>
        </p>
      )}
    </div>
  )
}

/** New sound's inputs (spec 2026-11-30): the sounds (the words), the music, and Replace or Add with the original's volume. */
export function NewSoundFields() {
  const { params, setParams, set, task } = useVideoForm()
  const hasSound = params.editSourceHasAudio === true
  const mix = hasSound && params.editSoundMix === 'add' ? 'add' : 'replace'
  const keep = params.editSoundKeep ?? 0.7
  return (
    <div className="space-y-3">
      <PromptReview prompt={params.prompt} onPromptChange={(v) => set('prompt', v)} label="Sounds" placeholder={task.placeholder} />
      <div className="space-y-1.5">
        <FieldLabel>Music</FieldLabel>
        <Input
          value={params.editMusic ?? ''}
          onChange={(e) => setParams((p) => ({ ...p, editMusic: e.target.value }))}
          placeholder="e.g. upbeat city pop"
          aria-label="Music"
        />
      </div>
      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-2">
          {(['replace', 'add'] as const).map((m) => (
            <Button
              key={m}
              variant={mix === m ? 'default' : 'outline'}
              className="h-9 text-xs"
              aria-pressed={mix === m}
              disabled={m === 'add' && !hasSound}
              onClick={() => setParams((p) => ({ ...p, editSoundMix: m }))}
            >
              {m === 'replace' ? 'Replace the sound' : 'Add to the original'}
            </Button>
          ))}
        </div>
        {!hasSound && <p className="text-[11px] text-muted-foreground">This clip has no sound to keep</p>}
        {mix === 'add' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">Original volume</span>
              <span className="font-mono tabular-nums text-muted-foreground">{Math.round(keep * 100)} %</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={keep}
              onChange={(e) => setParams((p) => ({ ...p, editSoundKeep: Number(e.target.value) }))}
              className="w-full accent-primary"
              aria-label="Original volume"
            />
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">The picture stays exactly as it is; only the sound is new.</p>
      </div>
    </div>
  )
}
