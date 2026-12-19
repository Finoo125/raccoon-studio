import { describe, expect, test } from 'vitest'
import { answerOf } from './export-client'

describe('answerOf (long-film round, item 25)', () => {
  test('answerOf turns a 413 text body into a plain message', async () => {
    expect(await answerOf(new Response('Request Entity Too Large', { status: 413 })))
      .toEqual({ error: 'The export request was too large (titles). Shorten or remove some titles.' })
    expect(await answerOf(new Response('<html>Bad Gateway</html>', { status: 502 }))).toEqual({ error: 'Raccoon answered 502' })
  })

  test('answerOf passes job and modifiedAt through', async () => {
    const job = { status: 'running' }
    expect(await answerOf(new Response(JSON.stringify({ job, modifiedAt: 'v3' })))).toEqual({ job, modifiedAt: 'v3' })
    expect(await answerOf(new Response(JSON.stringify({ error: 'Disk full' }), { status: 507 }))).toEqual({ error: 'Disk full' })
  })
})
