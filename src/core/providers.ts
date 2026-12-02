import type { PlaybackAdapter } from '../playback/PlaybackAdapter'
import type { TrackKey } from '../types/track'
import type { SearchPage } from '../types/search'

// Main can expose a source while the renderer owns the HTML audio controls.
export interface MediaSourceProvider {
  resolve(track: TrackKey): Promise<{ url: string; mime: string } | null>
  readonly seek: boolean
  readonly volume: boolean
}

export interface SearchProvider {
  searchPage(query: string, limit: number, cursor: string | null, signal: AbortSignal): Promise<SearchPage>
  readonly cacheMs?: number
}

export interface AuthProvider {
  signIn(): Promise<void>
  signOut(): Promise<void>
  isAuthenticated(): Promise<boolean>
}

export interface ProviderCapabilities {
  readonly playback: boolean
  readonly search: boolean
  readonly auth: boolean
  readonly offline: boolean
  readonly seek: boolean
  readonly volume: boolean
  readonly metadata: boolean
}

export interface ProviderInfo {
  readonly id: string
  readonly name: string
  readonly capabilities: ProviderCapabilities
  readonly searchScope?: 'library' | 'catalog'
}

export interface MusicProvider extends ProviderInfo {
  readonly search?: SearchProvider
  readonly auth?: AuthProvider
  readonly playback?: PlaybackAdapter
  readonly mediaSource?: MediaSourceProvider
}
