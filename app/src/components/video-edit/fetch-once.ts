/**
 * A JSON answer fetched once per page and kept: what `pick` takes from it. Only a good answer is kept; a failed fetch
 * (the server busy, a dev server recompiling) rejects and is asked again next time, so a passing error never reads as
 * "this file has no beats" or "no sound to duck under" for the rest of the session.
 */
const kept = new Map<string, Promise<unknown>>()

const inFlight = new Map<string, Promise<unknown>>()

/** A failed ask: the answer's status (0: Raccoon could not be reached) and the server's own error, if it gave one. */
export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

/**
 * A JSON answer shared by every ask made while it is on its way, then forgotten (the next ask fetches again). In
 * development React mounts a page twice; a one-shot answer (a project's migration notice) reaches the second mount.
 */
export function fetchShared<T>(url: string): Promise<T> {
  let p = inFlight.get(url) as Promise<T> | undefined
  if (!p) {
    p = fetch(url, { cache: 'no-store' }).then(async (r) => {
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as { error?: string } | null
        throw new HttpError(body?.error ?? `Raccoon answered ${r.status}`, r.status)
      }
      return (await r.json()) as T
    }, () => { throw new HttpError('Raccoon could not be reached', 0) })
    inFlight.set(url, p)
    const forget = () => { inFlight.delete(url) }
    p.then(forget, forget)
  }
  return p
}

export function fetchOnce<T>(url: string, pick: (json: never) => T): Promise<T> {
  let p = kept.get(url) as Promise<T> | undefined
  if (!p) {
    p = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`)
      return pick((await r.json()) as never)
    })
    kept.set(url, p)
    p.catch(() => kept.delete(url))
  }
  return p
}
