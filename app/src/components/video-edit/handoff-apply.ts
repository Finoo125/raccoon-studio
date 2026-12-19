import type { MovieAsset, MovieClip } from '@/types/movie'
import type { Handoff } from '@/lib/video-edit/handoff'

/** What a hand-off needs of the editor (its actions and the import route). */
export interface HandoffDeps {
  importAsset(path: string): Promise<MovieAsset>
  addClips(assets: MovieAsset[]): boolean
  putBack(clipId: string, asset: MovieAsset): boolean
  clipOf(clipId: string): MovieClip | undefined
  findFace(clipId: string): Promise<{ error: string; missing?: string } | null>
  /** Delete this (new, empty) project and leave its editor. */
  discard(): Promise<void>
}

/**
 * Do what a way in handed over: clips at the end of the timeline, in order; or Put back (Edit with AI), after which a
 * followed face is looked for again in the new picture (`putBack` leaves its path empty). Messages for the editor.
 * A clip that cannot be imported is named and the rest are added; a project made for these clips (`fresh`) that ends
 * up with none of them is deleted again.
 */
export async function applyHandoff(h: Handoff, deps: HandoffDeps): Promise<{ notices: string[]; errors: string[] }> {
  const notices: string[] = []
  const errors: string[] = []
  if (h.add?.length || h.assets?.length) {
    const assets: MovieAsset[] = [...(h.assets ?? [])]
    for (const p of h.add ?? []) {
      try {
        assets.push(await deps.importAsset(p))
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    const added = assets.length > 0 && deps.addClips(assets)
    if (assets.length > 0 && !added) notices.push('Those clips are not pictures or videos')
    if (!added && h.fresh) {
      await deps.discard()
      errors.push('Nothing could be added, so the new project was not kept')
    }
  }
  if (h.replace) {
    const asset = await deps.importAsset(h.replace.path)
    if (!deps.putBack(h.replace.clipId, asset)) {
      errors.push('That clip is no longer in the project: the edited clip was not put back')
    } else {
      notices.push('The edited clip is back in place')
      const f = deps.clipOf(h.replace.clipId)?.frame?.followFace
      if (f && !f.path) {
        const r = await deps.findFace(h.replace.clipId)
        if (r) errors.push(r.missing === 'sam' ? `${r.error}: download it in the clip's Frame section` : r.error)
      }
    }
  }
  return { notices, errors }
}
