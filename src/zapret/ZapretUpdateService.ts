import type { ReleaseCheck } from '../types/zapret'

export type Request = (url: string, options: RequestInit) => Promise<Response>
export const releaseURL = 'https://api.github.com/repos/Flowseal/zapret-discord-youtube/releases/latest'
const tag = /^v?(\d{1,6}(?:\.\d{1,6}){1,3})([a-z]?)$/i
export function newer(available: string | null, installed: string | null): boolean | null {
  const a = available && tag.exec(available), b = installed && tag.exec(installed)
  if (!a || !b) return null
  const x = a[1]!.split('.').map(Number), y = b[1]!.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const delta = (x[i] ?? 0) - (y[i] ?? 0)
    if (delta) return delta > 0
  }
  return a[2]!.toLowerCase() > b[2]!.toLowerCase()
}
export async function readBytes(response: Response, limit: number) {
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('HTTP ' + response.status)
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > limit) throw new Error('Response too large')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
export function networkError(error: unknown) {
  if (error instanceof Error && /^HTTP \d{3}$/.test(error.message)) return error.message
  if (error instanceof Error) {
    if (['TimeoutError', 'AbortError'].includes(error.name) || /TIMED?_?OUT/i.test(error.message)) return 'Истекло время ожидания.'
    if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/.test(error.message)) return 'DNS не вернул адрес узла.'
    if (/ERR_CERT_|ERR_SSL_/.test(error.message)) return 'Не удалось подтвердить защищённое соединение.'
    if (/ERR_INTERNET_DISCONNECTED/.test(error.message)) return 'Сетевое подключение отключено.'
    if (/ERR_PROXY_|ERR_TUNNEL_/.test(error.message)) return 'Прокси не установил соединение.'
    if (/ERR_CONNECTION_(?:REFUSED|RESET|CLOSED)/.test(error.message)) return 'Удалённый узел отклонил или закрыл соединение.'
  }
  return 'Не удалось получить ответ.'
}
export class ZapretUpdateService {
  constructor(private readonly request: Request) {}
  async check(): Promise<ReleaseCheck> {
    try {
      const response = await this.request(releaseURL, { credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(8500), headers: { Accept: 'application/vnd.github+json' } })
      const data = JSON.parse((await readBytes(response, 512_000)).toString('utf8'))
      const published = Date.parse(data.published_at)
      if (typeof data.tag_name !== 'string' || !tag.test(data.tag_name) || !Number.isFinite(published) ||
        data.draft !== false || data.prerelease !== false || (data.body !== null && typeof data.body !== 'string')) throw new Error('Invalid release')
      return { at: Date.now(), version: data.tag_name, published, notes: (data.body ?? '').slice(0, 16000), error: null }
    } catch (error) { return { at: Date.now(), version: null, published: null, notes: '', error: networkError(error) } }
  }
}
