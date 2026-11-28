import { describe, it, expect } from 'vitest'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { buildCutOutPrompt, buildPictureFaceSwapPrompt, buildPictureUpscalePrompt, editToolPrompt, BIREFNET_FILE, EDIT_TOOL_PREFIX } from './picture-tools'
import { getWorkflow } from './index'
import type { GenerationParams } from '@/types/workflow'

type Node = { class_type: string; inputs: Record<string, unknown> }
const nodes = (g: ComfyUIPrompt) => Object.entries(g) as [string, Node][]
const ofClass = (g: ComfyUIPrompt, cls: string) => nodes(g).filter(([, n]) => n.class_type === cls)

/** Every node id the save's `images` input reaches, walking upstream through every link. */
function upstream(g: ComfyUIPrompt, id: string, seen = new Set<string>()): Set<string> {
  for (const v of Object.values((g[id] as Node).inputs)) {
    if (Array.isArray(v) && typeof v[0] === 'string' && g[v[0]] && !seen.has(v[0])) {
      seen.add(v[0])
      upstream(g, v[0], seen)
    }
  }
  return seen
}

describe('buildPictureFaceSwapPrompt', () => {
  const g = buildPictureFaceSwapPrompt('film/0b6c2c1e-1111-4222-8333-944455556666/a.png [output]', 'film/mara-face.png')

  it('face swap: the swap feeds the save', () => {
    const [[saveId, save]] = ofClass(g, 'SaveImage')
    expect(save.inputs.filename_prefix).toBe('FaceSwap_')
    const reach = upstream(g, saveId)
    const [[swapId]] = ofClass(g, 'ReActorFaceSwap')
    expect(reach.has(swapId)).toBe(true)
    const picture = ofClass(g, 'LoadImage').find(([, n]) => n.inputs.image === 'film/0b6c2c1e-1111-4222-8333-944455556666/a.png [output]')
    expect(picture && reach.has(picture[0])).toBe(true)
  })

  it('face swap: the face file is the swap source', () => {
    const [[, swap]] = ofClass(g, 'ReActorFaceSwap')
    const [sourceId] = swap.inputs.source_image as [string, number]
    expect((g[sourceId] as Node).inputs.image).toBe('film/mara-face.png')
    expect(swap.inputs.swap_model).toBe('inswapper_128.onnx')
  })
})

describe('buildPictureUpscalePrompt', () => {
  it('upscale: net 1.5x', () => {
    const g = buildPictureUpscalePrompt('film/a.png')
    const [[, loader]] = ofClass(g, 'UpscaleModelLoader')
    expect(loader.inputs.model_name).toBe('4x-UltraSharp.pth')
    const [[, scale]] = ofClass(g, 'ImageScaleBy')
    expect(scale.inputs.scale_by).toBe(1.5 / 4)
    const [[saveId, save]] = ofClass(g, 'SaveImage')
    expect(save.inputs.filename_prefix).toBe('Upscale_')
    const reach = upstream(g, saveId)
    for (const cls of ['LoadImage', 'UpscaleModelLoader', 'ImageUpscaleWithModel', 'ImageScaleBy']) {
      expect(reach.has(ofClass(g, cls)[0][0])).toBe(true)
    }
    expect(ofClass(g, 'LoadImage')[0][1].inputs.image).toBe('film/a.png')
  })

  // LoadImage hands the alpha out as its MASK (1 − alpha); joined back, a cut-out stays see-through.
  // JoinImageWithAlpha resizes the mask to the image, and a picture without alpha comes out opaque.
  it('upscale: keeps the picture transparency', () => {
    const g = buildPictureUpscalePrompt('film/a.png')
    const [[loadId]] = ofClass(g, 'LoadImage')
    const [[joinId, join]] = ofClass(g, 'JoinImageWithAlpha')
    expect(join.inputs.image).toEqual([ofClass(g, 'ImageScaleBy')[0][0], 0])
    expect(join.inputs.alpha).toEqual([loadId, 1])
    expect(ofClass(g, 'SaveImage')[0][1].inputs.images).toEqual([joinId, 0])
  })

  it('upscale: another factor', () => {
    const [[, scale]] = ofClass(buildPictureUpscalePrompt('film/a.png', 2), 'ImageScaleBy')
    expect(scale.inputs.scale_by).toBe(0.5)
  })
})

describe('buildCutOutPrompt', () => {
  // ComfyUI's own utility_birefnet_remove_background template: JoinImageWithAlpha takes 1 - mask, hence InvertMask.
  it('cuts the subject out onto a see-through background', () => {
    const g = buildCutOutPrompt('a.png')
    const [[loadId, load]] = ofClass(g, 'LoadImage')
    expect(load.inputs.image).toBe('a.png')
    const [[modelId, model]] = ofClass(g, 'LoadBackgroundRemovalModel')
    expect(model.inputs.bg_removal_name).toBe(BIREFNET_FILE.name)
    const [[rmId, rm]] = ofClass(g, 'RemoveBackground')
    expect(rm.inputs).toEqual({ bg_removal_model: [modelId, 0], image: [loadId, 0] })
    const [[invId, inv]] = ofClass(g, 'InvertMask')
    expect(inv.inputs.mask).toEqual([rmId, 0])
    // White under the see-through part: JoinImageWithAlpha keeps every RGB pixel, and an edit model reads
    // RGB only, so the next edit of a cut-out brought the old background back (live leg, 2026-11-25).
    const [[bgId, bg]] = ofClass(g, 'MaskToImage')
    expect(bg.inputs.mask).toEqual([invId, 0])
    const [[blendId, blend]] = ofClass(g, 'ImageBlend')
    expect(blend.inputs).toEqual({ image1: [loadId, 0], image2: [bgId, 0], blend_factor: 1, blend_mode: 'screen' })
    const [[joinId, join]] = ofClass(g, 'JoinImageWithAlpha')
    expect(join.inputs).toEqual({ image: [blendId, 0], alpha: [invId, 0] })
    const [[, save]] = ofClass(g, 'SaveImage')
    expect(save.inputs).toEqual({ images: [joinId, 0], filename_prefix: 'CutOut_' })
  })
})

describe('editToolPrompt', () => {
  const area = { prompt: '', seed: 1, width: 1, height: 1, qwenReferences: ['a.png', 'b.png'], editWhere: 'area', editMask: 'm.png', editBox: { x: 0, y: 0, w: 10, h: 10 } } as GenerationParams
  // Review Focus 3: a tool renders the whole picture once, whatever Where says.
  it('upscales picture 1 by 1.5x into the edit folder, with no area pass', () => {
    const g = editToolPrompt({ ...area, editTask: 'upscale' })!
    expect(Object.keys(g).some((k) => k.startsWith('ea:'))).toBe(false)
    expect(ofClass(g, 'ImageScaleBy')[0][1].inputs.scale_by).toBe(1.5 / 4)
    expect(ofClass(g, 'LoadImage')[0][1].inputs.image).toBe('a.png')
    expect(ofClass(g, 'SaveImage')[0][1].inputs.filename_prefix).toBe(`${EDIT_TOOL_PREFIX}Upscale_`)
    expect(EDIT_TOOL_PREFIX.startsWith('images/EDIT/')).toBe(true)
  })
  it('is nothing for a task a model renders', () => expect(editToolPrompt({ ...area, editTask: 'change' })).toBeNull())
  it('routes before any edit model builds', () => {
    const p = { ...area, editTask: 'cut-out' } as GenerationParams
    expect(getWorkflow('moss-edit')!.buildPrompt(p)).toStrictEqual(buildCutOutPrompt('a.png', `${EDIT_TOOL_PREFIX}CutOut_`))
  })
})

