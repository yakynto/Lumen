import { describe, expect, it, vi } from 'vitest'
import { SoundCloudWebSearch } from '../src/providers/soundcloud/WebSearch'
import type { SearchPage } from '../src/types/search'

const script = 'https://a-v2.sndcdn.com/assets/example.js'
const endpoint = 'https://api-v2.soundcloud.com/search/tracks'
const record = {
  kind: 'track', sharing: 'public', policy: 'ALLOW', embeddable_by: 'all',
  id: 420, title: 'Автоспорт', permalink_url: 'https://soundcloud.com/artist/test?utm_source=example',
  artwork_url: 'https://i1.sndcdn.com/artwork.jpg',
}
const catalog = vi.fn()
const saved = vi.fn(async (): Promise<SearchPage> => ({ tracks: [], next: '30' }))
function provider(request = catalog) {
  return new SoundCloudWebSearch(async (address, options) => {
    const url = new URL(address)
    if (url.href === 'https://soundcloud.com/') return new Response('<script src="' + script + '"></script>')
    if (url.href === script) return new Response('client_id:"ExampleBrowserIdentifier1234"')
    return request(url, options) as Response
  }, { searchPage: saved })
}

describe('SoundCloud web catalog search', () => {
  it('maps public embeddable tracks and bounds the next page to the same endpoint', async () => {
    catalog.mockReset()
    catalog.mockReturnValueOnce(Response.json({
      collection: [record, { ...record, id: 421, sharing: 'private' },
        { ...record, id: 422, embeddable_by: 'none' },
        { ...record, id: 423, permalink_url: 'https://example.net/artist/track' }],
      next_href: endpoint + '?q=ignored&offset=30',
    })).mockReturnValueOnce(Response.json({ collection: [], next_href: 'https://example.net/path?offset=60' }))
    const service = provider()
    const signal = new AbortController().signal
    expect(await service.searchPage('автоспорт и phonk', 30, null, signal)).toEqual({
      tracks: [{
        providerId: 'soundcloud', trackId: '420', title: 'Автоспорт', artist: null, album: null,
        durationMs: null, artwork: record.artwork_url, metadata: { permalink: 'https://soundcloud.com/artist/test' },
      }], next: '30',
    })
    expect(catalog.mock.calls[0]?.[0].searchParams.get('q')).toBe('автоспорт и phonk')
    expect(catalog.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(await service.searchPage('автоспорт и phonk', 30, '30', signal)).toEqual({ tracks: [], next: null })
    expect(catalog.mock.calls[1]?.[0].searchParams.get('offset')).toBe('30')
    expect(catalog.mock.calls[1]?.[0].searchParams.get('q')).toBe('автоспорт и phonk')
  })

  it('falls back to saved pages and respects an HTTP rate limit', async () => {
    catalog.mockReset()
    saved.mockClear()
    catalog.mockReturnValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '120' } }))
    const service = provider()
    const signal = new AbortController().signal
    expect(await service.searchPage('night drive', 30, null, signal)).toMatchObject({ degraded: true, next: 'saved:30' })
    await service.searchPage('phonk', 30, null, signal)
    await service.searchPage('night drive', 30, 'saved:30', signal)
    expect(catalog).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenLastCalledWith('night drive', 30, '30', signal)
  })

  it('propagates cancellation without delivering saved results', async () => {
    saved.mockClear()
    const controller = new AbortController()
    const service = new SoundCloudWebSearch(async (_url, options) => {
      controller.abort()
      options.signal?.throwIfAborted()
      throw new Error('Expected abort')
    }, { searchPage: saved })
    await expect(service.searchPage('night drive', 30, null, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(saved).not.toHaveBeenCalled()
  })
})
