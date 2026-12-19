import type { ClipGrade } from '@/types/movie'
import type { PlanGrade } from '@/lib/video-edit/plan'
import type { CubeLut } from '@/lib/video-edit/cube'

/**
 * The preview's colour tables (spec §4.1, part 2 plan Task 5), baked off the main thread by the same code the export
 * uses. A 256³ table takes ~3 s, so a 33³ stand-in (~50 ms) is baked first and shown with the "≈" mark until the exact
 * one arrives. Only three 256³ tables are kept (~50 MB each) and 64 33³ ones (108 KB each: a slider drag makes one
 * per tick, so keeping them all grew by hundreds of MB over a session).
 */

export interface BakeJob { size: number; grade: ClipGrade; lut: CubeLut | null }
export interface Table { key: string; size: number; data: Uint8Array; exact: boolean }

const MAX_BIG = 3
const MAX_SMALL = 64
const standIn = (key: string) => `${key}@33`

/** The entry, moved to the most recently used end. */
function used(m: Map<string, Uint8Array>, key: string): Uint8Array | undefined {
  const v = m.get(key)
  if (v) { m.delete(key); m.set(key, v) }
  return v
}

export class GradeTables {
  /** Insertion order is use order in both: the first entry is the least recently used. */
  private small = new Map<string, Uint8Array>()
  private big = new Map<string, Uint8Array>()
  private pending = new Map<string, Promise<void>>()
  private luts = new Map<string, Promise<CubeLut | null>>()
  /** The plan's own stand-ins: never fewer are kept (a film of 100 graded clips re-baked them in a circle, review #24). */
  private planTables = 0

  constructor(
    private bake: (job: BakeJob) => Promise<Uint8Array>,
    private onReady: () => void,
    /** An imported LUT by its file name in the project (loaded once). */
    private loadLut: (file: string) => Promise<CubeLut | null> = async () => null,
  ) {}

  private lutFor(grade: ClipGrade): Promise<CubeLut | null> {
    const file = grade.lut?.file
    if (!file) return Promise.resolve(null)
    let have = this.luts.get(file)
    if (!have) { have = this.loadLut(file).catch(() => null); this.luts.set(file, have) }
    return have
  }

  private request(key: string, size: number, grade: ClipGrade, into: Map<string, Uint8Array>): Promise<void> {
    if (used(into, key)) return Promise.resolve() // asked again: kept ahead of tables nobody asks for (a drag's old ones)
    const have = this.pending.get(key)
    if (have) return have
    // Without an imported LUT the bake starts at once; with one, after the LUT is loaded.
    const baked = grade.lut ? this.lutFor(grade).then((lut) => this.bake({ size, grade, lut })) : this.bake({ size, grade, lut: null })
    const run = baked.then((data) => {
      into.set(key, data)
      const max = into === this.big ? MAX_BIG : Math.max(MAX_SMALL, this.planTables + 16)
      while (into.size > max) into.delete(into.keys().next().value!)
      this.onReady()
    }).catch(() => undefined).finally(() => this.pending.delete(key))
    this.pending.set(key, run)
    return run
  }

  /** Start baking what this grade needs (the stand-in first). */
  prefetch(g: PlanGrade): void {
    if (!g.tableKey) return
    if (g.tableSize === 33) { void this.request(g.tableKey, 33, g.grade, this.small); return }
    void this.request(standIn(g.tableKey), 33, g.grade, this.small)
    void this.request(g.tableKey, 256, g.grade, this.big)
  }

  /**
   * A whole plan's grades, ahead of time: only what shows at once (the 33³ table or a 256³ grade's stand-in). The exact
   * 256³ table is baked when its clip is drawn (`table`, `whenAvailable`): prefetching every one made four or more
   * mixer grades evict each other and re-bake on every edit.
   */
  prefetchStandIn(g: PlanGrade): void {
    if (!g.tableKey) return
    void this.request(g.tableSize === 33 ? g.tableKey : standIn(g.tableKey), 33, g.grade, this.small)
  }

  /** Every grade of a plan, ahead of time (`prefetchStandIn`), all kept however many there are. */
  prefetchPlan(grades: PlanGrade[]): void {
    this.planTables = new Set(grades.map((g) => g.tableKey).filter(Boolean)).size
    for (const g of grades) this.prefetchStandIn(g)
  }

  /** Resolves once something can be shown for this grade: its table, or the stand-in. */
  whenAvailable(g: PlanGrade): Promise<void> {
    if (!g.tableKey) return Promise.resolve()
    this.prefetch(g)
    const k = g.tableSize === 33 ? g.tableKey : standIn(g.tableKey)
    if (this.small.has(k) || this.big.has(g.tableKey)) return Promise.resolve()
    return this.pending.get(k) ?? Promise.resolve()
  }

  /** The best table there is now (null when none yet, which also starts the bakes). */
  table(g: PlanGrade): Table | null {
    if (!g.tableKey) return null
    this.prefetch(g)
    if (g.tableSize === 33) {
      const data = used(this.small, g.tableKey)
      return data ? { key: g.tableKey, size: 33, data, exact: true } : null
    }
    const exact = used(this.big, g.tableKey)
    if (exact) return { key: g.tableKey, size: 256, data: exact, exact: true }
    const data = used(this.small, standIn(g.tableKey))
    return data ? { key: standIn(g.tableKey), size: 33, data, exact: false } : null
  }
}
