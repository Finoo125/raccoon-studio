/**
 * Why Record voice is off, or null when it can record (spec §4.7): browsers give the microphone only to a secure page,
 * which is localhost or https; the studio opened at a LAN address over plain http gets no `navigator.mediaDevices`.
 */
export function micBlockedReason(env: { secure: boolean; host: string; hasMediaDevices: boolean }): string | null {
  if (!env.secure) return `The microphone works only when the studio is opened on this computer (localhost) or over https. This page is http://${env.host}.`
  if (!env.hasMediaDevices) return 'This browser cannot record sound.'
  return null
}
