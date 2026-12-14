import { countLabel, t } from '../renderer/language'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Search } from 'lucide-react'
import type { ProviderInfo } from '../core/providers'
import type { LibraryTrack } from '../types/library'
import type { SearchResult, SearchTarget } from '../types/search'
import { trackKey } from '../types/track'
import { PageHeader } from './LibraryPages'
import type { TrackActions } from './TrackList'
import { Empty, SearchBox } from './ui'
import { SearchTrackList } from './SearchTrackList'

const historyKey = 'lumen.search.history'
import { displayTrack, useMetadata } from '../store/metadata'

const empty: SearchResult = { tracks: [], next: [], failed: [] }
let sequence = 0

function readHistory(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(historyKey) ?? '[]')
    if (Array.isArray(data)) return data.filter((item): item is string => typeof item === 'string' && item.length <= 256).slice(0, 12)
  } catch { /* Storage is optional. */ }
  return []
}
function saveHistory(history: string[]) {
  try { localStorage.setItem(historyKey, JSON.stringify(history)) } catch { /* Keep session history. */ }
}

export function SearchPage({ tracks, revision, providers, query, setQuery, actions, selected, fixedSource, children }: {
  tracks: LibraryTrack[]; revision: number | undefined; providers: ProviderInfo[] | undefined
  query: string; setQuery: (query: string) => void; actions: TrackActions; selected: string | null
  fixedSource?: string; children?: ReactNode
}) {
  const [sourceFilter, setSourceFilter] = useState('')
  const source = fixedSource ?? (providers?.some(provider => provider.id === sourceFilter) ? sourceFilter : '')
  const [history, setHistory] = useState(readHistory)
  useMetadata(state => state.revision)
  const [result, setResult] = useState(empty)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const pending = useRef(0)
  const scheduledSearch = useRef<(() => void) | undefined>(undefined)
  const term = query.trim()
  const providerAvailable = !fixedSource || !!providers?.some(provider => provider.id === fixedSource && provider.capabilities.search)
  const ready = providers !== undefined && providerAvailable
  const soundCloud = providers?.find(provider => provider.id === 'soundcloud')

  async function request(value: string, targets: SearchTarget[] | null, append: boolean) {
    if (pending.current) return
    const id = ++sequence
    pending.current = id
    setLoading(true)
    setError(false)
    try {
      const page = await window.lumen.search({ id, query: value, targets })
      if (pending.current !== id) return
      setResult(previous => {
        if (!append) return page
        const merged = new Map(previous.tracks.map(track => [trackKey(track), track]))
        for (const track of page.tracks) merged.set(trackKey(track), track)
        return { ...page, tracks: [...merged.values()], failed: [...new Set([...previous.failed, ...page.failed])],
          degraded: [...new Set([...(previous.degraded ?? []), ...(page.degraded ?? [])])] }
      })
      if (!append && (page.tracks.length || !page.failed.length)) {
        setHistory(previous => {
          const next = [value, ...previous.filter(item => item.toLowerCase() !== value.toLowerCase())].slice(0, 12)
          saveHistory(next)
          return next
        })
      }
    } catch { if (pending.current === id) setError(true) }
    finally {
      if (pending.current === id) { pending.current = 0; setLoading(false) }
    }
  }

  function firstPage() {
    void request(term, source ? [{ providerId: source, cursor: null }] : null, false)
  }

  function submitSearch() {
    if (term && ready) (scheduledSearch.current ?? firstPage)()
  }

  useEffect(() => {
    setResult(empty)
    setError(false)
    setLoading(!!term && ready)
    const start = () => {
      clearTimeout(timer)
      scheduledSearch.current = undefined
      firstPage()
    }
    const timer = term && ready ? setTimeout(start, 350) : undefined
    scheduledSearch.current = timer === undefined ? undefined : start
    return () => {
      clearTimeout(timer)
      scheduledSearch.current = undefined
      const id = pending.current
      pending.current = 0
      if (id) void window.lumen.cancelSearch(id).catch(() => {})
    }
  }, [term, source, ready, revision, retry, providers?.map(provider => provider.id).join(',')])

  const saved = new Map(tracks.map(track => [trackKey(track), track]))
  const rows = result.tracks.flatMap(track => {
    const row = saved.get(trackKey(track))
    if (row) return [row]
    if (track.providerId !== 'soundcloud' || soundCloud?.searchScope !== 'catalog') return []
    return [{ ...displayTrack(track), searchOnly: true, favorite: false, likedAt: null, likeOrder: null, missing: false, addedOrder: null, lastPlayed: null }]
  })
  const savedSoundCloud = soundCloud?.searchScope === 'library'
  const showSoundCloudScope = savedSoundCloud && (source === soundCloud.id || !source && !!term)

  return <>
    <PageHeader title={fixedSource ? actions.sourceName(fixedSource) : t("Поиск")} />
    {!providerAvailable && providers && <p className="search-source-note">{t("Источник отключён в настройках.")}</p>}
    <form className="toolbar" onSubmit={event => {
      event.preventDefault()
      submitSearch()
    }}>
      <SearchBox inputId={fixedSource ? 'provider-search' : 'global-search'} value={query} onChange={setQuery} onEnter={submitSearch}
        label={source === 'soundcloud' ? t("Трек или исполнитель в SoundCloud") : t("Трек, исполнитель, альбом, жанр или файл")} />
      {!fixedSource && <select className="select" aria-label={t("Источник поиска")} value={source} onChange={event => setSourceFilter(event.currentTarget.value)}>
        <option value="">{t("Все источники")}</option>
        {providers?.filter(provider => provider.capabilities.search).map(provider =>
          <option key={provider.id} value={provider.id}>{provider.id === 'local' ? t("Локальная музыка") :
            provider.searchScope === 'library' ? provider.name + t(" · медиатека") : provider.name}</option>)}
      </select>}
      <button className="button" type="submit" disabled={!term || !ready}>{t("Найти")}</button>
    </form>
    {showSoundCloudScope && <p className="search-source-note">{t("SoundCloud ищет среди треков в вашей медиатеке. Публичный каталог недоступен.")}</p>}
    {!!history.length && !term && !fixedSource && <section className="search-history" aria-label={t("История поиска")}>
      <div><h2>{t("Недавние запросы")}</h2>
        <button type="button" className="text-button" onClick={() => { setHistory([]); saveHistory([]) }}>{t("Очистить историю поиска")}</button></div>
      <div>{history.map(item => <button key={item} type="button" className="button" onClick={() => setQuery(item)}>{item}</button>)}</div>
    </section>}
    {(!term || !providerAvailable) && children}
    {term && providerAvailable && <section aria-busy={loading}>
      {(error || !!result.failed.length) && <div className="toolbar" role="alert">
        <span>{error ? t("Поиск не удался.") : t("Источник недоступен · ") + result.failed.map(actions.sourceName).join(', ')}
          {result.degraded?.includes('soundcloud') && rows.some(track => track.providerId === 'soundcloud') &&
            t(". Показаны сохранённые совпадения SoundCloud.")}</span>
        <button className="button" type="button" onClick={() => setRetry(value => value + 1)}>{t("Повторить поиск")}</button>
      </div>}
      {!!rows.length && <h2 className="results-title">{t("Найдено · ")}{countLabel(rows.length)}</h2>}
      {(rows.length > 0 || loading) && <SearchTrackList tracks={rows} actions={actions} selected={selected} loading={loading} />}
      {!rows.length && !loading && !error && !result.failed.length && <Empty icon={Search} title={t("Треки не найдены")} />}
      {!!result.next.length && <button type="button" className="button show-more" disabled={loading}
        onClick={() => { void request(term, result.next, true) }}>{t("Загрузить ещё")}</button>}
    </section>}
  </>
}
