import type { DeriveSpec, DerivedFiles } from '@/lib/video-edit/derive-spec'
import type { DeriveStatus } from '@/lib/video-edit/derive'

/** After the last change: a drag of the speed slider or the curve is one ask, not one a move (each started an ffmpeg job). */
export const ASK_DEBOUNCE_MS = 400
/** While a file is being made. */
export const POLL_MS = 1000
/** A failed file is asked again (the server reports a failure for 60 s, then makes it again): ComfyUI may be back. */
export const RETRY_FAILED_MS = 15_000
/** The route could not be reached: asked again after this, doubled each time it still cannot, up to a minute. */
const RETRY_ERROR_MS = 5000
const RETRY_ERROR_MAX_MS = 60_000

export type Derived = { files: DerivedFiles; running: string[]; failed: Record<string, string> }

/**
 * Asks the server for made files (`/api/movies/[id]/derive` through `ask`) and hands their state to `store`: once the
 * wanted list has been still for ASK_DEBOUNCE_MS, then every POLL_MS while any is being made, and every RETRY_FAILED_MS
 * while any has failed. A newer `want` replaces the older one's timers.
 */
export function createDerivedPoller(o: { ask(specs: DeriveSpec[]): Promise<Record<string, DeriveStatus> | null>; store(d: Derived): void }) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let token = 0
  let specs: DeriveSpec[] = []
  let errorWait = RETRY_ERROR_MS
  const run = async (t: number) => {
    const status = await o.ask(specs)
    if (t !== token) return
    if (!status) {
      timer = setTimeout(() => void run(t), errorWait)
      errorWait = Math.min(errorWait * 2, RETRY_ERROR_MAX_MS)
      return
    }
    errorWait = RETRY_ERROR_MS
    const next: Derived = { files: {}, running: [], failed: {} }
    for (const [k, st] of Object.entries(status)) {
      if (st.state === 'ready') next.files[k] = st.path
      else if (st.state === 'failed') next.failed[k] = st.error
      else next.running.push(k)
    }
    o.store(next)
    const delay = next.running.length ? POLL_MS : Object.keys(next.failed).length ? RETRY_FAILED_MS : null
    if (delay !== null) timer = setTimeout(() => void run(t), delay)
  }
  return {
    want(next: DeriveSpec[]) {
      const t = ++token
      clearTimeout(timer)
      specs = next
      if (next.length === 0) { o.store({ files: {}, running: [], failed: {} }); return }
      timer = setTimeout(() => void run(t), ASK_DEBOUNCE_MS)
    },
    stop() { token++; clearTimeout(timer) },
  }
}
