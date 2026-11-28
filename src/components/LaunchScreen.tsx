import { useEffect } from 'react'
import { useLibrary } from '../store/useLibrary'

function trackCount(total: number): string {
  return `${total} ${new Intl.PluralRules('ru').select(total) === 'one' ? 'трек' :
    new Intl.PluralRules('ru').select(total) === 'few' ? 'трека' : 'треков'}`
}

export function LaunchScreen() {
  const { status, busy, message, refresh, importFile } = useLibrary()
  useEffect(() => { void refresh() }, [refresh])
  return <div className="shell">
    <header className="titlebar flex items-center gap-3">
      <span className="mark" aria-hidden="true">◩</span><span className="wordmark">lumen</span>
    </header>
    <main>
      <section className="hero" aria-labelledby="heading">
        <div className="hero-copy">
          <h1 id="heading">Медиатека<span>.</span></h1>
          <p className="summary">{status ? trackCount(status.trackCount) : 'Открываем медиатеку…'}</p>
          <button type="button" onClick={status ? importFile : refresh} disabled={busy || (!status && !message)}>
            <span aria-hidden="true">{status ? '＋' : '↻'}</span>
            {busy ? 'Добавление…' : status ? 'Добавить аудиофайл' : 'Обновить'}
          </button>
          <p className="notice" role="status">{message}</p>
        </div>
        <div className="art" aria-hidden="true"><div className="sleeve">
          <div className="vinyl"><div className="label"><i /></div></div>
          <div className="sleeve-name">lumen</div>
        </div></div>
      </section>
      <section className="sources" aria-labelledby="sources-heading">
        <h2 id="sources-heading">Источники</h2>
        <div className="source-list">{status?.providers.map(provider =>
          <div key={provider.id} className="source flex items-center gap-3">
            <span className="source-icon" aria-hidden="true">{provider.id === 'local' ? '♫' : '☁'}</span>
            <div><strong>{provider.name}</strong><small>{provider.capabilities.offline ? 'На устройстве' :
              provider.id === 'soundcloud' ? 'Widget API' : 'Онлайн'}</small></div>
          </div>)}</div>
      </section>
    </main>
    <footer className="flex items-center justify-between">
      <span><i className={status ? 'ready' : ''} />{status ? 'Медиатека готова' : 'Инициализация'}</span>
      <span>Lumen {status?.version}</span>
    </footer>
  </div>
}
