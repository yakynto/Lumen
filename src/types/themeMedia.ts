export const themeImageHash = /^[a-f0-9]{64}$/

export const mediaLimit = 256 * 1024 * 1024
export const animationLimit = 24 * 1024 * 1024
export const chunkSize = 1024 * 1024
export const mediaTypes = { mp4: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', gif: 'image/gif', webp: 'image/webp' }
export type MediaKind = keyof typeof mediaTypes
export interface ThemeMedia { hash: string; kind: MediaKind; size: number }
export const videoDefaults = {
  rate: 1, paused: false, pauseHidden: true, dynamic: false,
  placement: 'main' as 'main' | 'fullscreen' | 'both',
  quality: 'motion' as 'motion' | 'performance' | 'standard' | 'ultra',
}
export type ThemeVideo = ThemeMedia & typeof videoDefaults
export function parseVideo(v: ThemeVideo): ThemeVideo {
  if (!v || typeof v.hash !== 'string' || !themeImageHash.test(v.hash) || typeof v.kind !== 'string' ||
      !Object.hasOwn(mediaTypes, v.kind) || !Number.isSafeInteger(v.size) || v.size < 12 ||
      v.size > (mediaTypes[v.kind].startsWith('image') ? animationLimit : mediaLimit) ||
      !Number.isFinite(v.rate) || v.rate < .25 || v.rate > 2 || typeof v.paused !== 'boolean' ||
      typeof v.pauseHidden !== 'boolean' || typeof v.dynamic !== 'boolean' ||
      !['main','fullscreen','both'].includes(v.placement) ||
      !['motion','performance','standard','ultra'].includes(v.quality)) throw new Error('Invalid video settings')
  const { hash, kind, size, rate, paused, pauseHidden, dynamic, placement, quality } = v
  return { hash, kind, size, rate, paused, pauseHidden, dynamic, placement, quality }
}
