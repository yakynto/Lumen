import { createHash } from 'node:crypto'
import type { FakeFile, Installation, NativeReport } from '../types/zapret'
import { file, names } from './files'

export function gameFilter(contents: string): NonNullable<Installation['game']> {
  let mode = 'disabled'
  const ranges: Record<'tcp' | 'udp', string> = { tcp: '', udp: '' }
  for (const line of contents.split(/\r?\n/)) {
    const [key, value = ''] = line.toLowerCase().split(/=(.*)/s)
    if (key === 'mode') mode = value
    if (key === 'all') mode = 'all'
    if (key === 'tcp' || key === 'udp') {
      if (value) ranges[key] = value.replace(/ /g, '')
      else mode = key
    }
  }
  function range(input: string) {
    const valid = input.split(',').every(item => {
      if (!/^[1-9]\d{0,4}(?:-[1-9]\d{0,4})?$/.test(item)) return false
      const [start, end = start] = item.split('-').map(Number)
      return start! <= end! && end! <= 65535
    })
    return valid ? input : '1024-65535'
  }
  return { mode: mode === 'all' || mode === 'tcp' || mode === 'udp' ? mode : 'disabled', tcp: range(ranges.tcp), udp: range(ranges.udp) }
}
export function nativeReport(content: string, at: number): NativeReport {
  const headers = [...content.matchAll(/^Config: .+\.bat \(Type: (standard|dpi)\)\r?$/gmi)]
  const type = headers[0]?.[1]?.toLowerCase()
  const kind = type === 'standard' || type === 'dpi' ? type : 'unknown'
  const counts: Record<string, number> = {}
  // Keep only aggregate numbers from the original analytics section.
  const summary = content.split(/^=== ANALYTICS ===\r?$/m)[1] ?? ''
  for (const line of summary.split(/\r?\n/)) {
    if (!/^.+\.bat\s*:/i.test(line)) continue
    for (const match of line.matchAll(/\b(HTTP OK|Ping OK|ERR|UNSUP|Fail|OK|BLOCKED):\s*(\d+)/gi)) {
      const key = match[1]!.toUpperCase()
      counts[key] = (counts[key] ?? 0) + Number(match[2])
    }
  }
  return { at, kind, configs: headers.length, counts }
}
export async function versionAt(root: string) {
  const { bytes } = await file(root, ['service.bat'], 512_000)
  return bytes?.toString('utf8').match(/^\s*@?set\s+"LOCAL_VERSION=(\d+(?:\.\d+){1,3}[a-z]?)"\s*$/im)?.[1] ?? null
}
export class ZapretProfiles {
  async inspect(root: string): Promise<Installation> {
    const [version, entries, bin, reportNames, flag, auto, list, utils] = await Promise.all([
      versionAt(root), names(root, []), names(root, ['bin']), names(root, ['utils', 'test results']),
      file(root, ['utils', 'game_filter.enabled'], 8192), file(root, ['utils', 'check_updates.enabled']),
      file(root, ['lists', 'ipset-all.txt'], 8 * 1024 * 1024), names(root, ['utils']),
    ])
    const profiles = (entries ?? []).filter(name => /\.bat$/i.test(name) && !/^service/i.test(name))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    const components = await Promise.all(['service.bat', 'bin/winws.exe', 'bin/WinDivert64.sys', 'bin/WinDivert.dll',
      'bin/cygwin1.dll', 'lists/list-general.txt', 'lists/list-google.txt', 'lists/list-exclude.txt', 'lists/ipset-exclude.txt',
      'lists/ipset-all.txt', 'utils/test zapret.ps1'].map(async name => ({
      name, state: (await file(root, name.split('/'), name.endsWith('.txt') ? 8 * 1024 * 1024 : undefined)).info.state,
    })))
    const fakes: FakeFile[] = []
    const active = ['ACTIVE_DISCORD_UDP.bin', 'ACTIVE_GAME_UDP.bin']
    for (const name of [...new Set([...active, ...(bin ?? []).filter(n => /\.bin$/i.test(n) && !/^ACTIVE_/i.test(n)).sort()])]) {
      const { info, bytes } = await file(root, ['bin', name], 2 * 1024 * 1024)
      fakes.push({ ...info, name, hash: bytes ? createHash('sha256').update(bytes).digest('hex') : null })
    }
    const reports: NativeReport[] = []
    for (const name of (reportNames ?? []).filter(n => /^test_results_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.txt$/i.test(n)).sort().reverse().slice(0, 30)) {
      const { bytes } = await file(root, ['utils', 'test results', name], 2 * 1024 * 1024)
      const stamp = name.slice(13, -4).split('_')
      const at = Date.parse(stamp[0] + 'T' + stamp[1]?.replaceAll('-', ':'))
      if (Number.isFinite(at)) reports.push(nativeReport(bytes?.toString('utf8').replace(/^\uFEFF/, '') ?? '', at))
    }
    const known = version === '1.10.4'
    const ipset = !known || !list.bytes ? null : !list.bytes.length ? 'any' :
      list.bytes.includes('203.0.113.113/32') ? 'none' : 'loaded'
    return { version, profiles, profilesReadable: entries !== null, game: known && utils && flag.info.state !== 'unreadable'
      ? gameFilter(flag.bytes?.toString() ?? '') : null, ipset, list: list.info, nativeAuto: known && utils && auto.info.state !== 'unreadable'
        ? auto.info.state === 'present' : null, fakes, fakesReadable: bin !== null, components, reports, reportsReadable: reportNames !== null }
  }
}
