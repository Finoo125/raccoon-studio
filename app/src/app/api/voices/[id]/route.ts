import fs from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { deleteVoice, getVoice, portraitPath, updateVoice } from '@/lib/audio/voices-store'
import { outputSource, removeInputs, scratchDir } from '@/lib/audio/voice-files'
import { portraitArgs } from '@/lib/audio/sample-ffmpeg'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'

type Ctx = { params: Promise<{ id: string }> }

/**
 * Rename (`{ name }`) or give a portrait: JSON `{ portraitFrom: { file, at? } }` (a gallery picture or clip,
 * output-relative) or multipart `portrait` (a picture file). Not behind the proxy (see ../route.ts).
 */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const { id } = await params
  if (!getVoice(id)) return NextResponse.json({ error: 'No such voice' }, { status: 404 })
  const multipart = req.headers.get('content-type')?.startsWith('multipart/') ?? false
  const form = multipart ? await req.formData().catch(() => null) : null
  const body = multipart ? null : ((await req.json().catch(() => null)) as { name?: unknown; portraitFrom?: { file?: unknown; at?: unknown } } | null)

  const name = String((form ? form.get('name') : body?.name) ?? '').trim().slice(0, 60)
  if (name) updateVoice(id, { name })

  let source: string | null = null
  let at = 0
  const tmp = scratchDir()
  try {
    const upload = form?.get('portrait')
    if (upload instanceof Blob) {
      source = path.join(tmp, 'portrait')
      fs.writeFileSync(source, Buffer.from(await upload.arrayBuffer()))
    } else if (typeof body?.portraitFrom?.file === 'string') {
      source = outputSource(body.portraitFrom.file)
      at = Math.max(0, Number(body.portraitFrom.at) || 0)
    }
    if (source) {
      fs.mkdirSync(path.dirname(portraitPath(id)), { recursive: true })
      try {
        await runFfmpeg(portraitArgs(source, portraitPath(id), at))
      } catch (e) {
        return NextResponse.json({ error: `Could not read that picture: ${(e as Error).message}` }, { status: 400 })
      }
      updateVoice(id, { portrait: true })
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  return NextResponse.json(getVoice(id))
}

/** The voice, its portrait and both samples. Clips already made keep their sound. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const v = deleteVoice((await params).id)
  if (!v) return NextResponse.json({ error: 'No such voice' }, { status: 404 })
  removeInputs([v.sample, v.h3Sample])
  return new NextResponse(null, { status: 204 })
}
