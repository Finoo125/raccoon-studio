import { animaWorkflow, animaTurboWorkflow } from './anima'
import { krea2TurboWorkflow, krea2RawWorkflow } from './krea2'
import { qwen21TurboWorkflow, qwen21BaseWorkflow, qwen21EditWorkflow } from './qwen21'
import { zImageTurboWorkflow } from './z-image-turbo'
import { mossImageWorkflow, mossTurboWorkflow, mossEditWorkflow } from './moss'
import { kleinWorkflow, kleinEditWorkflow } from './flux3-klein'
import { h3ImageWorkflow, h3ImageEditWorkflow } from './h3-image'
import { sdxlWorkflow, ponyWorkflow, illustriousWorkflow } from './sdxl'
import { applyTiledVaeDecode } from './tiled-vae'
import { applyExpertSampler } from './expert-sampler'
import { editTaskPrompt } from './edit-tasks'
import { editToolPrompt } from './picture-tools'
import { applyEditArea, applyEditExpand } from './edit-area'
import type { GenerationParams, WorkflowDefinition } from '@/types/workflow'

/**
 * Render-wide options are layered on here instead of being copy-pasted into every
 * builder: tiled VAE decode and Expert Mode are properties of the render, not of
 * any one model family. Wrapping at registration means a family added to the list
 * below gets both for free and cannot forget them — the failure mode of the
 * per-builder alternative, where the one family nobody updated is also the one
 * that OOMs on an 8 GB card.
 *
 * Order is immaterial for the first two: they touch disjoint nodes (VAEDecode vs KSampler).
 * The Edit page's marked area runs last: it wraps picture 1's loader and every SaveImage.
 * Edit Image's tasks come first, on the Edit page's presets only: a tool task (Upscale, Cut out) is its
 * own graph, and any other task's instruction is composed into the prompt the builder sees.
 */
function withRenderOptions(workflow: WorkflowDefinition): WorkflowDefinition {
  const edit = Boolean(workflow.referenceSlots)
  return {
    ...workflow,
    buildPrompt: (params) => {
      const p = edit ? editParams(params) : params
      const tool = edit ? editToolPrompt(p) : null
      // Expand and the area pass never both apply: Expand / New shape are whole-picture tasks.
      return tool ?? applyEditExpand(applyEditArea(applyExpertSampler(applyTiledVaeDecode(workflow.buildPrompt(p), p), p), p), p)
    },
  }
}

/** The edit models render picture 1 at about this many pixels (Qwen's encode, MOSS and Klein's scale nodes). */
const EDIT_RENDER_PX = 1024 * 1024

/**
 * An edit's params as its builder sees them: the task's instruction composed in, and no hi-res pass on an area
 * box of 1 MP or less — the result is scaled down to the box, so the pass would only cost time.
 */
function editParams(params: GenerationParams): GenerationParams {
  const box = params.editWhere === 'area' ? params.editBox : undefined
  return { ...params, prompt: editTaskPrompt(params), ...(box && box.w * box.h <= EDIT_RENDER_PX ? { upscale: false } : {}) }
}

export const workflows: WorkflowDefinition[] = [
  animaWorkflow,
  animaTurboWorkflow,
  krea2TurboWorkflow,
  krea2RawWorkflow,
  qwen21TurboWorkflow,
  qwen21BaseWorkflow,
  qwen21EditWorkflow,
  mossImageWorkflow,
  mossTurboWorkflow,
  mossEditWorkflow,
  kleinWorkflow,
  kleinEditWorkflow,
  h3ImageWorkflow,
  h3ImageEditWorkflow,
  zImageTurboWorkflow,
  sdxlWorkflow,
  ponyWorkflow,
  illustriousWorkflow,
].map(withRenderOptions)

export function getWorkflow(id: string): WorkflowDefinition | undefined {
  return workflows.find((w) => w.id === id)
}
