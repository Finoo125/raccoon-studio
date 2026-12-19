import { NextRequest, NextResponse } from 'next/server'
import { createProject, createQuickProject, listProjects } from '@/lib/movies/projects'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

export async function GET() {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  return NextResponse.json({ projects: listProjects() })
}

export async function POST(req: NextRequest) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const body = (await req.json().catch(() => ({}))) as { name?: string; quick?: boolean }
  const project = body.quick ? createQuickProject(body.name ?? '') : createProject(body.name ?? '')
  return NextResponse.json({ project }, { status: 201 })
}
