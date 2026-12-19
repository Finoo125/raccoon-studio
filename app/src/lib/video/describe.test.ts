import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KREA2_TEXT_ENCODER, describeQuestion, cleanDescription, buildDescribePicturePrompt, clearAutoDescription, pickDescriber, takeDescription } from './describe'
import type { VideoGenerationParams } from '@/types/video-workflow'

describe('describe', () => {
  it('uses the encoder the Krea2 template loads', () => {
    const tpl = JSON.parse(readFileSync(join(__dirname, '../../../workflows/image_krea2.json'), 'utf8'))
    expect(tpl['k:clip'].inputs.clip_name).toBe(KREA2_TEXT_ENCODER)
  })
  it('asks a question per role, and an identity question for Swap head', () => {
    expect(describeQuestion('character', false)).toMatch(/hair[\s\S]*build[\s\S]*clothing/)
    expect(describeQuestion('outfit', false)).toMatch(/Ignore any person/)
    expect(describeQuestion('location', false)).toMatch(/Ignore any people/)
    expect(describeQuestion('style', false)).toMatch(/Do not name artists/)
    expect(describeQuestion('character', true)).toMatch(/face shape/)
    expect(describeQuestion(null, false)).toMatch(/main subject/)
  })
  it('cleanDescription keeps one clean sentence and drops reasoning or refusals', () => {
    expect(cleanDescription('  "A woman with silver hair."\n\nI hope this helps')).toBe('A woman with silver hair.')
    expect(cleanDescription('<think>hmm</think>A beach at sunset.')).toBe('A beach at sunset.')
    expect(cleanDescription("I'm sorry, I can't help with that.")).toBe('')
    expect(cleanDescription('Step 1: look at the picture')).toBe('')
    expect(cleanDescription('x'.repeat(900)).length).toBeLessThanOrEqual(500)
  })
  it('builds the built-in describer graph', () => {
    const wf = buildDescribePicturePrompt('me.png', 'Describe.')
    expect(wf['desc:clip']).toEqual({ class_type: 'CLIPLoader', inputs: { clip_name: KREA2_TEXT_ENCODER, type: 'krea2', device: 'default' } })
    expect(wf['desc:gen'].inputs).toMatchObject({ clip: ['desc:clip', 0], image: ['desc:img', 0], prompt: 'Describe.', thinking: true, 'sampling_mode.seed': 0 })
    expect(wf['desc:out']).toEqual({ class_type: 'PreviewAny', inputs: { source: ['desc:gen', 0] } })
  })
})

describe('cleanDescription — chatty answers', () => {
  it('skips a preamble that ends in a colon and the usual openers', () => {
    expect(cleanDescription('Here is a one-sentence description:\n\nA woman with silver hair.')).toBe('A woman with silver hair.')
    expect(cleanDescription("Here's the description: A beach at sunset.")).toBe('A beach at sunset.')
    expect(cleanDescription('Sure! A red bikini.')).toBe('')
    expect(cleanDescription('The user wants a description of the picture.')).toBe('')
    expect(cleanDescription('<think>still thinking about it')).toBe('')
  })
})

// Part 3 (spec 2026-11-30): Swap person describes its picture by itself, with whichever describer this PC has.
describe('the automatic describer', () => {
  it('asks Character Swap\'s head-to-toe question for a person', () => {
    expect(describeQuestion('body', false).startsWith('Describe this person from head to toe on one line: start with the gender')).toBe(true)
  })
  it('picks the user\'s describer, else the built-in one, else the first vision model', () => {
    expect(pickDescriber('ollama:llava', true, ['llava'])).toBe('ollama:llava')
    expect(pickDescriber('ollama:gone', true, [])).toBe('builtin')
    expect(pickDescriber('builtin', false, ['qwen2.5vl'])).toBe('ollama:qwen2.5vl')
    expect(pickDescriber(undefined, false, ['qwen2.5vl'])).toBe('ollama:qwen2.5vl')
    expect(pickDescriber(undefined, false, [])).toBeNull()
  })
  it('drops a late or stale description', () => {
    const p = { mode: 'edit', prompt: '', editVideoTask: 'swap-person', editPictures: ['l.png'] } as VideoGenerationParams
    expect(takeDescription(p, { file: 'l.png', text: 'woman, long hair' }).prompt).toBe('woman, long hair')
    const typed = { ...p, prompt: 'man, beard' }
    expect(takeDescription(typed, { file: 'l.png', text: 'woman, long hair' })).toBe(typed)
    const other = { ...p, editPictures: ['m.png'] }
    expect(takeDescription(other, { file: 'l.png', text: 'woman, long hair' })).toBe(other)
  })
  // Final review: the built-in describer can answer 120 s later, after the user moved on to another task.
  // Final review: a new picture must not inherit the old picture's description.
  it("clears the old picture's automatic description when the picture is replaced, never typed words", () => {
    const last = { file: 'a.png', text: 'woman, long hair' }
    const p = { mode: 'edit', prompt: 'woman, long hair', editVideoTask: 'swap-person', editPictures: ['b.png'] } as VideoGenerationParams
    expect(clearAutoDescription(p, last).prompt).toBe('')
    const typed = { ...p, prompt: 'man, beard' }
    expect(clearAutoDescription(typed, last)).toBe(typed)
    const same = { ...p, editPictures: ['a.png'] }
    expect(clearAutoDescription(same, last)).toBe(same)
    expect(clearAutoDescription(p, null)).toBe(p)
  })
  it('drops a description that arrives after the task changed', () => {
    const moved = { mode: 'edit', prompt: '', editVideoTask: 'new-sound', editPictures: ['l.png'] } as VideoGenerationParams
    expect(takeDescription(moved, { file: 'l.png', text: 'woman, long hair' })).toBe(moved)
  })
})
