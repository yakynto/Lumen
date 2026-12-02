import type { IFormat } from 'music-metadata'

export const audioExtensions = ['mp3', 'flac', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'mp4', 'aac', 'aiff', 'aif', 'aifc', 'webm', 'mka']

export function audioMime(format: Pick<IFormat, 'codec' | 'container'>): string | null {
  const codec = (format.codec ?? '').toLowerCase()
  const container = (format.container ?? '').toLowerCase()
  if (!codec) return null
  if (container === 'wave') return 'audio/wav'
  if (container.includes('aiff') || container.includes('aifc')) return 'audio/aiff'
  if (container.includes('flac')) return 'audio/flac'
  if (container.includes('ogg')) {
    if (/opus|vorbis|flac/.test(codec)) return 'audio/ogg; codecs="' + codec.match(/opus|vorbis|flac/)![0] + '"'
    return 'audio/ogg'
  }
  if (container.includes('webm') || container.includes('matroska')) {
    const webmCodec = codec.match(/opus|vorbis/)
    return container.includes('webm') && webmCodec ? 'audio/webm; codecs="' + webmCodec[0] + '"' : 'audio/x-matroska'
  }
  if (container.startsWith('mpeg') || container.includes('adts') || container.includes('adif')) {
    return /aac/.test(codec) || /adts|adif/.test(container) ? 'audio/aac' : 'audio/mpeg'
  }
  // music-metadata reports MP4 brands (M4A/isom/mp42/…), rather than a single fixed name.
  if (/mp4|isom|iso[2-9]|m4a|qt|3gp|dash/.test(container)) {
    return /aac/.test(codec) ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/mp4'
  }
  return null
}
