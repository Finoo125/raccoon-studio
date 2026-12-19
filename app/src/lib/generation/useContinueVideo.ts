'use client'

import { useCallback } from 'react'
import { toast } from 'sonner'
import { useStudioStore, type StudioPrefill } from './studio-store'
import { minimaxH3Workflow, h3RefCount } from '@/lib/workflows/minimax-h3'
import { clipRefFromUrl, refToPath } from '@/lib/video/join'
import type { GenerationJob } from '@/lib/comfyui/queue'
import type { GalleryImage } from '@/types/gallery'
import type { VideoGenerationParams } from '@/types/video-workflow'

/**
 * The clip's path relative to ComfyUI's output dir, which is what
 * `continueFrom` wants. Forward slashes: it ends up in a ComfyUI node input,
 * not on a filesystem call.
 */
export const clipOutputPath = (v: Pick<GalleryImage, 'filename' | 'subfolder'>): string =>
  v.subfolder ? `${v.subfolder.replace(/\\/g, '/')}/${v.filename}` : v.filename

/**
 * The inverse: the proxied view URL for a `continueFrom` path, so the clip can
 * be fetched back out of ComfyUI's output dir — the writer's vision pass lifts
 * its last frame from it.
 */
export function clipViewUrl(continueFrom: string): string {
  const cut = continueFrom.lastIndexOf('/')
  const q = new URLSearchParams({
    filename: continueFrom.slice(cut + 1),
    subfolder: cut === -1 ? '' : continueFrom.slice(0, cut),
    type: 'output',
  })
  return `/api/comfyui/view?${q}`
}

/**
 * Only H3 can be continued. LTX has no equivalent of the H3 masked prefix, and
 * offering the button on a clip that cannot be continued is worse than not
 * offering it — the render would fail at validation with a node error.
 *
 * Read off the recorded workflow rather than the filename: the gallery holds
 * clips from every family and from older versions of this app.
 */
export const canContinue = (v: GalleryImage): boolean =>
  v.media === 'video' && /minimax|h3/i.test(v.metadata?.workflow ?? '')

/**
 * The settings of the job that rendered `video`, out of the queue history —
 * matched on the clip's output path exactly as `VideoCanvas` matches for Join.
 * Undefined for a clip from an earlier install or copied in by hand.
 */
export function sourceParamsFor(
  video: Pick<GalleryImage, 'filename' | 'subfolder'>,
  jobs: Pick<GenerationJob, 'kind' | 'status' | 'outputVideos' | 'generationParams'>[],
): VideoGenerationParams | undefined {
  const path = clipOutputPath(video)
  const job = jobs.find((j) => {
    if (j.kind !== 'video' || j.status !== 'done' || !j.outputVideos?.length) return false
    const ref = clipRefFromUrl(j.outputVideos[0])
    return ref ? refToPath(ref) === path : false
  })
  return job?.generationParams as VideoGenerationParams | undefined
}

/** Whether a continuation of `source` stays in reference mode — the dialog's toast reads this too. */
export const continuesInReferenceMode = (source?: VideoGenerationParams): boolean =>
  source?.mode === 'ref2v' && h3RefCount(source) > 0

const REF_TAG = '<(?:Picture|Video|Audio) \\d+>'

/**
 * The prompt of a continuation that carries no references: the writer's line declaring them goes, "the woman from
 * <Picture 1>" becomes "the woman" (as the node's own `_CONT_TAG`), and a tag that was the subject "The person".
 */
export function withoutReferenceTags(prompt: string): string {
  if (!new RegExp(REF_TAG).test(prompt)) return prompt
  return prompt
    .replace(/^(?:For the target video, (?:the attached references|at \d)|How the reference pictures align with the target video).*$/gm, '')
    .replace(new RegExp(`(^|[.!?:\\]]\\s+)${REF_TAG}(?=\\s+[a-z]|'s)`, 'gm'), '$1The person')
    .replace(new RegExp(`[ \\t]*(?:\\b(?:shown in|from|in|of|to)\\s+)?${REF_TAG}`, 'g'), '')
    .trim()
}

/**
 * Set up the video form to continue an existing H3 clip.
 *
 * Nothing is uploaded or copied: the graph reads the clip straight out of the
 * output dir, so this only has to carry the path and the settings that must not
 * drift across a chain.
 *
 * **Nothing about size is carried here, and that is deliberate.** An earlier
 * version of this comment claimed resolution and orientation were passed
 * forward; they were not, and the mismatch shipped — a portrait source
 * continued while the form said landscape came back centre-cropped and
 * upscaled. The fix is not to add them to this object, where they could drift
 * from the source again, but to have the graph read the size off the previous
 * clip's own frames (`GetImageSize` in `minimax-h3.ts`). The gallery does not
 * record video dimensions anyway, so this side genuinely cannot know them.
 */
export function continuationPrefill(video: GalleryImage, huntCount = 0, source?: VideoGenerationParams): StudioPrefill {
  const m = video.metadata ?? {}
  // Reference mode only with something to reference: with none, the form
  // refuses both Enhance and Generate ("Add at least one reference").
  const refMode = continuesInReferenceMode(source)
  return {
    workflowId: minimaxH3Workflow.id,
    /**
     * Always written, never left undefined: the form keeps `huntCount` across a
     * same-route Continue, so omitting it would inherit the previous hunt's
     * size when the dialog said "just one".
     */
    huntCount,
    params: {
      /**
       * **`videoModel`, not just `workflowId`.** The form picks its workflow
       * from `params.videoModel`; `workflowId` on the prefill is not read at
       * all. Omitting this left the form on whatever model was selected before
       * — and on LTX the builder ignores `continueFrom` outright, so the render
       * succeeded and silently was not a continuation. Found in a browser, not
       * by a unit test, because the unit tests hand params straight to the
       * builder and never go through the form's model selection.
       */
      videoModel: minimaxH3Workflow.id,
      // t2v: the pinned head is the opening, so there is no start frame. A
      // reference-mode clip stays in reference mode WITH its references —
      // forcing t2v here silently dropped the character picture from every
      // continuation (found 2026-10-02; the chain spike only worked because
      // its harness kept ref2v by hand).
      mode: refMode ? 'ref2v' : 't2v',
      ...(refMode && source
        ? {
            refImages: source.refImages, refImageRoles: source.refImageRoles,
            refVideos: source.refVideos, refAudios: source.refAudios, refHiFi: source.refHiFi,
            // A sound keeps its job, but an exact line is not spoken again: the next link keeps it as the voice.
            refAudioRoles: source.refAudioRoles?.map((r) => (r ? { kind: 'voice' as const } : r)),
            // The same model across a chain — and a remounted form on a pick
            // that cannot serve reference mode would drop ref2v right after
            // this prefill, taking the references with it.
            h3Checkpoint: source.h3Checkpoint,
          }
        : {}),
      // Each link picks its own destination; a keyframe left from the last
      // render would pull this one back onto it.
      keyframes: undefined,
      continueFrom: clipOutputPath(video),
      /**
       * Carried when the clip actually recorded one — which for video is the
       * exception, not the rule: an mp4 does not embed the graph the way a PNG
       * does, so most clips come back with no prompt at all (a joined clip
       * never has one). That is why this spreads conditionally instead of
       * writing `prompt: undefined`: the prefill is merged over current form
       * state, so omitting the key leaves whatever the user already has —
       * which, right after rendering the clip they are continuing, is exactly
       * the right prompt. Writing undefined would blank it and disable
       * Generate.
       *
       * Keeping the prompt unchanged is also the safe default on its own: H3
       * renders a contradicting prompt as a *union* with what it was shown
       * rather than replacing it.
       */
      ...(m.prompt ? { prompt: m.prompt } : {}),
      // A fresh seed every time, so pressing Generate again is a re-roll of
      // this same link rather than a repeat of it.
      seed: -1,
    },
  }
}

/**
 * Open Generate Video in H3 Edit mode on a gallery clip — any family, unlike
 * Continue: an edit only needs frames, not H3's own tail. Read in place with the
 * ` [output]` annotation (VHS honours it), so nothing is copied. The facts are
 * blanked so the form's probe reads this clip, not the last one.
 */
export function editVideoPrefill(video: GalleryImage): StudioPrefill {
  return editVideoPrefillFor(`${clipOutputPath(video)} [output]`)
}

/** The same for a clip Edit Video reads by its source (`<path> [output]`); `videoEditing` for Edit with AI. */
export function editVideoPrefillFor(editSource: string, videoEditing?: StudioPrefill['videoEditing']): StudioPrefill {
  return {
    ...(videoEditing ? { videoEditing } : {}),
    workflowId: minimaxH3Workflow.id,
    params: {
      videoModel: minimaxH3Workflow.id,
      mode: 'edit',
      editSource,
      editSourceWidth: undefined, editSourceHeight: undefined,
      editSourceFrames: undefined, editSourceHasAudio: undefined, editSourceFps: undefined,
      // A first frame belongs to the clip it was cut from, not to this one.
      editFirstFrame: undefined,
      prompt: '',
      seed: -1,
    },
  }
}

/**
 * Open the Continue dialog for a clip. The dialog (mounted once in the studio
 * layout) asks how many takes to render and does the prefill + navigation, so
 * every Continue button stays a one-liner and there is exactly one copy of the
 * "how many?" question.
 */
export function useContinueVideo() {
  const setContinueTarget = useStudioStore((s) => s.setContinueTarget)

  return useCallback(
    (video: GalleryImage) => {
      if (!canContinue(video)) {
        toast.error('Only MiniMax H3 clips can be continued')
        return
      }
      setContinueTarget(video)
    },
    [setContinueTarget],
  )
}
