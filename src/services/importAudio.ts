import { opendir, lstat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { audioExtensions, type LocalProvider } from '../providers/LocalProvider'
import type { BatchImportResult, ImportProgress } from '../types/library'

export async function importAudio(local: LocalProvider, paths: string[], folders: boolean,
  signal: AbortSignal, progress: (state: ImportProgress) => void, known?: (path: string) => boolean): Promise<BatchImportResult> {
  const result = { imported: 0, failed: 0, duplicates: 0 }
  const report = () => progress({ ...result, processed: result.imported + result.failed + result.duplicates })
  report()
  const visited = new Set<string>()
  async function visit(path: string, selected: boolean): Promise<void> {
    if (signal.aborted || visited.has(path)) return
    visited.add(path)
    try {
      const entry = await lstat(path)
      if (folders && entry.isDirectory()) {
        const directory = await opendir(path)
        for await (const child of directory) {
          if (signal.aborted) break
          if (child.isDirectory() || child.isFile()) await visit(join(path, child.name), false)
        }
      } else if (entry.isFile() && audioExtensions.includes(extname(path).slice(1).toLowerCase())) {
        if (known?.(path)) return
        const { duplicate } = await local.import(path, signal)
        if (duplicate) result.duplicates++
        else result.imported++
        report()
      } else if (selected) {
        result.failed++
        report()
      }
    } catch {
      if (!signal.aborted) {
        result.failed++
        report()
      }
    }
  }
  for (const path of paths) await visit(path, true)
  return { ...result, status: signal.aborted ? 'cancelled' : 'complete' }
}
