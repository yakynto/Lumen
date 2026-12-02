import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { FileInfo } from '../types/zapret'

export const missing: FileInfo = { state: 'missing', size: null, modified: null }
export const unreadable: FileInfo = { state: 'unreadable', size: null, modified: null }

export async function localDirectory(path: string) {
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path)) throw new Error('Требуется локальная папка.')
  const canonical = await realpath(path)
  if (/^[/\\]{2}/.test(canonical) || !(await lstat(canonical)).isDirectory()) throw new Error('Папка недоступна.')
  return canonical
}

// Inputs below are fixed relative names or immediate entries returned by readdir.
async function verified(root: string, parts: string[]) {
  if (parts.some(part => !part || /[/\\:\0]/.test(part) || part === '.' || part === '..')) throw new Error('Invalid name')
  const path = join(root, ...parts)
  if (resolve(await realpath(path)) !== resolve(path)) throw new Error('Redirected file')
  return path
}
function failed(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? missing : unreadable
}
export async function file(root: string, parts: string[], limit?: number): Promise<{ info: FileInfo; bytes: Buffer | null }> {
  try {
    const path = await verified(root, parts)
    const stat = await lstat(path)
    if (!stat.isFile()) return { info: unreadable, bytes: null }
    const info: FileInfo = { state: 'present', size: stat.size, modified: stat.mtimeMs }
    if (limit === undefined) return { info, bytes: null }
    if (stat.size > limit) return { info: { ...info, state: 'unreadable' }, bytes: null }
    const handle = await open(path, 'r')
    try {
      const bytes = Buffer.alloc(stat.size + 1)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      if (offset !== stat.size) throw new Error('File changed')
      return { info, bytes: bytes.subarray(0, offset) }
    } finally { await handle.close() }
  } catch (error) { return { info: failed(error), bytes: null } }
}
export async function names(root: string, parts: string[]) {
  try {
    return (await readdir(await verified(root, parts), { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name)
  } catch { return null }
}
