export function publicLink(raw: unknown, allowSet = true): string {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('Введите публичную ссылку SoundCloud.')
  let url: URL
  try { url = new URL(raw.trim()) } catch { throw new Error('Введите полную ссылку https://soundcloud.com/…') }
  const validPath = /^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname) ||
    (allowSet && /^\/[\w-]+\/sets\/[\w-]+\/?$/.test(url.pathname))
  if (!['https://soundcloud.com', 'https://www.soundcloud.com', 'https://m.soundcloud.com'].includes(url.origin) ||
      url.username || url.password || !validPath || url.searchParams.has('secret_token'))
    throw new Error('Нужна публичная ссылка на трек или плейлист вида soundcloud.com/автор/название.')
  return 'https://soundcloud.com' + url.pathname.replace(/\/$/, '')
}

export function isPlaylistLink(url: string): boolean {
  return /^\/[^/]+\/sets\/[^/]+$/.test(new URL(url).pathname)
}

export function playlistLink(raw: unknown): { status: 'public' | 'short'; url: string } | { status: 'invalid' | 'private' } {
  if (typeof raw !== 'string' || raw.length > 2048) return { status: 'invalid' }
  try {
    const url = new URL(raw.trim())
    if (url.username || url.password || url.protocol !== 'https:') return { status: 'invalid' }
    if (url.origin === 'https://on.soundcloud.com' && /^\/[\w-]+\/?$/.test(url.pathname)) {
      return { status: 'short', url: url.origin + url.pathname }
    }
    if (!['https://soundcloud.com', 'https://www.soundcloud.com', 'https://m.soundcloud.com'].includes(url.origin)) return { status: 'invalid' }
    if ([...url.searchParams.keys()].some(key => key.toLowerCase() === 'secret_token') ||
        /^\/[^/]+\/sets\/[^/]+\/s-[\w-]+\/?$/.test(url.pathname)) return { status: 'private' }
    const canonical = publicLink(raw)
    return isPlaylistLink(canonical) ? { status: 'public', url: canonical } : { status: 'invalid' }
  } catch { return { status: 'invalid' } }
}

export function profileLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  try {
    const url = new URL(raw.trim())
    const profile = /^\/([\w-]+)(?:\/likes)?\/?$/.exec(url.pathname)
    if (!profile || !['https://soundcloud.com', 'https://www.soundcloud.com', 'https://m.soundcloud.com'].includes(url.origin) ||
        url.username || url.password || [...url.searchParams.keys()].some(key => key.toLowerCase() === 'secret_token')) return null
    return 'https://soundcloud.com/' + profile[1]!.toLowerCase()
  } catch { return null }
}

export function embedUrl(link: string) {
  const url = new URL('https://w.soundcloud.com/player/')
  url.searchParams.set('url', publicLink(link))
  url.searchParams.set('auto_play', 'false')
  return url.href
}

export function artworkUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && /^[a-z\d-]+\.sndcdn\.com$/.test(url.hostname) &&
        !url.username && !url.password && !url.port) return url.href
  } catch { /* Optional artwork. */ }
  return null
}
