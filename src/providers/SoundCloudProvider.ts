import type { MusicProvider } from '../core/providers'
import type { Track } from '../types/track'

/** The public subset of SC.Widget used after the official widget emits READY. */
interface WidgetSound {
  id: number | string
  title: string
  user: { username: string }
  duration: number
  artwork_url: string | null
  permalink_url: string
}

export interface SoundCloudWidget {
  getCurrentSound(callback: (sound: WidgetSound | null) => void): void
}

export class SoundCloudProvider implements MusicProvider {
  readonly id = 'soundcloud'
  readonly name = 'SoundCloud'
  readonly capabilities = {
    playback: false, search: false, auth: false, offline: false, seek: false, volume: false, metadata: true,
  }

  embedUrl(permalink: string): string {
    const url = new URL(permalink)
    if (url.origin !== 'https://soundcloud.com' || url.username || url.password
      || !/^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname)) throw new Error('Invalid SoundCloud track URL')
    const embed = new URL('https://w.soundcloud.com/player/')
    embed.searchParams.set('url', url.origin + url.pathname)
    embed.searchParams.set('auto_play', 'false')
    return embed.href
  }

  readMetadata(widget: SoundCloudWidget): Promise<Track> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('SoundCloud metadata timeout')), 5000)
      widget.getCurrentSound(sound => {
        clearTimeout(timeout)
        if (!sound || !['number', 'string'].includes(typeof sound.id) || !String(sound.id)
          || typeof sound.title !== 'string' || typeof sound.user?.username !== 'string'
          || !Number.isFinite(sound.duration) || sound.duration < 0 || typeof sound.permalink_url !== 'string') {
          reject(new Error('Invalid SoundCloud metadata'))
          return
        }
        resolve({
          providerId: this.id, trackId: String(sound.id), title: sound.title,
          artist: sound.user.username, album: null, durationMs: Math.round(sound.duration),
          artwork: typeof sound.artwork_url === 'string' && sound.artwork_url.startsWith('https://')
            ? sound.artwork_url : null, metadata: { permalink: sound.permalink_url },
        })
      })
    })
  }
}
