import { NextRequest, NextResponse } from 'next/server'
import { GET as list } from '@/app/api/gallery/route'
import { GET as image } from '@/app/api/gallery/image/route'
import { GET as video } from '@/app/api/gallery/video/route'
import { GET as thumb } from '@/app/api/gallery/thumb/route'
import { POST as remove } from '@/app/api/gallery/delete/route'
import { POST as favorite } from '@/app/api/gallery/favorite/route'
import { POST as tags } from '@/app/api/gallery/tags/route'

export const dynamic = 'force-dynamic'

/**
 * Film Studio's full access to Raccoon's gallery (owner, 2026-11-19): every
 * gallery route, under the versioned Film API, answered by the gallery's OWN
 * handlers — same filters, same files, same checks, so the two cannot drift
 * apart by accident. If Raccoon's gallery ever changes shape, this is the place
 * that keeps v1's.
 *
 * GET  gallery (list, the gallery's query) · gallery/image · gallery/video · gallery/thumb
 * POST gallery/delete · gallery/favorite · gallery/tags
 * Saving INTO the gallery is /api/film/v1/uploads with kind=gallery.
 */
type Handler = (req: NextRequest) => Promise<Response>
const GETS: Record<string, Handler> = { '': list, image, video, thumb }
const POSTS: Record<string, Handler> = { delete: remove, favorite, tags }
type Ctx = { params: Promise<{ op?: string[] }> }

async function dispatch(table: Record<string, Handler>, req: NextRequest, ctx: Ctx) {
  const op = (await ctx.params).op?.join('/') ?? ''
  // Own keys only: `constructor` or `toString` must not reach Object's prototype.
  if (!Object.hasOwn(table, op)) return NextResponse.json({ error: 'No such gallery route' }, { status: 404 })
  return table[op](req)
}

export async function GET(req: NextRequest, ctx: Ctx) {
  return dispatch(GETS, req, ctx)
}

export async function POST(req: NextRequest, ctx: Ctx) {
  return dispatch(POSTS, req, ctx)
}
