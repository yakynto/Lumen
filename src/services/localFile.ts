import { lstat, open, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import type { BigIntStats } from 'node:fs'

export function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs].join(':')
}

export async function currentIdentity(path: string): Promise<string> {
  if (await realpath(path) !== path) throw new Error('Audio path changed')
  const stat = await lstat(path, { bigint: true })
  if (!stat.isFile()) throw new Error('Audio file unavailable')
  return fileIdentity(stat)
}

export async function openLocalFile(path: string, expected: string) {
  if (await currentIdentity(path) !== expected) throw new Error('Audio file changed')
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile() || fileIdentity(stat) !== expected || await currentIdentity(path) !== expected) {
      throw new Error('Audio file changed')
    }
    return { handle, size: Number(stat.size) }
  } catch (error) {
    await handle.close()
    throw error
  }
}
