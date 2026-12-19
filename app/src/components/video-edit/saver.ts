import type { EditorModel } from './editor-state'

export type PutResult = { ok: true; modifiedAt: string } | { ok: false; status: number }
/** `gone`: the project is no longer on the server (a quick edit swept a day after its last save); nothing is retried. */
export type SaverState = { saving: boolean; failed: boolean; conflict: boolean; gone?: boolean }

export interface SaverDeps {
  /** The request body for this model, based on the file version `base`. */
  body(model: EditorModel, base: string | null): string
  /** PUT it; `keepalive` lets it outlive a closing page (the browser caps such a body near 64 KB). */
  send(body: string, keepalive: boolean): Promise<PutResult>
  /** The `modifiedAt` of the file as this tab last saved or opened it. */
  base(): string | null
  onSaved(model: EditorModel, modifiedAt: string): void
  onState(s: SaverState): void
  debounceMs?: number
  retryMs?: (attempt: number) => number
}

const KEEPALIVE_MAX = 60_000

/**
 * The editor's autosave (long-film round): a change is saved after a 2 s pause, one save at a time (edits made during a
 * save are saved next, newest only), a failed save is kept and retried with a growing pause, and a 409 (another tab
 * saved meanwhile) stops saving until the page is reloaded. `pending` holds until the file has it or it was refused for good.
 */
export class Saver {
  private latest: EditorModel | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | null = null
  private held = false
  private attempt = 0
  private keepalive = false
  private state: SaverState = { saving: false, failed: false, conflict: false }

  constructor(private deps: SaverDeps) {}

  /** A model that still has to reach the disk: waiting, being saved or failed. One refused for good (409, 404) is not: no wait saves it. */
  get pending(): boolean {
    if (this.state.conflict || (this.state.failed && this.state.gone)) return false
    return this.latest !== null || this.state.saving
  }

  change(model: EditorModel): void {
    this.latest = model
    if (this.state.conflict) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), this.deps.debounceMs ?? 2000)
  }

  /** Save now; resolves when the newest model is saved, failed or refused. */
  flush(opts?: { keepalive?: boolean }): Promise<void> {
    clearTimeout(this.timer)
    if (opts?.keepalive) this.keepalive = true
    return this.run()
  }

  /**
   * A save made by another request (the export, which saves what the editor shows before it renders): it waits for a
   * running save, gets the current base, and autosave holds until it answers, so the two never race on the base.
   */
  async exclusive<T extends PutResult>(model: EditorModel, fn: (base: string | null) => Promise<T>): Promise<T> {
    clearTimeout(this.timer)
    this.held = true
    try {
      while (this.running) await this.running
      if (this.latest === model) this.latest = null
      this.set({ saving: true })
      let res: T
      try {
        res = await fn(this.deps.base())
      } catch (err) {
        // Unreachable: the model it was to save goes back to autosave (final review #3).
        this.settle(model, { ok: false, status: 0 })
        throw err
      }
      this.settle(model, res)
      return res
    } finally {
      this.held = false
      this.set({ saving: false })
      if (this.latest && !this.state.conflict) this.timer = setTimeout(() => void this.run(), 0)
    }
  }

  dispose(): void {
    clearTimeout(this.timer)
  }

  private run(): Promise<void> {
    if (this.held) return Promise.resolve()
    this.running ??= this.loop().finally(() => { this.running = null })
    return this.running
  }

  private async loop() {
    while (this.latest && !this.state.conflict) {
      const model = this.latest
      this.latest = null
      const body = this.deps.body(model, this.deps.base())
      // The cap is on bytes: a name or title in another script takes 2–3 a character.
      const keepalive = this.keepalive && new Blob([body]).size < KEEPALIVE_MAX
      this.keepalive = false
      this.set({ saving: true })
      const res = await this.deps.send(body, keepalive).catch((): PutResult => ({ ok: false, status: 0 }))
      this.set({ saving: false })
      this.settle(model, res)
      if (res.ok) continue
      // 409: another tab saved (stop until a reload); 404: the project is gone (nothing to retry into).
      if (res.status !== 409 && res.status !== 404) {
        const wait = (this.deps.retryMs ?? ((n) => Math.min(30_000, 2000 * 2 ** n)))(this.attempt++)
        this.timer = setTimeout(() => void this.run(), wait)
      }
      return
    }
  }

  /** What an answer means for the model it saved; a newer model waiting is kept either way. */
  private settle(model: EditorModel, res: PutResult) {
    if (res.ok) {
      this.attempt = 0
      this.deps.onSaved(model, res.modifiedAt)
      this.set({ failed: false })
      return
    }
    this.latest ??= model
    this.set(res.status === 409 ? { conflict: true } : res.status === 404 ? { failed: true, gone: true } : { failed: true })
  }

  private set(patch: Partial<SaverState>) {
    this.state = { ...this.state, ...patch }
    this.deps.onState(this.state)
  }
}
