import type { MusicProvider, ProviderInfo } from './providers'

export class ProviderManager {
  private readonly providers = new Map<string, MusicProvider>()

  register(provider: MusicProvider): void {
    if (!/^[a-z][a-z0-9-]*$/.test(provider.id) || this.providers.has(provider.id)) {
      throw new Error('Invalid or duplicate provider ID')
    }
    const caps = provider.capabilities
    if (caps.search !== Boolean(provider.search) || caps.auth !== Boolean(provider.auth)
      || caps.playback !== Boolean(provider.playback)
      || caps.seek !== Boolean(provider.playback?.seek)
      || caps.volume !== Boolean(provider.playback?.setVolume)) {
      throw new Error('Provider capabilities disagree with adapters')
    }
    this.providers.set(provider.id, provider)
  }

  get(id: string): MusicProvider {
    const provider = this.providers.get(id)
    if (!provider) throw new Error('Unknown provider')
    return provider
  }

  list(): ProviderInfo[] {
    return Array.from(this.providers.values(), ({ id, name, capabilities }) =>
      ({ id, name, capabilities: { ...capabilities } }))
  }
}
