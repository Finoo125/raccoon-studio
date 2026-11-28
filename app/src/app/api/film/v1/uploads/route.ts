import fs from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { getComfyUIBase, getComfyUIDir } from '@/lib/comfyui/server-state'
import { imageId } from '@/lib/gallery/scanner'

const PICTURE = ['png', 'jpg', 'jpeg', 'webp']
const SOUND = ['wav', 'mp3', 'flac', 'ogg', 'm4a']
const CLIP = ['mp4', 'webm', 'mov', 'mkv', 'm4v']

/** Local date as ComfyUI writes it into gallery folders (%year%-%month%-%day%). */
const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

interface Kind { ext: string[]; type: 'input' | 'output'; subfolder: (ext: string) => string; name: (base: string) => string }
const uuid = () => crypto.randomUUID()
/** A caller's file name as a gallery file name: word characters and dashes only. */
const readable = (base: string) => base.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'FilmStudio'

/**
 * Where each kind of upload goes in ComfyUI, and what it may be. Pictures,
 * sounds and reference videos are read from input/ (LoadImage, LoadAudio, the
 * reference loaders); a clip to Continue, Edit or finish is read from output/
 * (the ` [output]` annotation Continue and Edit already use). Those get a fresh
 * UUID name, so a caller's file name never reaches a path. `gallery` saves into
 * Raccoon's gallery (a FilmStudio folder it scans) under a readable name;
 * ComfyUI adds " (1)" rather than overwrite.
 */
const KINDS: Record<string, Kind> = {
  image: { ext: PICTURE, type: 'input', subfolder: () => 'film', name: uuid },
  audio: { ext: SOUND, type: 'input', subfolder: () => 'film', name: uuid },
  video: { ext: CLIP, type: 'input', subfolder: () => 'film', name: uuid },
  clip: { ext: CLIP, type: 'output', subfolder: () => 'film/uploads', name: uuid },
  gallery: {
    ext: [...PICTURE, ...CLIP], type: 'output', name: readable,
    subfolder: (ext) => `${CLIP.includes(ext) ? 'video' : 'images'}/FilmStudio/${today()}`,
  },
}

/**
 * Film Studio's files into ComfyUI: multipart `file` + `kind` → `{ file }`, the
 * value a render request names (`kind=gallery` also gives the gallery `id`).
 * Not behind the proxy (Next cuts a proxied body at 10 MB, see proxy.ts), so it
 * runs the request guard itself.
 */
export async function POST(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Send multipart form data: file + kind' }, { status: 400 })
  }
  const file = form.get('file')
  const kindName = String(form.get('kind'))
  // Own keys only: `constructor` or `toString` must not reach Object's prototype.
  const kind = Object.hasOwn(KINDS, kindName) ? KINDS[kindName] : undefined
  if (!(file instanceof File) || !kind) {
    return NextResponse.json({ error: `Need a file and a kind (${Object.keys(KINDS).join(', ')})` }, { status: 400 })
  }
  const ext = path.extname(file.name).slice(1).toLowerCase()
  if (!kind.ext.includes(ext)) {
    return NextResponse.json({ error: `A ${kindName} must be one of: ${kind.ext.join(', ')}` }, { status: 400 })
  }
  const up = new FormData()
  const subfolder = kind.subfolder(ext)
  up.append('image', file, `${kind.name(path.basename(file.name, path.extname(file.name)))}.${ext}`)
  up.append('type', kind.type)
  up.append('subfolder', subfolder)
  try {
    const res = await fetch(`${getComfyUIBase()}/upload/image`, { method: 'POST', body: up })
    if (!res.ok) return NextResponse.json({ error: `ComfyUI refused the upload: ${await res.text()}` }, { status: 502 })
    const stored = (await res.json()) as { name: string; subfolder?: string }
    const file = [stored.subfolder, stored.name].filter(Boolean).join('/')
    // A gallery save also answers with the gallery's own id (favourite, tag, delete it like any other item).
    return NextResponse.json(kindName === 'gallery' ? { file, id: imageId(stored.subfolder ?? subfolder, stored.name) } : { file }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: `ComfyUI is not reachable: ${(e as Error).message}` }, { status: 502 })
  }
}

/** What this route stored: a clip in output/film/uploads, or a picture/sound/video in input/film. */
const OUTPUT_UPLOAD = /^film\/uploads\/[\w-]+\.[a-z0-9]+$/i
const INPUT_UPLOAD = /^film\/[\w-]+\.[a-z0-9]+$/i

/**
 * Film Studio is done with an upload (`{ file }`, the value POST answered):
 * remove it, so Continue clips and reference pictures never fill the disk
 * unseen (neither folder is in the gallery). Only those two folders: a take is
 * removed with its job, a gallery item through the gallery.
 */
export async function DELETE(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  const file = ((await req.json().catch(() => null)) as { file?: unknown } | null)?.file
  const comfy = getComfyUIDir()
  if (!comfy) return NextResponse.json({ error: "ComfyUI's folder is not known (COMFYUI_DIR)" }, { status: 500 })
  const root = typeof file !== 'string' ? null
    : OUTPUT_UPLOAD.test(file) ? (process.env.COMFYUI_OUTPUT_DIR || path.join(comfy, 'output'))
    : INPUT_UPLOAD.test(file) ? path.join(comfy, 'input')
    : null
  if (!root) return NextResponse.json({ error: 'Only an upload (film/<name> or film/uploads/<name>) can be deleted here' }, { status: 400 })
  try {
    fs.unlinkSync(path.join(root, ...(file as string).split('/')))
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT'
    return NextResponse.json({ error: missing ? 'No such upload' : (e as Error).message }, { status: missing ? 404 : 500 })
  }
  return new NextResponse(null, { status: 204 })
}
