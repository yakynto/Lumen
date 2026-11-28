import type { ProviderManager } from '../core/ProviderManager'
import type { TrackLibrary } from '../library/TrackLibrary'
import type { StartupStatus } from '../types/desktop'

export function desktopStatus(version: string, library: TrackLibrary, providers: ProviderManager): StartupStatus {
  return { version, trackCount: library.count(), providers: providers.list() }
}
