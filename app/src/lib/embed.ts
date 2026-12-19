/**
 * Film Studio's embed mode (Raccoon Film Studio, "Raccoon's own screens" design §4.1): Film Studio shows Generate /
 * Edit Image in a frame with `?embed=film`. The flag lives in sessionStorage, which belongs to that frame alone, so
 * Raccoon's own in-page links keep the mode and a normal Raccoon tab never sees it. In embed mode the studio chrome is
 * hidden and the work state (saved form, Edit history) is kept under its own keys.
 */
export const EMBED_PREFIX = 'film:'
const FLAG = 'raccoon-studio:embed'

/** Only inside a frame: a top-level Raccoon page sharing the session (same tab, a copied tab) keeps its top bar and keys. */
export function embedded(search: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null, framed: boolean): boolean {
  if (!framed) return false
  // The address alone is enough: a frame from another site (Film Studio on 127.0.0.1) may not use storage at all.
  if (new URLSearchParams(search).get('embed') === 'film') {
    try { storage?.setItem(FLAG, 'film') } catch { /* blocked: this page still knows from its address */ }
    return true
  }
  try { return storage?.getItem(FLAG) === 'film' } catch { return false }
}

/** Whether this page runs inside Film Studio's frame; false on the server and without storage. */
export function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false
  if (seen) return true
  let storage: Storage | null = null
  try { storage = window.sessionStorage } catch { /* blocked in this frame */ }
  seen = embedded(window.location.search, storage, window.self !== window.top)
  return seen
}
/** Once embedded, the page stays so: in-page links drop `?embed=film`, and blocked storage cannot remember it. */
let seen = false

/**
 * Runs in <head> before the first paint (root layout): `embedded()`'s rule in plain script, marking
 * `<html data-embed="film">` so CSS hides the studio chrome (`.embed-chrome`) from the server's own HTML on. The
 * server cannot know: it sees neither the frame nor the session flag, and a reload inside the frame keeps the flag.
 */
export const EMBED_SCRIPT = `(function(){try{
if(window.self===window.top)return;
var on=new URLSearchParams(window.location.search).get('embed')==='film',s=null;
try{s=window.sessionStorage}catch(e){}
if(on){try{s&&s.setItem('${FLAG}','film')}catch(e){}}
else{try{on=!!s&&s.getItem('${FLAG}')==='film'}catch(e){}}
if(on)document.documentElement.setAttribute('data-embed','film');
}catch(e){}})()`

/**
 * Tells Film Studio's panel the form has picked its model (`film:'settled'`): the panel keeps its cover over the
 * frame until then, so the model cards don't jump in front of the user. A moment later, so that pick has painted.
 */
export function tellSettled(): void {
  if (isEmbedded()) setTimeout(() => window.parent.postMessage({ film: 'settled' }, '*'), 150)
}

/** The storage key for Raccoon's work state: Film Studio's frame keeps its own copy. */
export const embedKey = (key: string, on = isEmbedded()) => (on ? `${EMBED_PREFIX}${key}` : key)

const ORIGIN = /^https?:\/\/[\w.-]+(:\d{1,5})?$/

/**
 * Who may show Raccoon in a frame: Raccoon itself and Film Studio (default port 3100, plus RACCOON_FILM_STUDIO_ORIGIN,
 * origins split by commas or spaces like RACCOON_ALLOWED_HOSTS). An entry that is not an origin is left out, with a warning.
 */
export function frameAncestors(env = ''): string {
  const tokens = env.split(/[\s,]+/).filter(Boolean).map((o) => o.replace(/\/+$/, ''))
  const bad = tokens.filter((o) => !ORIGIN.test(o))
  if (bad.length) console.warn(`RACCOON_FILM_STUDIO_ORIGIN: not an origin, left out: ${bad.join(' ')}`)
  return ["frame-ancestors 'self'", 'http://localhost:3100', 'http://127.0.0.1:3100', ...tokens.filter((o) => ORIGIN.test(o))].join(' ')
}

const SCREEN = /^\/(generate|edit-image|gallery|generate-videos|generate-audio)(\?[^#]*)?$/

/** Generate Video's `?prefill=<id>` in Film Studio's frame (story map, round 3b): the Film API prefill to fill the form with. */
export function prefillId(search: string): string | null {
  const id = new URLSearchParams(search).get('prefill')
  return id && /^[0-9a-f]{32}$/.test(id) ? id : null
}

/**
 * ComfyUI `extra_data` for a render sent from Film Studio's prefilled frame: the prefill names the story-map node it is
 * for, so Film API `tagged` can say what that node's renders are doing after the panel has closed.
 */
/** `batch`: rendered by Film Studio's render card (`prefills/<id>/renders`), which takes its takes in by itself. */
export function filmExtra(prefill: string | null, estimateS: number | null, batch = false): { film?: { prefill: string; estimateS?: number; batch?: true } } {
  if (!prefill) return {}
  return { film: { prefill, ...(estimateS !== null && Number.isFinite(estimateS) ? { estimateS: Math.round(estimateS) } : {}), ...(batch ? { batch: true as const } : {}) } }
}

/**
 * After a render for Film Studio: the form's settings and this PC's measured speed (`video-cost` `secondsPerUnit`), so
 * Film Studio's render card renders and estimates like this form (`render-settings`, lib/film/batch.ts). Best-effort.
 */
export function saveFilmSettings(params: object, rate: number | null): void {
  void fetch('/api/film/v1/render-settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params, rate }),
  }).catch(() => undefined)
}

/**
 * What Film Studio's panel may ask of the frame (from window.parent only): open one of its three screens in-page,
 * which keeps what is not saved (a painted mask, running renders), or open Raccoon's queue (the top bar is hidden).
 */
export function embedMessage(data: unknown): { go: string } | { queue: true } | null {
  if (!data || typeof data !== 'object') return null
  const m = data as { film?: unknown; href?: unknown }
  if (m.film === 'queue') return { queue: true }
  if (m.film === 'go' && typeof m.href === 'string' && SCREEN.test(m.href)) return { go: m.href }
  return null
}
