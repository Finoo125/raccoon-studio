import type { VideoGenerationParams } from '@/types/video-workflow'

/** A saved RefMod (Tools → Create RefMod): its name and the reference tokens it adds to every sampling step. */
export interface RefModEntry { name: string; tokens: number }

/**
 * The saved RefMods, off RaccoonVideoNodes' `GET /raccoon/refmods`. `null` means ComfyUI could not be asked
 * (offline, or a pack from before RefMods), which is not the same as `[]`: only a list proves a remembered pick gone.
 */
export async function listRefMods(): Promise<RefModEntry[] | null> {
  try {
    const res = await fetch('/api/comfyui/raccoon/refmods', { cache: 'no-store' })
    if (!res.ok) return null
    const data: unknown = await res.json()
    return Array.isArray(data) ? (data as RefModEntry[]) : null
  } catch {
    return null
  }
}

/** A remembered pick, kept until the list proves it gone (see `listRefMods`). */
export const keepRefMod = (name: string | undefined, list: RefModEntry[] | null): string | undefined =>
  !name ? undefined : list === null || list.some((m) => m.name === name) ? name : undefined

/**
 * What renders: the pick with its token count (Edit's planner), or no RefMod at all unless the checkpoint takes
 * references (`usable`) and the list confirms the file. An unknown list (an older node pack has no route) or a rerun
 * of a deleted RefMod would otherwise fail in ComfyUI's validation with no word about why.
 */
export function withRefMod(p: VideoGenerationParams, list: RefModEntry[] | null, usable: boolean): VideoGenerationParams {
  if (!p.refMod) return p
  const entry = usable ? list?.find((m) => m.name === p.refMod) : undefined
  return entry ? { ...p, refModTokens: entry.tokens } : { ...p, refMod: undefined, refModTokens: undefined }
}
