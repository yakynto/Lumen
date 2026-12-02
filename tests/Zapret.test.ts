import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZapretProfiles, gameFilter, nativeReport } from '../src/zapret/ZapretProfiles'
import { parseService, ZapretService } from '../src/zapret/ZapretService'
import { ZapretDiagnostics } from '../src/zapret/ZapretDiagnostics'
import { newer, releaseURL, ZapretUpdateService } from '../src/zapret/ZapretUpdateService'
import { ZapretLogger } from '../src/zapret/ZapretLogger'
import { ZapretSettings } from '../src/zapret/ZapretSettings'
import { ZapretManager } from '../src/zapret/ZapretManager'
import type { PlayerObservation } from '../src/types/zapret'

const player: PlayerObservation = { widget: 'unknown', playback: 'unknown', elapsed: 0 }
const system = { service: 'absent', running: false, driver: 'absent', strategy: null } as const
const roots: string[] = []
async function folder() {
  const path = await mkdtemp(join(tmpdir(), 'lumen-zapret-'))
  roots.push(path)
  return path
}
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

describe('чтение Service Manager 1.10.4', () => {
  it.each([
    ['', 'disabled', '1024-65535', '1024-65535'],
    ['udp', 'udp', '1024-65535', '1024-65535'],
    ['TCP', 'tcp', '1024-65535', '1024-65535'],
    ['all', 'all', '1024-65535', '1024-65535'],
    ['mode=all\r\ntcp=1, 100-120\r\nudp=65535', 'all', '1,100-120', '65535'],
    ['mode=disabled\ntcp=0\nudp=9-2', 'disabled', '1024-65535', '1024-65535'],
    ['mode=other\ntcp=65536\nudp=0001', 'disabled', '1024-65535', '1024-65535'],
  ])('читает флаг %j', (content, mode, tcp, udp) => {
    expect(gameFilter(content)).toEqual({ mode, tcp, udp })
  })
  it('перечитывает каталог, список IPSet и хеши без запуска файлов', async () => {
    const dir = await folder()
    for (const child of ['bin','lists','utils']) await mkdir(join(dir, child))
    await writeFile(join(dir, 'service.bat'), '@echo off\r\nset "LOCAL_VERSION=1.10.4"')
    for (const name of ['General.bat','special ALT12.bat','special ALT2.bat','service-extra.bat'])
      await writeFile(join(dir, name), '')
    await writeFile(join(dir,'bin','ACTIVE_GAME_UDP.bin'), 'abc')
    await writeFile(join(dir,'bin','sample.bin'), 'abc')
    const profiles = new ZapretProfiles()
    const inspect = () => profiles.inspect(dir)
    const initial = await inspect()
    expect(initial.profiles).toEqual(['General.bat','special ALT2.bat','special ALT12.bat'])
    expect(initial.ipset).toBeNull()
    expect(initial.game?.mode).toBe('disabled')
    expect(initial.nativeAuto).toBe(false)
    expect(initial.fakes.find(f => f.name.includes('DISCORD'))?.state).toBe('missing')
    expect(initial.fakes.find(f => f.name === 'sample.bin')?.hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(initial.fakes[1]?.hash).toBe(initial.fakes[2]?.hash)
    for (const [content, mode] of [['','any'], ['text 203.0.113.113/32','none'], ['198.51.100.4','loaded']]) {
      await writeFile(join(dir, 'lists', 'ipset-all.txt'), content!)
      expect((await inspect()).ipset).toBe(mode)
    }
    await writeFile(join(dir,'utils','game_filter.enabled'), 'mode=tcp\ntcp=300-500')
    await writeFile(join(dir,'utils','check_updates.enabled'), '')
    expect(await inspect()).toMatchObject({ nativeAuto: true, game: { mode: 'tcp', tcp: '300-500' } })
    await writeFile(join(dir,'service.bat'), 'set "LOCAL_VERSION=2.0.0"')
    expect(await inspect()).toMatchObject({ version: '2.0.0', game: null, ipset: null })
  })
  it('читает агрегаты двух типов отчёта, исключая домены и пути', () => {
    for (const [kind, line, counts] of [
      ['standard', 'HTTP OK: 4, ERR: 1, UNSUP: 2, Ping OK: 2, Fail: 0', { 'HTTP OK': 4, ERR: 1, UNSUP: 2, 'PING OK': 2, FAIL: 0 }],
      ['dpi', 'OK: 2, FAIL: 0, UNSUP: 1, BLOCKED: 1', { OK: 2, FAIL: 0, UNSUP: 1, BLOCKED: 1 }],
    ] as const) {
      const report = nativeReport('Config: local.bat (Type: ' + kind + ')\n  personal.example : test\n=== ANALYTICS ===\nlocal.bat : ' + line, 10)
      expect(report).toEqual({ at: 10, kind, configs: 1, counts })
      expect(JSON.stringify(report)).not.toMatch(/personal|local\.bat/)
    }
  })
  it('различает коды SCM, отсутствие службы и запрет чтения', () => {
    for (const [n, state] of [[1, 'stopped'], [3, 'pending'], [4, 'running'], [7, 'paused']]) {
      expect(parseService(0, 'SERVICE_NAME: zapret\r\n  TYPE : 10 WIN32\r\n  СОСТОЯНИЕ : ' + n + ' STATE\r\n')).toBe(state)
    }
    expect(parseService(1060, '')).toBe('absent')
    expect(parseService(5, '')).toBe('unknown')
    expect(parseService(0, '')).toBe('unknown')
  })
})
describe('проверки и сохранение модуля', () => {
  it('проверяет метаданные официального релиза и обрабатывает отказ и неверный ответ', async () => {
    const request = vi.fn(async () => Response.json({ tag_name: '1.10.4', published_at: '2026-10-20', draft: false, prerelease: false, body: 'Changes' }))
    const updates = new ZapretUpdateService(request)
    expect(await updates.check()).toMatchObject({ version: '1.10.4', error: null, notes: 'Changes' })
    expect(request).toHaveBeenCalledWith(releaseURL, expect.objectContaining({ redirect: 'error', credentials: 'omit' }))
    request.mockResolvedValueOnce(new Response('', { status: 403 }))
    expect((await updates.check()).error).toBe('HTTP 403')
    request.mockResolvedValueOnce(Response.json({tag_name: 'main'}))
    expect((await updates.check()).version).toBeNull()
    expect(newer('1.10.4','1.9.9c')).toBe(true)
    expect(newer('1.10.4','1.10.4')).toBe(false)
    expect(newer('1.9.9b','1.9.9c')).toBe(false)
    expect(newer('1.10.4',null)).toBeNull()
  })
  it('сохраняет независимые результаты SoundCloud при отказе каталога', async () => {
    const services = new ZapretService()
    vi.spyOn(services,'diagnostics').mockResolvedValue([])
    const search = vi.fn(async () => ({ degraded: true, count: 5, artwork: null }))
    const request = vi.fn(async (url: string) => new Response(url.includes('msft') ? 'Microsoft Connect Test' : ''))
    const diagnostic = new ZapretDiagnostics(services, request, search, () => true)
    const report = await diagnostic.run(null, system, player, performance.now())
    expect(report.soundcloud.map(r => r.status)).toEqual(['pass','pass','error','unknown','unknown','unknown'])
    search.mockResolvedValueOnce({ degraded: false, count: 1, artwork: null })
    expect((await diagnostic.run(null, system, { ...player, widget: 'pass', playback: 'pass' }, performance.now())).soundcloud.map(r => r.status))
      .toEqual(['pass','pass','pass','unknown','pass','pass'])
  })
  it('восстанавливает настройки, ограничивает журнал и сохраняет отчёты при сбросе', async () => {
    const path = join(await folder(), 'state.sqlite')
    const settings = new ZapretSettings(path), logger = new ZapretLogger(settings)
    settings.selectRoot('portable')
    settings.set('autoCheck', true)
    settings.set('profile', 'extra.bat')
    for (let i = 0; i < 201; i++) logger.event('info', 'event ' + i)
    logger.save({ at: 100, duration: 90, local: [], soundcloud: [] })
    settings.close()
    const reopened = new ZapretSettings(path), log = new ZapretLogger(reopened)
    try {
      expect(reopened.prefs).toEqual({ autoCheck: true, profile: 'extra.bat' })
      expect(log.events()).toHaveLength(200)
      reopened.reset()
      log.clear()
      expect(reopened.root).toBeNull()
      expect(reopened.prefs).toEqual({ autoCheck: false, profile: null })
      expect(log.events()).toEqual([])
      expect(log.history()[0]?.at).toBe(100)
    } finally { reopened.close() }
  })
  it('без установленного Zapret возвращает снимок и отклоняет неизвестный профиль', async () => {
    vi.spyOn(ZapretService.prototype,'observe').mockResolvedValue({ system, root: null })
    const manager = new ZapretManager(':memory:', vi.fn(), vi.fn(), () => false, vi.fn())
    try {
      expect(await manager.snapshot()).toMatchObject({ location: 'none', installation: null, release: null })
      await expect(manager.selectProfile('unknown.bat')).rejects.toThrow()
      expect(manager.settings.prefs.profile).toBeNull()
    } finally { manager.close() }
  })
  it('объединяет ручную и плановую проверку и сообщает о новом релизе', async () => {
    const dir = await folder()
    await writeFile(join(dir, 'service.bat'), 'set "LOCAL_VERSION=1.10.4"')
    const request = vi.fn(async () => Response.json({ tag_name: '1.10.5', published_at: '2026-11-12', body: '', prerelease: false, draft: false }))
    const notify = vi.fn()
    const manager = new ZapretManager(':memory:', request, vi.fn(), () => false, notify)
    try {
      await manager.choose(dir)
      expect(request).not.toHaveBeenCalled()
      manager.autoCheck(true)
      await manager.checkUpdates()
      expect(request).toHaveBeenCalledTimes(1)
      expect(notify).toHaveBeenCalledWith('Доступна новая версия Zapret 1.10.5')
      manager.autoCheck(false)
      manager.autoCheck(true)
      expect(request).toHaveBeenCalledTimes(1)
      expect(manager.settings.release?.version).toBe('1.10.5')
    } finally { manager.close() }
  })
  it('уважает выключенный SoundCloud и не запрашивает его ресурсы', async () => {
    const services = new ZapretService()
    vi.spyOn(services, 'diagnostics').mockResolvedValue([])
    const request = vi.fn(async () => new Response(null, { status: 204 }))
    const search = vi.fn()
    const diagnostic = new ZapretDiagnostics(services, request, search, () => false)
    const report = await diagnostic.run(null, system, player, performance.now())
    expect(report.soundcloud.map(row => row.status)).toEqual(['pass','unknown','unknown','unknown','unknown','unknown'])
    expect(search).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(1)
  })
})
