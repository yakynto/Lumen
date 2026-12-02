import type { Check, CheckStatus, DiagnosticReport, Installation, PlayerObservation, ServiceState, SystemState } from '../types/zapret'
import { networkError, readBytes, type Request } from './ZapretUpdateService'
import type { ZapretService } from './ZapretService'

export interface CatalogProbe { degraded: boolean; count: number; artwork: string | null }
const row = (label: string, status: CheckStatus, detail: string): Check => ({ label, status, detail })
function serviceRow(label: string, state: ServiceState) {
  const detail = { running: 'Работает.', unknown: 'Windows не вернула состояние.', absent: 'Не установлена.',
    pending: 'Переходное состояние.', stopped: 'Остановлена.', paused: 'Приостановлена.' }
  return row(label, state === 'running' ? 'pass' : state === 'unknown' ? 'unknown' : 'warning', detail[state])
}
export class ZapretDiagnostics {
  constructor(private readonly service: ZapretService, private readonly request: Request,
    private readonly search: (signal: AbortSignal) => Promise<CatalogProbe>, private readonly enabled: () => boolean) {}
  private async soundcloud(player: PlayerObservation): Promise<Check[]> {
    async function probe(label: string, test: () => Promise<string>): Promise<Check> {
      try { return row(label, 'pass', await test()) } catch (error) { return row(label, 'error', networkError(error)) }
    }
    const options = (): RequestInit => ({ signal: AbortSignal.timeout(8500), credentials: 'omit', redirect: 'error', cache: 'no-store' })
    const internet = probe('Интернет-соединение', async () => {
      const response = await this.request('https://connectivitycheck.gstatic.com/generate_204', options())
      await response.body?.cancel()
      if (response.status !== 204) throw new Error('HTTP ' + response.status)
      return 'Контрольный узел ответил по HTTPS.'
    })
    const labels = ['Сайт SoundCloud', 'Поиск треков', 'Загрузка обложек', 'SoundCloud Widget API', 'Воспроизведение']
    if (!this.enabled()) return [await internet, ...labels.map(label => row(label, 'unknown', 'Провайдер выключен в настройках Lumen.'))]
    const site = probe(labels[0]!, async () => {
      const response = await this.request('https://soundcloud.com/', { ...options(), method: 'HEAD' })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return 'Сайт ответил по HTTPS.'
    })
    let artwork: string | null = null
    let search: Check
    try {
      const page = await this.search(AbortSignal.timeout(9500))
      artwork = page.degraded ? null : page.artwork
      search = row(labels[1]!, page.degraded ? 'error' : page.count ? 'pass' : 'warning',
        page.degraded ? 'Каталог недоступен. Поиск перешёл на локальные совпадения.' : 'Треков в ответе каталога: ' + page.count)
    } catch (error) { search = row(labels[1]!, 'error', networkError(error)) }
    let cover = row(labels[2]!, 'unknown', 'Нет обложки из ответа каталога.')
    if (artwork) {
      const url = new URL(artwork)
      if (url.protocol === 'https:' && /^[\w-]+\.sndcdn\.com$/i.test(url.hostname) && !url.port && !url.username && !url.password) {
        cover = await probe(labels[2]!, async () => {
          const response = await this.request(url.href, options())
          const bytes = await readBytes(response, 4_000_000)
          if (!response.headers.get('content-type')?.startsWith('image/') || !bytes.length) throw new Error('Invalid artwork')
          return 'Файл изображения получен с CDN SoundCloud.'
        })
      }
    }
    const [connection, website] = await Promise.all([internet, site])
    const connected = connection.status !== 'pass' && (website.status === 'pass' || search.status === 'pass' || cover.status === 'pass' || player.widget === 'pass')
    return [connected ? row(connection.label, 'pass', 'Соединение подтверждено ответом SoundCloud. Контрольный узел не ответил ожидаемым образом.') : connection, website, search, cover,
      row(labels[3]!, player.widget, player.widget === 'pass' ? 'Виджет сообщил о готовности и передал метаданные.'
        : player.widget === 'error' ? 'Виджет не передал метаданные за время проверки.' : 'Виджет не проверен.'),
      row(labels[4]!, player.playback, player.playback === 'pass' ? 'Позиция текущего трека SoundCloud увеличилась.'
        : player.playback === 'error' ? 'Плеер сообщил об ошибке трека SoundCloud.' : player.playback === 'warning'
          ? 'Плеер загружает трек или ожидает данные. Продвижение позиции не подтверждено.' : 'Для проверки запустите трек SoundCloud в плеере.')]
  }
  async run(installation: Installation | null, system: SystemState, player: PlayerObservation, start: number): Promise<DiagnosticReport> {
    const [windows, soundcloud] = await Promise.all([this.service.diagnostics(), this.soundcloud(player)])
    const local = [
      row('Каталог Zapret', installation?.version ? 'pass' : 'unknown', installation?.version ?? 'Каталог с версией не определён.'),
      serviceRow('Служба zapret', system.service), serviceRow('Драйвер WinDivert', system.driver),
      row('Процесс winws.exe', system.running === null ? 'unknown' : system.running ? 'pass' : 'warning',
        system.running === null ? 'Список процессов недоступен.' : system.running ? 'Запущен.' : 'Не запущен.'),
      ...(installation?.components ?? []).map(item => row(item.name, item.state === 'present' ? 'pass' : 'error',
        item.state === 'present' ? 'Файл доступен.' : item.state === 'missing' ? 'Файл отсутствует.' : 'Файл недоступен.')),
      ...windows,
    ]
    return { at: Date.now(), duration: Math.round(performance.now() - start + player.elapsed), local, soundcloud }
  }
}
