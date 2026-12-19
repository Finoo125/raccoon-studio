import { describe, it, expect } from 'vitest'
import { minimaxH3Workflow, H3_EDIT } from './minimax-h3'
import { markJobFields } from '@/lib/video/edit-marks'
import type { ComfyUIPrompt } from '@/types/comfyui'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { addGreenFill, csPrompt, MT_PROMPT, mtFfpPrompt, setEditPrompt, soundOnlyGraph, swapEditLora, VIGGLE_PROMPTS, VIGGLE_SIGMAS, viggleGraph, windowPlan } from './edit-new-tasks-legs'

const F = {
  ...minimaxH3Workflow.defaultParams, mode: 'edit', videoModel: 'minimax-h3', h3Checkpoint: 'prism', seed: 31,
  editSource: 'edit-video-walk.mp4', editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 124, editSourceHasAudio: true,
  editSourceFps: 24, vramMode: 'medium', editVideoTask: 'remove', editKind: 'vfx', prompt: 'the woman', lora1: '', lora2: '', lora3: '', lora4: '',
} as VideoGenerationParams
const build = (p: Partial<VideoGenerationParams> = {}) => minimaxH3Workflow.buildPrompt({ ...F, ...p }) as ComfyUIPrompt
const of = (wf: ComfyUIPrompt, cls: string) => Object.entries(wf).filter(([, n]) => n.class_type === cls)
const node = (wf: ComfyUIPrompt, ref: unknown) => wf[(ref as [string, number])[0]]
const marked = () => markJobFields(
  [{ frame: 0, image: 'still.png', mask: 'mask.png' }],
  { file: 'track.mkv [output]', overlay: '', shares: [], signature: 's' }, true, 16, 12,
)

describe('swapEditLora', () => {
  it('replaces the edit LoRA and throws on a graph without it', () => {
    const wf = swapEditLora(build(), H3_EDIT.vfx.lora, 'x.safetensors')
    const names = of(wf, 'LoraLoaderModelOnly').map(([, n]) => n.inputs.lora_name)
    expect(names).toContain('x.safetensors')
    expect(names).not.toContain(H3_EDIT.vfx.lora)
    expect(() => swapEditLora(wf, H3_EDIT.vfx.lora, 'y.safetensors')).toThrow(/no LoRA/)
  })
})

describe('setEditPrompt', () => {
  it('sets every reference conditioning', () => {
    const wf = setEditPrompt(build({ editSourceFrames: 362 }), 'hello')
    const conds = of(wf, 'MiniMaxH3ReferenceToVideo')
    expect(conds.length).toBeGreaterThan(1)
    for (const [, n] of conds) expect(n.inputs.prompt).toBe('hello')
    expect(() => setEditPrompt({ a: { class_type: 'X', inputs: {} } } as ComfyUIPrompt, 'hi')).toThrow()
  })
})

describe('addGreenFill', () => {
  it('covers every part', () => {
    for (const frames of [124, 362]) {
      const wf = addGreenFill(build({ editSourceFrames: frames, editPictures: ['clean.png'] }), { track: 'track.mkv [output]' })
      const guides = of(wf, 'MiniMaxH3AddGuide')
      expect(guides.length).toBe(frames === 124 ? 1 : of(wf, 'MiniMaxH3ReferenceToVideo').length)
      for (const [, g] of guides) {
        const comp = node(wf, g.inputs.image)
        expect(comp.class_type).toBe('ImageCompositeMasked')
        const src = node(wf, comp.inputs.destination)
        expect(src.class_type).toBe('VHS_LoadVideo')
        expect(src.inputs.video).toBe('edit-video-walk.mp4')
        const empty = node(wf, comp.inputs.source)
        expect(empty).toMatchObject({ class_type: 'EmptyImage', inputs: { color: 65280, width: src.inputs.custom_width, height: src.inputs.custom_height, batch_size: src.inputs.frame_load_cap } })
        const grow = node(wf, comp.inputs.mask)
        expect(grow).toMatchObject({ class_type: 'GrowMask', inputs: { expand: 5 } })
        const track = node(wf, node(wf, node(wf, grow.inputs.mask).inputs.mask).inputs.image)
        expect(track.inputs).toMatchObject({
          video: 'track.mkv [output]', skip_first_frames: src.inputs.skip_first_frames, frame_load_cap: src.inputs.frame_load_cap,
          custom_width: src.inputs.custom_width, custom_height: src.inputs.custom_height,
        })
        const cond = node(wf, g.inputs.positive)
        const half = node(wf, cond.inputs['ref_videos.ref_video_0'])
        expect(half).toMatchObject({ class_type: 'ImageScale', inputs: { width: Number(src.inputs.custom_width) / 2, height: Number(src.inputs.custom_height) / 2 } })
        expect(half.inputs.image).toEqual(g.inputs.image)
      }
      const skips = guides.map(([, g]) => node(wf, node(wf, g.inputs.image).inputs.destination).inputs.skip_first_frames)
      expect(new Set(skips).size).toBe(guides.length)
    }
  })

  it("leaves the marked area's source alone", () => {
    const wf = addGreenFill(build({ ...marked(), editPictures: ['clean.png'] }), { track: 'track.mkv [output]' })
    const [, region] = of(wf, 'RaccoonH3MaskedRegion')[0]
    expect(node(wf, region.inputs.images)).toMatchObject({ class_type: 'VHS_LoadVideo', inputs: { video: 'edit-video-walk.mp4' } })
    const paste = of(wf, 'ImageCompositeMasked').find(([, n]) => n._meta?.title === 'Paste the mark onto the clip')![1]
    expect(node(wf, paste.inputs.destination)).toMatchObject({ class_type: 'VHS_LoadVideo', inputs: { video: 'edit-video-walk.mp4' } })
  })
})

describe('windowPlan', () => {
  it('cuts 56-frame windows with 39 frames of history', () => {
    const plan = windowPlan(124)
    expect(plan.map((c) => c.start)).toEqual([0, 17, 34, 51, 68])
    expect(plan.every((c) => c.frames === 56)).toBe(true)
    expect(plan.map((c) => c.overlap)).toEqual([0, 39, 39, 39, 39])
    expect(plan.reduce((n, c) => n + c.frames - c.overlap, 0)).toBe(124)
  })
  it('refuses windows that never move forward instead of looping forever (B-16)', () => {
    expect(() => windowPlan(124, 39, 39)).toThrow('longer than their overlap')
    expect(() => windowPlan(124, 20, 39)).toThrow('longer than their overlap')
  })
})

describe('soundOnlyGraph', () => {
  it("keeps H3's own sound and pins the picture", () => {
    const wf = soundOnlyGraph({ clip: 'edit-video-walk.mp4', size: { w: 608, h: 1056 }, frames: 124, seed: 31, prompt: 'p', prefix: 'round/sound' })
    const [, cond] = [...of(wf, 'MiniMaxH3ImageToVideo'), ...of(wf, 'MiniMaxH3ReferenceToVideo')][0]
    expect(cond.inputs).toMatchObject({ width: 608, height: 1056, length: 124, prompt: 'p' })
    const [, sampler] = of(wf, 'SamplerCustomAdvanced')[0]
    const region = node(wf, sampler.inputs.latent_image)
    expect(region.class_type).toBe('RaccoonH3MaskedRegion')
    expect(node(wf, region.inputs.mask)).toMatchObject({ class_type: 'SolidMask', inputs: { value: 0, width: 608, height: 1056 } })
    expect(node(wf, region.inputs.images)).toMatchObject({ class_type: 'VHS_LoadVideo', inputs: { video: 'edit-video-walk.mp4', frame_load_cap: 124 } })
    const [, video] = of(wf, 'CreateVideo')[0]
    expect(node(wf, video.inputs.audio).class_type).toBe('VAEDecodeAudio')
    expect(of(wf, 'MiniMaxH3AddGuide')).toHaveLength(0)
    const edits = Object.values(H3_EDIT).map((e) => e.lora)
    expect(of(wf, 'LoraLoaderModelOnly').some(([, n]) => edits.includes(n.inputs.lora_name as never))).toBe(false)
    expect(of(wf, 'SaveVideo')[0][1].inputs.filename_prefix).toBe('round/sound')
  })
})

describe('csPrompt', () => {
  it('fills the template', () => {
    const p = csPrompt('woman, platinum hair, slim build, black bikini.\n')
    expect(p.startsWith('body_swap:')).toBe(true)
    expect(p).toContain('<Picture 1>')
    expect(p).toContain('the woman, platinum hair, slim build, black bikini shown in <Picture 1>')
    expect(p).not.toContain('{details}')
    expect(p).not.toMatch(/\n/)
  })
})

describe('batch 2 legs', () => {
  const of2 = (wf: ComfyUIPrompt, cls: string) => Object.entries(wf).filter(([, n]) => n.class_type === cls)
  const v = (lora: string | null) => viggleGraph({
    clip: 'edit-video-walk.mp4', frames: 124, shortEdge: 608, edited: 'frame.png', prompt: VIGGLE_PROMPTS.jacket, seed: 31,
    unet: 'PRISM_DMAD_PDMD_int8.safetensors', lora, prefix: 'round/v',
  })

  it('viggleGraph puts the bypass LoRA between the UNet and Keyframe Until only when given', () => {
    const wf = v('viggle_remake_edit_comfyui.safetensors')
    const [, until] = of2(wf, 'RemakeKeyframeUntil')[0]
    const lora = wf[(until.inputs.model as [string, number])[0]]
    expect(lora).toMatchObject({ class_type: 'LoraLoaderBypassModelOnly', inputs: { lora_name: 'viggle_remake_edit_comfyui.safetensors', strength_model: 1 } })
    expect(wf[(lora.inputs.model as [string, number])[0]].class_type).toBe('UNETLoader')
    expect(until.inputs.keyframe_until).toBe(0.9)
    const bare = v(null)
    expect(of2(bare, 'LoraLoaderBypassModelOnly')).toHaveLength(0)
    expect(bare[(of2(bare, 'RemakeKeyframeUntil')[0][1].inputs.model as [string, number])[0]].class_type).toBe('UNETLoader')
  })

  it('viggleGraph pins a second edited frame at the last frame and names it in the prompt', () => {
    const wf = viggleGraph({
      clip: 'edit-video-walk.mp4', frames: 124, shortEdge: 608, edited: 'frame.png', edited2: 'last.png', until: 0.5,
      prompt: VIGGLE_PROMPTS.jacket, seed: 31, unet: 'PRISM_DMAD_PDMD_int8.safetensors', lora: 'x.safetensors', prefix: 'round/v',
    })
    const [, cond] = of2(wf, 'RemakeConditioning')[0]
    expect(cond.inputs.pins).toBe('0 123')
    expect(wf[(cond.inputs.ref_2 as [string, number])[0]]).toMatchObject({ class_type: 'LoadImage', inputs: { image: 'last.png' } })
    expect(cond.inputs.prompt).toContain('<Picture 2> (target keyframe)')
    expect(cond.inputs.prompt).toContain('At 00:05.125 the scene matches <Picture 2>.')
    expect(of2(wf, 'RemakeKeyframeUntil')[0][1].inputs.keyframe_until).toBe(0.5)
  })

  it('viggleGraph pins the edited frame at frame 0 and runs the edit sigmas', () => {
    const wf = v('x.safetensors')
    const [condId, cond] = of2(wf, 'RemakeConditioning')[0]
    expect(cond.inputs).toMatchObject({ pins: '0', frames: 124, short_edge: 608, prompt: VIGGLE_PROMPTS.jacket })
    expect(wf[(cond.inputs.ref_1 as [string, number])[0]]).toMatchObject({ class_type: 'LoadImage', inputs: { image: 'frame.png' } })
    expect(of2(wf, 'ManualSigmas')[0][1].inputs.sigmas).toBe(VIGGLE_SIGMAS)
    expect(of2(wf, 'KSamplerSelect')[0][1].inputs.sampler_name).toBe('euler')
    const [, sampler] = of2(wf, 'SamplerCustomAdvanced')[0]
    expect(sampler.inputs.latent_image).toEqual([condId, 1])
    expect(wf[(sampler.inputs.noise as [string, number])[0]].class_type).toBe('RemakeNoise')
    expect(of2(wf, 'SaveVideo')[0][1].inputs.filename_prefix).toBe('round/v')
  })

  it('the prompts', () => {
    for (const p of Object.values(VIGGLE_PROMPTS)) {
      const at = ['subject_definitions:', 'summary:', 'retention_analysis:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:'].map((s) => p.indexOf(s))
      expect(at.every((i) => i >= 0)).toBe(true)
      expect([...at].sort((a, b) => a - b)).toEqual(at)
      expect(p).toContain('<Video 1>')
      expect(p).toContain('<Picture 1>')
    }
    expect(MT_PROMPT.startsWith('motion_transfer:')).toBe(true)
    expect(mtFfpPrompt('Change her hoodie, keeping her pose.')).toMatch(/^vfx_edit: Change her hoodie, keeping her pose\. <Picture 1> is the edited first frame of the video: propagate/)
  })
})
