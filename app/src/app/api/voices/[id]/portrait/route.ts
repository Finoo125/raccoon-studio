import fs from 'fs'
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { portraitPath } from '@/lib/audio/voices-store'

/** A voice's portrait (JPEG). Not behind the proxy (see ../../route.ts). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req)
  if (refused) return refused
  const { id } = await params
  if (!/^[\w-]+$/.test(id)) return new NextResponse(null, { status: 404 })
  try {
    return new NextResponse(fs.readFileSync(portraitPath(id)), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' },
    })
  } catch {
    return new NextResponse(null, { status: 404 })
  }
}
