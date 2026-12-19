import { NextResponse } from 'next/server'
import { filmWriters } from '@/lib/film/write'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The writers this PC has, for Film Studio's Suggest next: `{ writers: [{ id, label, off }] }`. */
export async function GET() {
  return NextResponse.json(await filmWriters())
}
