export type LyricsRequest = (url: string, options: RequestInit) => Promise<Response>

export class LyricsNetwork {
  private retryAt = 0

  constructor(private readonly request: LyricsRequest, private readonly headers: Record<string, string>) {}

  async get(url: URL, signal?: AbortSignal) {
    if (Date.now() < this.retryAt) throw new Error('Lyrics source is temporarily unavailable')
    const deadline = AbortSignal.timeout(7000)
    const response = await this.request(url.href, { headers: this.headers, credentials: 'omit', cache: 'no-store',
      redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline })
    if ([429, 503].includes(response.status)) {
      const value = response.headers.get('Retry-After')?.trim() ?? ''
      const now = Date.now()
      const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
      this.retryAt = now + (Number.isFinite(delay) ? Math.max(1000, delay) : 30_000) + Math.random() * 500
    }
    return response
  }
}

export async function boundedText(response: Response, limit: number) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let value = ''
  try {
    while (true) {
      const { done, value: chunk } = await reader.read()
      if (done) return value + decoder.decode()
      total += chunk.byteLength
      if (total > limit) { await reader.cancel(); throw new Error('Lyrics response too large') }
      value += decoder.decode(chunk, { stream: true })
    }
  } finally { reader.releaseLock() }
}
