import fs from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { listVoices, portraitPath, saveVoice } from '@/lib/audio/voices-store'
import { makeVoiceSamples, outputSource, scratchDir } from '@/lib/audio/voice-files'
import { CONSENT_TEXT, MAX_SAMPLE_S, MAX_UPLOAD_BYTES, UPLOAD_TOO_BIG, VOICE_WAYS, type Voice } from '@/lib/audio/voices'
import { portraitArgs } from '@/lib/audio/sample-ffmpeg'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'

/**
 * Saved voices. Not behind the proxy (an uploaded clip can pass Next's 10 MB cut, see proxy.ts), so every handler
 * runs the request guard itself.
 */
export async function GET(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  return NextResponse.json(listVoices())
}

const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
const tooBig = () => NextResponse.json({ error: UPLOAD_TOO_BIG }, { status: 413 })
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback)
const json = (v: FormDataEntryValue | null): Record<string, unknown> | null => {
  try { return typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : null } catch { return null }
}

/**
 * New voice (multipart): `how`, `name`, `consent`, `transcript?`, `description?` and its sound —
 * `file` + `start`/`end` (uploaded / recorded), `fromClip` = JSON `{file, start, end}` (a gallery clip, output-relative;
 * its portrait is the stretch's first frame) or `fromTake` = JSON `{file}` (a designed take, output-relative).
 * Every way but Describe needs the consent tick.
 */
export async function POST(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  // formData() holds the whole body in memory, and this route is outside the proxy's 10 MB cut: refuse a huge one first.
  if (Number(req.headers.get('content-length')) > MAX_UPLOAD_BYTES) return tooBig()
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return bad('Send multipart form data')
  }
  const how = String(form.get('how')) as Voice['how']
  if (!VOICE_WAYS.includes(how)) return bad(`A voice is made one of these ways: ${VOICE_WAYS.join(', ')}`)
  const name = String(form.get('name') ?? '').trim().slice(0, 60)
  if (!name) return bad('Give the voice a name')
  const consent = form.get('consent') === 'true'
  if (how !== 'described' && !consent) return bad(`Tick "${CONSENT_TEXT}" first`)

  const id = crypto.randomUUID()
  const tmp = scratchDir()
  try {
    let source: string | null = null
    let start = 0
    let end = MAX_SAMPLE_S
    let portraitAt: number | null = null
    if (how === 'described') {
      const take = json(form.get('fromTake'))
      source = typeof take?.file === 'string' ? outputSource(take.file) : null
    } else if (how === 'video') {
      const clip = json(form.get('fromClip'))
      source = typeof clip?.file === 'string' ? outputSource(clip.file) : null
      start = num(clip?.start, 0)
      end = num(clip?.end, start + MAX_SAMPLE_S)
      portraitAt = start
    } else {
      const file = form.get('file')
      if (file instanceof Blob) {
        if (file.size > MAX_UPLOAD_BYTES) return tooBig() // a chunked body names no length
        const ext = (file instanceof File ? path.extname(file.name) : '').replace(/[^.\w]/g, '') || '.bin'
        source = path.join(tmp, `upload${ext}`)
        fs.writeFileSync(source, Buffer.from(await file.arrayBuffer()))
      }
      start = num(form.get('start'), 0)
      end = num(form.get('end'), start + MAX_SAMPLE_S)
    }
    if (!source) return bad('No sound to make the voice from')
    if (!(end > start) || start < 0) return bad('Choose a stretch of the sound')

    let made: Awaited<ReturnType<typeof makeVoiceSamples>>
    try {
      made = await makeVoiceSamples(source, start, end, id)
    } catch (e) {
      return bad(`Could not read that sound: ${(e as Error).message}`)
    }
    if ('problem' in made) return bad(made.problem)

    let portrait = false
    if (portraitAt !== null) {
      fs.mkdirSync(path.dirname(portraitPath(id)), { recursive: true })
      portrait = await runFfmpeg(portraitArgs(source, portraitPath(id), portraitAt)).then(() => true, () => false)
    }
    const text = (k: string) => String(form.get(k) ?? '').trim() || undefined
    const voice: Voice = {
      id, name, how, description: text('description'), transcript: text('transcript'),
      sample: made.sample, h3Sample: made.h3Sample, portrait, consent, createdAt: Date.now(),
    }
    saveVoice(voice)
    return NextResponse.json(voice, { status: 201 })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
