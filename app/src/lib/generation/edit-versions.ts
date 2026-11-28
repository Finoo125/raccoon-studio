import type { GenerationJob } from '@/lib/comfyui/queue'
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

export interface VersionGroup {
  id: string
  from: string
  /** Version 1 first. */
  jobs: GenerationJob[]
}

const paramsOf = (j: GenerationJob) => j.generationParams as GenerationParams

/** The group of the newest job carrying a version stamp. */
export function latestGroup(jobs: GenerationJob[]): VersionGroup | null {
  const newest = jobs
    .filter((j) => paramsOf(j).editGroup)
    .reduce<GenerationJob | null>((a, j) => (!a || j.createdAt > a.createdAt ? j : a), null)
  if (!newest) return null
  const { editGroup, editFrom } = paramsOf(newest)
  const members = jobs.filter((j) => paramsOf(j).editGroup === editGroup).sort((a, b) => a.createdAt - b.createdAt)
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
  if (job.status !== 'done' || !job.outputImages[0]) return null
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
