import { describe, expect, test } from 'vitest'
import { micBlockedReason } from './mic'

describe('micBlockedReason', () => {
  test('localhost and https can record', () => {
    expect(micBlockedReason({ secure: true, host: 'localhost:3000', hasMediaDevices: true })).toBeNull()
    expect(micBlockedReason({ secure: true, host: 'pod.proxy.runpod.net', hasMediaDevices: true })).toBeNull()
  })

  test('a LAN address over http is refused, naming it', () => {
    expect(micBlockedReason({ secure: false, host: '192.168.1.20:3000', hasMediaDevices: false })).toBe(
      'The microphone works only when the studio is opened on this computer (localhost) or over https. This page is http://192.168.1.20:3000.',
    )
  })

  test('no mediaDevices is refused', () => {
    expect(micBlockedReason({ secure: true, host: 'localhost:3000', hasMediaDevices: false })).toBe('This browser cannot record sound.')
  })
})
