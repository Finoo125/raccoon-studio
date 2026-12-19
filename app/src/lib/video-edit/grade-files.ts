import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { PROJECTS_DIR } from '@/lib/movies/projects'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import type { GradeTable } from './ffmpeg-args'
import type { PlanGrade, RenderPlan } from './plan'
import { bakeFingerprint, bakeTable, bakeTableYielding } from './grade'
import { cubeText } from './lut'
import { parseCube, type CubeLut } from './cube'
import { vignetteKey, vignetteMask } from './spatial'

/**
 * A grade's colour table as the file ffmpeg reads (server only): a `.cube` for 33³, a Hald PNG (level 16: 4096×4096,
 * every 8-bit colour a grid point) for 256³. Cached by table key, so a grade is baked once whatever exports it.
 *
 * The 256³ bake (~3 s) runs in slices and yields between them, so other requests are served meanwhile. Tables live in a
 * folder named by `bakeFingerprint()`: after an update that changes the colour code, old tables are not reused (and
 * their folder is removed).
 */

const CACHE_ROOT = path.join(PROJECTS_DIR, '.cache', 'grades')
let pruned = false
/** This bake code's cache folder (removing other fingerprints' folders the first time). */
export function gradeCacheDir(): string {
  if (!pruned) { pruned = true; pruneOldGradeCaches() }
  return path.join(CACHE_ROOT, bakeFingerprint())
}
/** Remove every cache folder but this bake code's, and loose tables from before fingerprints. */
export function pruneOldGradeCaches(): void {
  if (!fs.existsSync(CACHE_ROOT)) return
  for (const e of fs.readdirSync(CACHE_ROOT)) if (e !== bakeFingerprint()) fs.rmSync(path.join(CACHE_ROOT, e), { recursive: true, force: true })
}
const HALD_SIDE = 4096
const run = promisify(execFile)

/** Write via a temporary name, so a half-written file is never taken for a finished one. */
export function writeOnce(file: string, write: (tmp: string) => Promise<void>): Promise<void> {
  if (fs.existsSync(file)) return Promise.resolve()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.part${path.extname(file)}`
  return write(tmp).then(() => fs.renameSync(tmp, file), (e) => { fs.rmSync(tmp, { force: true }); throw e })
}

/**
 * The grade's imported LUT from the project's `luts/` folder. Checked before any cached table is used: a LUT deleted
 * from the project refuses the export by name instead of quietly using an old table.
 */
function lutOf(g: PlanGrade, projectDir: string): CubeLut | null {
  const l = g.grade.lut
  if (!l) return null
  const p = path.join(projectDir, 'luts', path.basename(l.file))
  if (!fs.existsSync(p)) throw new Error(`The LUT "${l.name}" is missing from this project`)
  return parseCube(fs.readFileSync(p, 'utf8'))
}

export async function gradeTableFile(g: PlanGrade, projectDir: string): Promise<GradeTable> {
  const lut = lutOf(g, projectDir)
  if (g.tableSize === 33) {
    const file = path.join(gradeCacheDir(), `${g.tableKey}.cube`)
    await writeOnce(file, async (tmp) => fs.writeFileSync(tmp, cubeText(bakeTable(g.grade, 33, lut), 33)))
    return { kind: 'cube', path: file }
  }
  const file = path.join(gradeCacheDir(), `${g.tableKey}.png`)
  await writeOnce(file, async (tmp) => {
    const raw = `${tmp}.rgb`
    fs.writeFileSync(raw, await bakeTableYielding(g.grade, 256, lut))
    const bin = ffmpegBin()
    try {
      await run(bin, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${HALD_SIDE}x${HALD_SIDE}`, '-i', raw, tmp])
    } catch (e) {
      throw new Error(friendlyFfmpegError(e, bin))
    } finally {
      fs.rmSync(raw, { force: true })
    }
  })
  return { kind: 'hald', path: file }
}

/** A vignette mask (`vignetteMask`) as a grey PNG, cached by picture size and strength. */
export async function vignetteFile(box: { w: number; h: number }, v: number): Promise<string> {
  const file = path.join(gradeCacheDir(), `vignette-${box.w}x${box.h}-${v}.png`)
  await writeOnce(file, async (tmp) => {
    const raw = `${tmp}.gray`
    fs.writeFileSync(raw, vignetteMask(box.w, box.h, v).data)
    const bin = ffmpegBin()
    try {
      await run(bin, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${box.w}x${box.h}`, '-i', raw, tmp])
    } catch (e) {
      throw new Error(friendlyFfmpegError(e, bin))
    } finally {
      fs.rmSync(raw, { force: true })
    }
  })
  return file
}

/** Every vignette mask a plan needs, by `vignetteKey`. */
export async function gradeMasks(plan: RenderPlan): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const v of plan.video) {
    const g = v.grade
    if (!g?.vignette) continue
    const key = vignetteKey(g.box, g.vignette)
    out[key] ??= await vignetteFile(g.box, g.vignette)
  }
  return out
}

/** Every table a plan needs, by key (`projectDir` holds the project's imported LUTs). */
export async function gradeTables(plan: RenderPlan, projectDir: string): Promise<Record<string, GradeTable>> {
  const out: Record<string, GradeTable> = {}
  for (const v of plan.video) {
    const g = v.grade
    if (g?.tableKey && !out[g.tableKey]) out[g.tableKey] = await gradeTableFile(g, projectDir)
  }
  return out
}
