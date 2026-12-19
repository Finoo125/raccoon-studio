import type { MovieAsset } from '@/types/movie'
import type { EditorActions } from './editor-actions'
import type { EditorStore } from './editor-store'
import { importAsset } from './ways-in'

export const DND_ASSET = 'application/x-raccoon-asset'
export const DND_GALLERY = 'application/x-raccoon-gallery'

/** Add a Gallery clip (or an imported file's asset) to the project; resolves to the stored asset's id. */
export async function importGalleryPath(projectId: string, path: string, actions: EditorActions, api: EditorStore): Promise<string> {
  const asset = await importAsset(projectId, path).catch(() => { throw new Error('Could not add this clip') })
  actions.addAsset(asset)
  // addAsset keeps one asset per file; resolve to the one stored.
  const stored = api.getState().editorModel.assets.find((a) => a.path === asset.path)
  if (!stored) throw new Error('Could not add this clip')
  return stored.id
}

/** Upload a file into the project's assets (a recording is turned into a WAV first); resolves to its asset. */
export async function importFile(projectId: string, file: File, opts: { record?: boolean } = {}): Promise<MovieAsset> {
  const fd = new FormData()
  fd.append('file', file)
  if (opts.record) fd.append('record', '1')
  const res = await fetch(`/api/movies/${projectId}/import`, { method: 'POST', body: fd })
  if (res.status === 415) throw new Error(`This file type can’t be used: ${file.name}`)
  if (!res.ok) throw new Error(`Could not import ${file.name}`)
  return ((await res.json()) as { asset: MovieAsset }).asset
}

/** A small picture of an asset for the media panel: one frame of a clip, the picture itself for a still. */
export function assetThumbUrl(asset: MovieAsset): string | null {
  const p = encodeURIComponent(asset.path)
  if (asset.kind === 'image') return `/api/movies/media?path=${p}`
  if (asset.kind === 'video') return `/api/movies/media/strip?path=${p}&n=1&h=96`
  return null
}

export function formatSec(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`
}
