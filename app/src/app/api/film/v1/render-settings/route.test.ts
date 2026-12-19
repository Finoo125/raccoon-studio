import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import { GET, PUT } from './route'

let dataDir: string
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-render-settings-')); process.env.RACCOON_DATA_DIR = dataDir })
afterEach(() => { delete process.env.RACCOON_DATA_DIR; fs.rmSync(dataDir, { recursive: true, force: true }) })

const get = (q = '') => GET(new NextRequest(`http://localhost:3000/api/film/v1/render-settings${q}`))
const put = (body: unknown) => PUT(new NextRequest('http://localhost:3000/api/film/v1/render-settings', { method: 'PUT', body: JSON.stringify(body) }))

describe('render settings (render card)', () => {
  it('nothing saved yet; lengths outside H3 are refused', async () => {
    expect(await (await get('?seconds=6')).json()).toEqual({ saved: false })
    expect((await get('?seconds=6,99')).status).toBe(400)
  })
  it('the form’s PUT is checked: params an object, rate a number or null', async () => {
    expect((await put({ params: ['x'], rate: null })).status).toBe(400)
    expect((await put({ params: { rife: true }, rate: '0.5' })).status).toBe(400)
    expect((await put({ rate: 1 })).status).toBe(400)
    expect((await put({ params: { h3Checkpoint: 'eros', rife: true, prompt: 'never kept' }, rate: 0.5 })).status).toBe(204)
    const got = await (await get('?seconds=6,8')).json()
    expect(got).toMatchObject({ saved: true, words: ['Eros', 'RIFE'] })
    expect(got.estimateS).toBeGreaterThan(0)
    expect(await (await get()).json()).toMatchObject({ saved: true, estimateS: null })
  })
})
