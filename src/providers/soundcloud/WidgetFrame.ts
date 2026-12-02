export interface WidgetTransport {
  open(link: string, expected: string | null, receive: (type: string, value: unknown) => void, playlistImport?: boolean): void
  command(command: string, value?: number): void
  close(destroy: boolean): void
}

export class WidgetFrame implements WidgetTransport {
  private frame: HTMLIFrameElement | undefined
  private loaded = false
  private port: MessagePort | undefined
  private receive: ((type: string, value: unknown) => void) | undefined
  private readonly offline = () => this.receive?.('offline', null)

  open(link: string, expected: string | null, receive: (type: string, value: unknown) => void, playlistImport = false) {
    if (!navigator.onLine) throw new Error('Нет подключения к интернету.')
    const frame = this.frame ?? document.createElement('iframe')
    this.receive = receive
    window.addEventListener('offline', this.offline)
    const channels = new MessageChannel()
    this.port?.close()
    this.port = channels.port1
    this.port.onmessage = ({ data }) => {
      if (this.port === channels.port1 && typeof data?.type === 'string') receive(data.type, data.value)
    }
    const connect = () => {
      if (this.port !== channels.port1) { channels.port2.close(); return }
      this.loaded = true
      frame.contentWindow?.postMessage({ link, expected, metadataOnly: expected === null, playlistImport },
        'lumen://widget', [channels.port2])
    }
    if (this.loaded) connect()
    else frame.addEventListener('load', connect, { once: true })
    frame.hidden = expected === null
    if (!this.frame) {
      this.frame = frame
      frame.className = 'soundcloud-widget'
      if (expected !== null) frame.id = 'soundcloud-playback-widget'
      frame.title = 'Официальный плеер SoundCloud'
      frame.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-popups')
      frame.allow = expected === null ? "autoplay 'none'" : 'autoplay *'
      frame.src = 'lumen://widget/index.html'
      document.body.append(frame)
    }
  }
  command(command: string, value?: number) { this.port?.postMessage({ command, value }) }
  close(destroy: boolean) {
    window.removeEventListener('offline', this.offline)
    this.port?.close()
    this.port = undefined
    this.receive = undefined
    if (!this.frame) return
    this.frame.hidden = true
    if (destroy) {
      this.frame.remove()
      this.frame = undefined
      this.loaded = false
    }
  }
}
