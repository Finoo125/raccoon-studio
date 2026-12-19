import type { GenerationJob } from '@/lib/comfyui/queue'
import type { AudioJobParams } from './voxcpm'

const params = (j: GenerationJob) => j.generationParams as AudioJobParams
// New voice's Describe candidates are audio jobs too, but belong to the dialog, not the takes.
const audioJobs = (jobs: GenerationJob[]) => jobs.filter((j) => j.kind === 'audio' && !params(j).design)

/** The newest Generate's takes (one `audioGroup`), in seed order. */
export function latestTakes(jobs: GenerationJob[]): GenerationJob[] {
  const all = audioJobs(jobs)
  const newest = all.reduce<GenerationJob | null>((a, j) => (!a || j.createdAt > a.createdAt ? j : a), null)
  if (!newest) return []
  return all.filter((j) => params(j).audioGroup === params(newest).audioGroup).sort((a, b) => params(a).seed - params(b).seed)
}

/** Every finished take before the newest Generate, newest first ("Earlier lines"). */
export function earlierLines(jobs: GenerationJob[]): GenerationJob[] {
  const latest = new Set(latestTakes(jobs).map((j) => j.id))
  return audioJobs(jobs).filter((j) => j.status === 'done' && !latest.has(j.id)).sort((a, b) => b.createdAt - a.createdAt)
}

/** A take's view URL as the output-relative file the voices API takes (`audio/GenerateAudio/<date>/x.flac`). */
export function outputFileOf(viewUrl: string): string {
  const q = new URLSearchParams(viewUrl.slice(viewUrl.indexOf('?') + 1))
  return [q.get('subfolder')?.replace(/\\/g, '/'), q.get('filename')].filter(Boolean).join('/')
}
