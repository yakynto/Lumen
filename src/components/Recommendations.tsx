import { useState } from 'react'
import { ArrowDown, AudioLines, Play, RefreshCw, Shuffle } from 'lucide-react'
import { locale, t } from '../renderer/language'
import { useRecommendations } from '../store/useRecommendations'
import { canPlay, playback } from '../store/usePlayback'
import { useLibrary } from '../store/useLibrary'
import type { LibraryTrack } from '../types/library'
import { chartLinks, type ChartSource } from '../types/recommendations'
import { trackKey } from '../types/track'
import { SearchTrackList } from './SearchTrackList'
import type { TrackActions } from './TrackList'
import { Empty, IconButton } from './ui'

function chartDescription(source: ChartSource) {
  if (source.provider === 'listenbrainz') return t('Мировые прослушивания участников ListenBrainz')
  const region = new Intl.DisplayNames([locale()], { type: 'region' })
  return source.countries.length ? t('Интернет-радио · {countries}', { countries: source.countries.map(country => region.of(country)).join(', ') }) :
    t('Мировой чарт интернет-радио')
}

export function Recommendations({ library, actions }: { library: LibraryTrack[]; actions: TrackActions }) {
  const { result, loading, failed, load, hide } = useRecommendations()
  const [limit, setLimit] = useState(12)
  const saved = new Map(library.map(track => [trackKey(track), track]))
  const tracks = (result?.tracks ?? []).map((track): LibraryTrack => {
    const known = saved.get(trackKey(track))
    return known ? { ...known, artist: track.artist ?? known.artist, artwork: track.artwork ?? known.artwork } :
      { ...track, searchOnly: track.providerId === 'soundcloud',
      favorite: false, missing: track.providerId === 'local', addedOrder: null, lastPlayed: null }
  })
  const playable = tracks.filter(canPlay)
  const source = result?.source
  const popularSubtitle = source && !source.countries.length ? t('Популярное в мире') : t('Популярное в СНГ')
  const subtitle = result?.mode === 'mixed' || (result?.mode === 'personal' && tracks.length > 0)
    ? t('На основе ваших любимых треков') : result?.mode === 'personal'
      ? t('Подбираем музыку по вашим лайкам') : popularSubtitle
  const label = t('Рекомендации')

  function play(shuffle: boolean) {
    if (!playable.length) return
    if (playback.state().shuffle !== shuffle) playback.toggleShuffle()
    const first = shuffle ? playable[Math.floor(Math.random() * playable.length)]! : playable[0]!
    actions.play(first, playable)
  }

  return <section className="home-section recommendations" aria-labelledby="recommendations-heading" aria-busy={loading}>
    <div className="section-heading recommendations-heading">
      <div><h2 id="recommendations-heading">{label}</h2><p>{subtitle}</p></div>
      <div className="recommendation-tools">
        <IconButton icon={Play} label={t('Воспроизвести подборку')} disabled={!playable.length} onClick={() => play(false)} />
        <IconButton icon={Shuffle} label={t('Перемешать подборку')} disabled={playable.length < 2} onClick={() => play(true)} />
        <IconButton icon={RefreshCw} label={t('Обновить рекомендации')} disabled={loading} onClick={() => {
          setLimit(12)
          void load(true)
        }} />
      </div>
    </div>
    {source && tracks.length > 0 && <p className="recommendation-source">
      {result?.mode === 'mixed' && <>{t('В подборку также входят популярные треки.')} </>}
      {chartDescription(source)}{source.provider === 'tuneping' && <> · {t('по метаданным станций')}</>}
      {source.through && <> · {t('данные до {date}', { date: new Intl.DateTimeFormat(locale(), {
        day: 'numeric', month: 'short', timeZone: 'UTC',
      }).format(new Date(source.through)) })}</>}
      {result?.stale && <> · {t('сохранённая подборка')}</>}{' · '}
      <a href={chartLinks[source.provider]} className="text-button" onClick={event => {
        event.preventDefault()
        void window.lumen.openChartSource(source.provider).catch(() => useLibrary.setState({ message: t('Не удалось открыть источник трека.') }))
      }}>{source.provider === 'tuneping' ? 'Data by Tuneping' : 'ListenBrainz'}</a>
    </p>}
    {tracks.length > 0 || loading ? <SearchTrackList tracks={tracks.slice(0, limit)} actions={actions} selected={null}
      label={label} loading={loading && !tracks.length} loadingLabel={t('Подбираем рекомендации…')} onHide={track => {
        void hide(track).catch(() => useLibrary.setState({ message: t('Не удалось скрыть рекомендацию.') }))
      }} /> : <Empty icon={AudioLines} title={failed || result?.limited ? t('Рекомендации пока недоступны') : t('Подходящих рекомендаций пока нет')} />}
    {tracks.length > limit && <button className="text-button recommendation-more" type="button" onClick={() => setLimit(limit + 12)}>
      {t('Показать ещё')}<ArrowDown size={14} /></button>}
  </section>
}
