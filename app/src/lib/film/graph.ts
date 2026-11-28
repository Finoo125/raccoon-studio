import type { ComfyUIPrompt } from '@/types/comfyui'

type Node = { class_type: string; inputs: Record<string, unknown> }
const nodesOf = (graph: ComfyUIPrompt) => Object.values(graph) as Node[]

/**
 * Points every save node of a film job at `film/<jobId>/`, keeping the file stem
 * the builder chose. ComfyUI's output/film/ is outside what the gallery scans
 * (images/ and video/ only), so hundreds of takes never flood it, and tidying the
 * gallery can never delete a take a film still needs.
 */
export function intoFilmFolder(graph: ComfyUIPrompt, jobId: string): void {
  for (const node of nodesOf(graph)) {
    const prefix = node.inputs?.filename_prefix
    if (typeof prefix === 'string') node.inputs.filename_prefix = `film/${jobId}/${prefix.split('/').pop()}`
  }
}

const LOADER_KEYS = ['unet_name', 'ckpt_name', 'lora_name']

/** The checkpoint and LoRA files a graph loads, sorted: the "model" part of a take's recipe. */
export function loaderFiles(graph: ComfyUIPrompt): string[] {
  const found = new Set<string>()
  for (const node of nodesOf(graph)) {
    for (const key of LOADER_KEYS) {
      const v = node.inputs?.[key]
      if (typeof v === 'string' && v && v !== 'None') found.add(v)
    }
  }
  return [...found].sort()
}
