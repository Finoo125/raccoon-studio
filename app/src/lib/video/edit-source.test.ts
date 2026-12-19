import { describe, it, expect } from 'vitest'
import { editSourceRef, editSourceUrl, framesFromDuration } from './edit-source'

describe('editSourceRef', () => {
  it('reads an output path with the annotation', () => {
    expect(editSourceRef('video/MinimaxH3/2026-09-06/a.mp4 [output]'))
      .toEqual({ filename: 'a.mp4', subfolder: 'video/MinimaxH3/2026-09-06', type: 'output' })
  })
  it('reads a bare input filename', () => {
    expect(editSourceRef('clip.mp4')).toEqual({ filename: 'clip.mp4', subfolder: '', type: 'input' })
  })
  it('refuses traversal', () => {
    expect(() => editSourceRef('../secret.mp4')).toThrow()
    expect(() => editSourceRef('a/../../b.mp4 [output]')).toThrow()
  })
})

describe('editSourceUrl', () => {
  it('points the proxy at the clip, gallery or upload', () => {
    expect(editSourceUrl('video/MinimaxH3/2026-09-06/a b.mp4 [output]'))
      .toBe('/api/comfyui/view?filename=a%20b.mp4&subfolder=video%2FMinimaxH3%2F2026-09-06&type=output')
    expect(editSourceUrl('clip.mp4')).toBe('/api/comfyui/view?filename=clip.mp4&subfolder=&type=input')
    expect(() => editSourceUrl('../secret.mp4')).toThrow()
  })
})

describe('framesFromDuration', () => {
  it('counts 24 fps frames without float drift', () => {
    expect(framesFromDuration(5.1666667)).toBe(124)
    expect(framesFromDuration(15.083333)).toBe(362)
    expect(framesFromDuration(15.083)).toBe(362) // ffprobe's millisecond rounding
    expect(framesFromDuration(5.199)).toBe(124) // never over-count: a guide one frame short loses 17
    expect(framesFromDuration(0)).toBe(0)
  })
})

import { editBlockReason } from './edit-source'

describe('editBlockReason', () => {
  const ok = { mode: 'edit', prompt: 'x', editSource: 'a.mp4', editSourceWidth: 864, editSourceHeight: 480, editSourceFrames: 124 } as const
  it('passes a probed, short clip', () => { expect(editBlockReason({ ...ok } as never)).toBeNull() })
  it('waits for the probe', () => { expect(editBlockReason({ ...ok, editSourceFrames: undefined } as never)).toMatch(/reading/) })
  it('asks for a clip', () => { expect(editBlockReason({ ...ok, editSource: undefined } as never)).toMatch(/clip/) })
  it('refuses a long clip with its length in the message', () => {
    expect(editBlockReason({ ...ok, editSourceFrames: 480 } as never)).toBe('This clip is 20.0 s. Cut a part of up to 15 seconds first.')
  })
  it('says nothing outside edit mode', () => { expect(editBlockReason({ ...ok, mode: 't2v', editSource: undefined } as never)).toBeNull() })
})

import { editInstallReason, refCheckpointReason, editHasInstruction, withEditKindChange, EDIT_FILES_UNKNOWN } from './edit-source'
import type { H3CheckpointId, VideoGenerationParams } from '@/types/video-workflow'

describe('editInstallReason', () => {
  const p = { mode: 'edit', editKind: 'vfx', h3Checkpoint: 'eros' } as never
  const all = { editReady: { vfx: true, style: true, head: true, person: true, ffp: true, viggle: true }, erosReady: true, ref2vReady: false }
  it('passes when the kind and the checkpoint it renders are installed', () => {
    expect(editInstallReason(p, all)).toBeNull()
  })
  it('names the missing edit LoRA', () => {
    expect(editInstallReason(p, { ...all, editReady: { ...all.editReady, vfx: false } })).toMatch(/Change something.*Models page/)
  })
  it('names the missing checkpoint — stock edits render the reference weights', () => {
    expect(editInstallReason({ mode: 'edit', editKind: 'vfx', h3Checkpoint: 'base' } as never, all)).toMatch(/reference model/)
  })
  it('says nothing outside edit mode', () => {
    expect(editInstallReason({ mode: 't2v' } as never, { ...all, editReady: { vfx: false, style: false, head: false, person: false, ffp: false, viggle: false } })).toBeNull()
  })
  it('checks the Hybrid file when the Hybrid is picked', () => {
    const hy = { mode: 'edit', editKind: 'vfx', h3Checkpoint: 'hybrid' } as never
    expect(editInstallReason(hy, { ...all, hybridReady: false })).toMatch(/Hybrid checkpoint/)
    expect(editInstallReason(hy, { ...all, hybridReady: true })).toBeNull()
  })
})

describe('refCheckpointReason', () => {
  const ready = { editReady: { vfx: true, style: true, head: true, person: true, ffp: true, viggle: true }, erosReady: true, ref2vReady: false, hybridReady: true }
  const ref = (h3Checkpoint: H3CheckpointId) => ({ prompt: 'x', mode: 'ref2v', durationSeconds: 10, fps: 24, seed: 1, h3Checkpoint }) as VideoGenerationParams
  it('lets reference mode render on Eros or the Hybrid without the stock ref2va file', () => {
    expect(refCheckpointReason(ref('eros'), ready)).toBeNull()
    expect(refCheckpointReason(ref('hybrid'), ready)).toBeNull()
  })
  it('says what to install when the Standard pick has no ref2va file', () => {
    expect(refCheckpointReason(ref('base'), ready)).toMatch(/^Reference mode on the Standard checkpoint needs/)
  })
  it('names the picked file when that one is missing', () => {
    expect(refCheckpointReason(ref('eros'), { ...ready, erosReady: false })).toMatch(/10Eros/)
  })
  it('names the SparseRef15 checkpoint when it is missing, and needs nothing else', () => {
    expect(refCheckpointReason(ref('sparseref'), ready)).toBe('Install the SparseRef15 checkpoint on the Models page first.')
    expect(refCheckpointReason(ref('sparseref'), { ...ready, erosReady: false, hybridReady: false, sparserefReady: true })).toBeNull()
  })
})

describe('swap head', () => {
  const p = { prompt: 'x', mode: 'edit', durationSeconds: 5, fps: 24, seed: 1, editSource: 'a.mp4', editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 192, editKind: 'head' } as VideoGenerationParams
  const ready = { editReady: { vfx: true, style: true, head: true, person: true, ffp: true, viggle: true }, erosReady: true, ref2vReady: true }
  it('head needs a face picture', () => {
    expect(editBlockReason(p)).toMatch(/face picture/)
    expect(editBlockReason({ ...p, editPictures: ['f.png'] })).toBeNull()
  })
  it('needs its LoRA', () => {
    expect(editInstallReason({ ...p, editPictures: ['f.png'] }, { ...ready, editReady: { ...ready.editReady, head: false } })).toMatch(/Swap head/)
  })
})

describe('first frame', () => {
  const p = { prompt: 'x', mode: 'edit', durationSeconds: 5, fps: 24, seed: 1, editSource: 'a.mp4', editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 192, editKind: 'vfx', editFirstFrame: 'f.png' } as VideoGenerationParams
  it('needs the FFP LoRA', () => {
    const ready = { editReady: { vfx: true, style: true, head: true, person: true, ffp: false, viggle: true }, erosReady: true, ref2vReady: true }
    expect(editInstallReason(p, ready)).toMatch(/first-frame file/)
    expect(editInstallReason(p, { ...ready, editReady: { ...ready.editReady, ffp: true } })).toBeNull()
  })
})

describe('loose', () => {
  const p = { prompt: 'x', mode: 'edit', durationSeconds: 5, fps: 24, seed: 1, editSource: 'a.mp4', editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 192, editFollow: 'loose', editKind: 'head' } as VideoGenerationParams
  const none = { editReady: { vfx: false, style: false, head: false, person: false, ffp: false, viggle: false }, erosReady: true, ref2vReady: true }
  it('loose needs no LoRA', () => {
    expect(editInstallReason(p, none)).toBeNull()
    expect(editInstallReason({ ...p, editFollow: 'exact', editKind: 'vfx' }, none)).toMatch(/Change something/)
  })
  it('a loose head swap needs no face picture', () => {
    expect(editBlockReason(p)).toBeNull()
  })
})

describe('review fixes (phase 2b/3)', () => {
  const p = { prompt: '', mode: 'edit', durationSeconds: 5, fps: 24, seed: 1, editSource: 'a.mp4', editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 192 } as VideoGenerationParams
  it('Swap head may Generate with an empty instruction when the face is described', () => {
    expect(editHasInstruction({ ...p, prompt: '  ' })).toBe(false)
    expect(editHasInstruction({ ...p, prompt: 'x' })).toBe(true)
    expect(editHasInstruction({ ...p, editKind: 'head', editPictures: ['f.png'], editPictureNotes: ['man, forties'] })).toBe(true)
    expect(editHasInstruction({ ...p, editKind: 'head', editPictures: ['f.png'] })).toBe(false)
    // Loosely is never a head swap, so a leftover face note does not count.
    expect(editHasInstruction({ ...p, editKind: 'head', editFollow: 'loose', editPictures: ['f.png'], editPictureNotes: ['man'] })).toBe(false)
  })
  it('a kind or follow change that flips Swap head clears the descriptions (different question)', () => {
    const base = { ...p, editKind: 'head' as const, editPictures: ['f.png'], editPictureNotes: ['face only'] }
    expect(withEditKindChange(base, { editKind: 'vfx' }).editPictureNotes).toBeUndefined()
    expect(withEditKindChange(base, { editFollow: 'loose' }).editPictureNotes).toBeUndefined()
    expect(withEditKindChange({ ...base, editKind: 'vfx' }, { editKind: 'style' }).editPictureNotes).toEqual(['face only'])
    expect(withEditKindChange(base, { editKind: 'vfx' }).editKind).toBe('vfx')
  })
  it('with no edit LoRA, Exactly points at Loosely', () => {
    const none = { editReady: { vfx: false, style: false, head: false, person: false, ffp: false, viggle: false }, erosReady: true, ref2vReady: true }
    expect(editInstallReason({ ...p, editKind: 'vfx' }, none)).toMatch(/Loosely/)
  })
})

import { editRenderSeconds } from './edit-source'

describe('clip facts for the Edit page', () => {
  const clip = { mode: 'edit', prompt: 'x', editSource: 'a.mp4', editSourceWidth: 720, editSourceHeight: 1280 } as VideoGenerationParams
  it('says how long an edit of the clip renders', () => {
    expect(editRenderSeconds({ editSourceFrames: 230 })).toBeCloseTo(226 / 24, 5)   // 230 → 226 on the 17k+5 grid
    expect(editRenderSeconds({ editSourceFrames: 400 })).toBeNull()
  })
  it('asks for a part of a long clip, and says when the clip is gone', () => {
    expect(editBlockReason({ ...clip, editSourceFrames: 1008 })).toBe('This clip is 42.0 s. Cut a part of up to 15 seconds first.')
    expect(editBlockReason({ ...clip, editSourceFrames: undefined }, 'gone')).toBe('This clip is gone from the Gallery. Pick another step or another clip.')
    expect(editBlockReason({ ...clip, editSourceFrames: undefined })).toBe('Still reading the clip…')
  })
})

import { clipSourceFromUrl } from './edit-source'

describe('clipSourceFromUrl', () => {
  it("reads a finished clip's player URL as a clip to edit", () => {
    expect(clipSourceFromUrl('/api/comfyui/view?filename=x.mp4&subfolder=video%2FMinimaxH3%2F2026-11-28&type=output')).toBe('video/MinimaxH3/2026-11-28/x.mp4 [output]')
    expect(clipSourceFromUrl('/nothing')).toBeNull()
  })
})

import { editFilesListed } from './edit-source'
import { H3_EDIT, H3_EDIT_FFP_LORA } from '@/lib/workflows/minimax-h3'

// Found 2026-11-29: until ComfyUI's LoRA list had answered (and for good while ComfyUI was off), every task on Edit
// Video was greyed with "Needs the edit file: download it below". A list that could not be read is unknown, not empty.
describe('editFilesListed', () => {
  it('a list that could not be read is unknown, never "nothing installed"', () => {
    expect(editFilesListed(undefined)).toBeNull()
    expect(editFilesListed({ error: 'ComfyUI is not running' })).toBeNull()
  })
  it('reads which edit files a list holds', () => {
    expect(editFilesListed([H3_EDIT.vfx.lora, `sub/${H3_EDIT_FFP_LORA}`, 'other.safetensors'])).toEqual({ vfx: true, style: false, head: false, person: false, ffp: true, viggle: false })
    expect(editFilesListed([])).toEqual({ vfx: false, style: false, head: false, person: false, ffp: false, viggle: false })
  })
  it('reads the Viggle file, and unknown counts as installed', () => {
    expect(editFilesListed(['viggle_remake_edit_comfyui.safetensors'])?.viggle).toBe(true)
    expect(EDIT_FILES_UNKNOWN.viggle).toBe(true)
  })
})

describe('the Swap person file', () => {
  const all = { editReady: { ...EDIT_FILES_UNKNOWN }, erosReady: true, ref2vReady: true, prismReady: true }
  it('is read from ComfyUI\'s LoRA list and unknown counts as installed', () => {
    expect(editFilesListed(['minimax_h3_character_swap_v1.1_ref2va_fro.safetensors'])?.person).toBe(true)
    expect(editFilesListed([])?.person).toBe(false)
    expect(EDIT_FILES_UNKNOWN.person).toBe(true)
  })
  it('is named when Swap person needs it', () => {
    const p = { mode: 'edit', editVideoTask: 'swap-person', h3Checkpoint: 'prism' } as never
    expect(editInstallReason(p, { ...all, editReady: { ...EDIT_FILES_UNKNOWN, person: false } })).toMatch(/"Swap person"/)
    expect(editInstallReason(p, all)).toBeNull()
  })
})

describe('editRenderSeconds and New sound', () => {
  // New sound delivers the original clip whole (its picture untouched): no snapped-down length to warn about.
  it('says New sound delivers the whole clip', () => {
    expect(editRenderSeconds({ editSourceFrames: 48 })).toBeCloseTo(39 / 24, 6)
    expect(editRenderSeconds({ editSourceFrames: 48, editVideoTask: 'new-sound' })).toBeCloseTo(48 / 24, 6)
  })
})

// Final review (2026-11-30): New sound renders a plain pass of the picked checkpoint with no edit LoRA, so it never
// waits for an edit file, nor for the reference model on Standard; a checkpoint that is missing still blocks it.
describe('New sound needs no edit file', () => {
  const none = { editReady: { vfx: false, style: false, head: false, person: false, ffp: false, viggle: false }, erosReady: true, ref2vReady: false, prismReady: true }
  it('is not blocked by a missing edit LoRA or reference model', () => {
    expect(editInstallReason({ mode: 'edit', editVideoTask: 'new-sound', h3Checkpoint: 'prism' } as never, none)).toBeNull()
    expect(editInstallReason({ mode: 'edit', editVideoTask: 'new-sound', h3Checkpoint: 'base' } as never, none)).toBeNull()
    expect(editInstallReason({ mode: 'edit', editVideoTask: 'new-sound', h3Checkpoint: 'prism', editFollow: 'loose' } as never, none)).toBeNull()
  })
  it('still needs the picked checkpoint', () => {
    expect(editInstallReason({ mode: 'edit', editVideoTask: 'new-sound', h3Checkpoint: 'prism' } as never, { ...none, prismReady: false })).toMatch(/PRISM checkpoint/)
  })
})
