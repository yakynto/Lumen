import type { Track } from '../types/track'
import type { PlaybackAdapter } from '../playback/PlaybackAdapter'

export interface SearchProvider {
  search(query: string, limit: number): Promise<readonly Track[]>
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
}

export interface MusicProvider extends ProviderInfo {
  readonly search?: SearchProvider
  readonly auth?: AuthProvider
  readonly playback?: PlaybackAdapter
}
