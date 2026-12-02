import type { MusicProvider, ProviderInfo, SearchProvider } from '../core/providers'
import type { Track, TrackKey } from '../types/track'
import { embedUrl } from './soundcloud/links'
import { fromWidget, type WidgetSound } from './soundcloud/metadata'

export interface SoundCloudWidget {
  getCurrentSound(callback: (sound: WidgetSound | null) => void): void
}

export class SoundCloudProvider implements MusicProvider {
  readonly id = 'soundcloud'
  readonly name = 'SoundCloud'
  get capabilities() {
    return { playback: true, search: !!this.search, auth: false, offline: false, seek: true, volume: true, metadata: true }
  }
  readonly search?: SearchProvider
  readonly mediaSource = {
    seek: true, volume: true,
    resolve: async (track: TrackKey) => {
      if (track.providerId !== this.id || !/^\d{1,24}$/.test(track.trackId)) return null
      const permalink = this.lookup(track.trackId)?.metadata.permalink
      return typeof permalink === 'string' ? { url: this.embedUrl(permalink), mime: 'text/html' } : null
    },
  }

  constructor(private readonly lookup: (id: string) => Track | undefined = () => undefined, search?: SearchProvider,
    readonly searchScope: NonNullable<ProviderInfo['searchScope']> = 'library') {
    if (search) this.search = search
  }
  embedUrl = embedUrl

  readMetadata(widget: SoundCloudWidget): Promise<Track> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('SoundCloud metadata timeout')), 5000)
      widget.getCurrentSound(sound => {
        clearTimeout(timeout)
        try { resolve(fromWidget(sound)) } catch (error) { reject(error) }
      })
    })
  }
}
