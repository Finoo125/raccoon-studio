import type { EditChunk } from './h3-edit-chunks'

/** The Person Remover's short chained windows on our grid: `frames`-long parts whose first `overlap` frames are the previous part's end. */
export function windowPlan(total: number, frames = 56, overlap = 39): EditChunk[] {
  if (frames <= overlap) throw new Error(`Windows of ${frames} frames must be longer than their overlap of ${overlap}`)
  const plan: EditChunk[] = [{ start: 0, frames, overlap: 0 }]
  while (plan.at(-1)!.start + frames < total) plan.push({ start: plan.at(-1)!.start + frames - overlap, frames, overlap })
  return plan
}
