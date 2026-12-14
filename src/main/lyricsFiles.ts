import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import { lyricsFormats, type LyricsFormat } from '../types/lyrics'

const fileLimit = 256 * 1024

export async function readLyricsFile(path: string, sibling = false) {
  const extension = extname(path).slice(1).toLowerCase()
  if (!lyricsFormats.includes(extension as LyricsFormat)) return null
  const before = sibling ? await lstat(path, { bigint: true }) : null
  if (before && (!before.isFile() || await realpath(path) !== path)) return null
  const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (sibling ? constants.O_NOFOLLOW ?? 0 : 0))
  try {
    if (before) {
      const after = await file.stat({ bigint: true })
      if (after.dev !== before.dev || after.ino !== before.ino || await realpath(path) !== path) return null
    }
    const stat = await file.stat()
    if (!stat.isFile() || stat.size === 0 || stat.size > fileLimit) return null
    const bytes = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length !== stat.size) return null
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
      bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(0, length))
    if (!content.trim() || content.includes('\0')) return null
    return { format: extension as LyricsFormat, content }
  } finally { await file.close() }
}
