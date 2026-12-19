import type { GenerationJob, JobKind } from '@/lib/comfyui/queue'
import { editTaskById, taskOf } from '@/lib/workflows/edit-tasks'
import type { GenerationParams } from '@/types/workflow'
import { stepForFile, type EditHistory } from './edit-history'

/**
 * Edit Image's versions: one Generate press queues 1–4 jobs that share an
 * `editGroup` and the picture they were made from (`editFrom`), stamped into
 * their params by the form. One version becomes the next History step by
 * itself; more open Pick a version (spec 2026-11-24 part 1).
 */
export const MAX_VERSIONS = 4

export function versionSeeds(base: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => base + i)
}

/** Pick a version's columns: three or four wide clips side by side are thin strips, so they stand in two. */
export const versionColumns = (n: number, aspect: number): number => (aspect > 1 ? Math.min(n, 2) : n)

export interface VersionGroup {
  id: string
  from: string
  /** Version 1 first. */
  jobs: GenerationJob[]
}

const paramsOf = (j: GenerationJob) => j.generationParams as GenerationParams

/** What a job made: its clip for a video job, else its picture. */
export const jobOutput = (j: GenerationJob): string | undefined => (j.kind === 'video' ? j.outputVideos?.[0] : j.outputImages[0])

/** A job of this page's edits: stamped with a version group, and of the page's kind (a job with no kind is a picture's). */
export const isVersionJob = (j: GenerationJob, kind: JobKind): boolean => (j.kind ?? 'image') === kind && Boolean(paramsOf(j).editGroup)

/**
 * Generate Video and Edit Video share the queue: each page's Generate, Cancel and progress are about its own jobs.
 * An edit is a clip job with a version stamp; every other clip job is Generate Video's.
 */
export const pageJobs = (jobs: GenerationJob[], page: 'video' | 'edit'): GenerationJob[] =>
  jobs.filter((j) => j.kind === 'video' && isVersionJob(j, 'video') === (page === 'edit'))

/**
 * A job's line in the Queue. A picture edit's prompt holds only the user's words (none for Upscale and the like), so
 * it is named by its task; a clip job was queued under its own caption already (a face swap's params are its faces,
 * with no prompt to read).
 */
export function jobLine(job: Pick<GenerationJob, 'kind' | 'prompt' | 'generationParams'>): string {
  const params = job.generationParams as GenerationParams
  return params.editGroup && job.kind !== 'video' ? stepLabel(params) : job.prompt
}

/**
 * The group of the newest job of this kind carrying a version stamp: Edit Image and
 * Edit Video share the queue, and neither page's versions may open on the other.
 */
export function latestGroup(jobs: GenerationJob[], kind: JobKind = 'image'): VersionGroup | null {
  const newest = jobs
    .filter((j) => isVersionJob(j, kind))
    .reduce<GenerationJob | null>((a, j) => (!a || j.createdAt > a.createdAt ? j : a), null)
  if (!newest) return null
  const { editGroup, editFrom } = paramsOf(newest)
  const members = jobs.filter((j) => (j.kind ?? 'image') === kind && paramsOf(j).editGroup === editGroup).sort((a, b) => a.createdAt - b.createdAt)
  return { id: editGroup!, from: editFrom ?? '', jobs: members }
}

/** "Try N more": as many versions as the group shows, on the seeds after its last (spec: "next seeds"). */
export function tryMoreRequest(group: VersionGroup): { seed: number; versions: number } {
  return { seed: Math.max(...group.jobs.map((j) => paramsOf(j).seed)) + 1, versions: group.jobs.length }
}

export const versionsSettled = (group: VersionGroup) =>
  group.jobs.every((j) => j.status !== 'pending' && j.status !== 'running')

const keptAny = (group: VersionGroup, h: EditHistory) =>
  group.jobs.some((j) => h.steps.some((s) => s.jobId === j.id))

export function autoKeepJob(group: VersionGroup | null, h: EditHistory): GenerationJob | null {
  if (!group || group.jobs.length !== 1) return null
  const [job] = group.jobs
  if (job.status !== 'done' || !jobOutput(job)) return null
  if (!stepForFile(h, group.from) || keptAny(group, h)) return null
  return job
}

export function pickOpen(group: VersionGroup | null, h: EditHistory, dismissed: string[]): boolean {
  return !!group && group.jobs.length >= 2 && !dismissed.includes(group.id)
    && !!stepForFile(h, group.from) && !keptAny(group, h)
}

/** The job whose saved picture is `filename` (its view URL names it). */
export function jobForOutput(jobs: GenerationJob[], filename: string): GenerationJob | undefined {
  const needle = `filename=${encodeURIComponent(filename)}&`
  return jobs.find((j) => j.outputImages.some((u) => `${u}&`.includes(needle)))
}

const LABEL_MAX = 40

export function stepLabel(p: Pick<GenerationParams, 'prompt' | 'editChip' | 'editTask'>): string {
  const task = editTaskById(taskOf(p))
  const words = task.id === 'change' ? p.prompt.trim()
    : task.chip || task.words === 'none' || !p.prompt.trim() ? task.label : `${task.label}: ${p.prompt.trim()}`
  return words.length > LABEL_MAX ? `${words.slice(0, LABEL_MAX)}…` : words
}
