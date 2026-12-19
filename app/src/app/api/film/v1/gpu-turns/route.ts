import { NextResponse } from 'next/server'
import { getSettings, setSettings } from '@/lib/settings/settings'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GPU turns (Film Studio writers 2026-12-07 §3.7): `{ on }`. Raccoon's setting: it guards Raccoon's own renders too. */
export async function GET() {
  return NextResponse.json({ on: getSettings().gpuTurns })
}

export async function PUT(req: Request) {
  const body = (await req.json().catch(() => null)) as { on?: unknown } | null
  if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'Send { on: true | false }' }, { status: 400 })
  return NextResponse.json({ on: setSettings({ gpuTurns: body.on }).gpuTurns })
}
