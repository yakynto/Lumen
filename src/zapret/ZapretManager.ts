import { localDirectory } from './files'
import { ZapretProfiles, versionAt } from './ZapretProfiles'
import { ZapretService } from './ZapretService'
import { ZapretSettings } from './ZapretSettings'
import { ZapretDiagnostics, type CatalogProbe } from './ZapretDiagnostics'
import { ZapretLogger } from './ZapretLogger'
import { newer, ZapretUpdateService, type Request } from './ZapretUpdateService'
import type { Installation, PlayerObservation, ZapretSnapshot } from '../types/zapret'

export class ZapretManager {
  readonly settings: ZapretSettings
  readonly log: ZapretLogger
  private readonly profiles = new ZapretProfiles()
  private readonly service = new ZapretService()
  private readonly updates: ZapretUpdateService
  private readonly diagnostics: ZapretDiagnostics
  private checking: Promise<void> | undefined
  private diagnosing: Promise<void> | undefined
  private reading: Promise<ZapretSnapshot> | undefined
  private timer?: ReturnType<typeof setInterval>
  private initial?: ReturnType<typeof setTimeout>
  private closed = false
  constructor(path: string, request: Request, search: (signal: AbortSignal) => Promise<CatalogProbe>,
    enabled: () => boolean, private readonly notify: (message: string) => void) {
    this.settings = new ZapretSettings(path)
    this.log = new ZapretLogger(this.settings)
    this.updates = new ZapretUpdateService(request)
    this.diagnostics = new ZapretDiagnostics(this.service, request, search, enabled)
  }
  start() {
    this.initial = setTimeout(() => this.checkIfDue(), 3000)
    this.timer = setInterval(() => this.checkIfDue(), 60 * 60_000)
  }
  private checkIfDue() {
    try {
      if (this.settings.prefs.autoCheck && Date.now() - (this.settings.release?.at ?? 0) >= 86_400_000)
        void this.checkUpdates().catch(() => this.notify('Не удалось сохранить проверку обновлений Zapret.'))
    } catch { /* An unavailable optional database must not interrupt Lumen startup. */ }
  }
  async choose(path: string) {
    const root = await localDirectory(path)
    if (!await versionAt(root)) throw new Error('В папке не найден service.bat с версией Zapret.')
    this.settings.selectRoot(root)
    this.log.event('info', 'Выбран каталог Zapret.')
  }
  async selectProfile(name: string | null) {
    if (name !== null) {
      const root = this.settings.root
      const snapshot = await this.snapshot()
      if (this.settings.root !== root || !snapshot.installation?.profiles.includes(name)) throw new Error('Профиль уже недоступен.')
    }
    this.settings.set('profile', name)
    this.log.event('info', 'Обновлён выбор профиля в Lumen.')
  }
  autoCheck(value: boolean) {
    this.settings.set('autoCheck', value)
    this.log.event('info', value ? 'Автопроверка релизов включена.' : 'Автопроверка релизов выключена.')
    if (value) this.checkIfDue()
  }
  reset() { this.settings.reset(); this.log.event('info', 'Настройки раздела сброшены.') }
  private async observe() {
    const { root: registered, system } = await this.service.observe()
    const selected = this.settings.root
    const path = selected ?? registered
    let installation: Installation | null = null
    if (path) {
      try { installation = await this.profiles.inspect(await localDirectory(path)) } catch { /* Directory moved or inaccessible. */ }
    }
    return { installation, system, location: selected ? 'selected' as const : registered ? 'service' as const : 'none' as const }
  }
  snapshot() {
    this.reading ??= this.readSnapshot().finally(() => { this.reading = undefined })
    return this.reading
  }
  private async readSnapshot(): Promise<ZapretSnapshot> {
    const [observed, hosts] = await Promise.all([this.observe(), this.service.hosts()])
    const release = this.settings.release
    return { ...observed, hosts, prefs: this.settings.prefs, release, newer: newer(release?.version ?? null, observed.installation?.version ?? null),
      history: this.log.history(), events: this.log.events(), observedAt: Date.now() }
  }
  checkUpdates() {
    this.checking ??= this.update().finally(() => { this.checking = undefined })
    return this.checking
  }
  private async update() {
    const release = await this.updates.check()
    if (this.closed) return
    const path = this.settings.root ?? (await this.service.observe()).root
    const version = path ? await localDirectory(path).then(versionAt).catch(() => null) : null
    if (this.closed) return
    const changed = this.settings.release?.version !== release.version
    this.settings.set('release', release)
    const available = newer(release.version, version)
    const message = release.error ? 'Проверка релиза Zapret не удалась. ' + release.error :
      available ? 'Доступна новая версия Zapret ' + release.version : 'Проверен релиз Zapret ' + release.version
    this.log.event(release.error ? 'error' : 'info', message)
    if (release.error || (available && changed)) this.notify(message)
  }
  diagnose(player: PlayerObservation) {
    this.diagnosing ??= this.run(player).finally(() => { this.diagnosing = undefined })
    return this.diagnosing
  }
  private async run(player: PlayerObservation) {
    const start = performance.now()
    const { system, installation } = await this.observe()
    const report = await this.diagnostics.run(installation, system, player, start)
    if (this.closed) return
    this.log.save(report)
    if ([...report.local, ...report.soundcloud].some(row => row.status === 'error')) this.notify('Диагностика Zapret завершена с ошибками. Подробности в отчёте.')
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.initial)
    this.settings.close()
  }
}
