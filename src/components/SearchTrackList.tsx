import { t } from '../renderer/language'
import { Heart, Pause, Play } from 'lucide-react'
import { canPlay, playback, useCurrentTrack, useIsPlaying } from '../store/usePlayback'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'
import { Cover, duration, IconButton, ProviderIcon } from './ui'
import { TrackMenu, type TrackActions } from './TrackList'

export function SearchTrackList({ tracks, actions, selected, loading, onHide, layout = 'list', label = t("Результаты поиска"),
  loadingLabel = t("Поиск…") }: {
  tracks: LibraryTrack[]; actions: TrackActions; selected: string | null; loading: boolean
  onHide?: (track: LibraryTrack) => void; layout?: 'list' | 'covers'; label?: string; loadingLabel?: string
}) {
  const current = useCurrentTrack()
  const currentKey = current && trackKey(current)
  const playing = useIsPlaying()

  return <div className={'search-track-list' + (layout === 'covers' ? ' search-track-covers' : '')} aria-label={label}>
    {tracks.map(track => {
      const key = trackKey(track)
      const active = currentKey === key
      const pausedAction = active && playing
      const label = pausedAction ? t("Пауза") : t("Воспроизвести")
      const artist = track.missing ? t("Файл недоступен") : track.artist || t("Исполнитель не указан")
      const subtitle = track.providerId === 'local' ? artist : artist + ' · ' + actions.sourceName(track.providerId)
      return <div key={key}
        className={'search-track-row' + (active ? ' is-current' : '') + (selected === key ? ' is-selected' : '')}
        onClick={event => {
          if (event.target === event.currentTarget && canPlay(track)) (active ? playback.toggle() : actions.play(track, tracks))
        }}
        onContextMenu={event => {
          event.preventDefault()
          if (!(event.target instanceof Element) || event.target.closest('.track-menu')) return
          event.currentTarget.querySelector<HTMLButtonElement>('.track-menu-anchor > button')?.click()
        }}>
        <button className="search-track-play" type="button" aria-current={active ? 'true' : undefined}
          aria-label={label + ' · ' + track.title + ' · ' + actions.sourceName(track.providerId)}
          disabled={!canPlay(track)} onClick={() => active ? playback.toggle() : actions.play(track, tracks)}>
          <span className="search-track-artwork">
            <Cover track={track} />
            <span className="search-cover-action" aria-hidden="true">{pausedAction ? <Pause size={19} /> : <Play size={19} />}</span>
          </span>
          <span className="search-track-copy">
            <strong title={track.title}>{track.title}</strong>
            <small title={subtitle}>{layout === 'list' ? <><ProviderIcon provider={track.providerId} size={11} />{subtitle}</> : artist}</small>
          </span>
          <span className="search-track-time" aria-label={track.durationMs == null ? t("Длительность не указана") : undefined}>
            {duration(track.durationMs)}
          </span>
        </button>
        <IconButton icon={Heart} label={(track.favorite ? t("Убрать из любимых") : t("В любимые")) + ' · ' + track.title}
          aria-pressed={track.favorite} className="search-track-like" onClick={() => actions.favorite(track)} />
        <TrackMenu track={track} actions={actions} queue={tracks} toggleCurrent={pausedAction} onHide={onHide} />
      </div>
    })}
    {loading && <div role="status">
      <span className="sr-only">{loadingLabel}</span>
      {Array.from({ length: tracks.length ? 1 : layout === 'covers' ? 5 : 4 }, (_, i) =>
        <div className="search-track-row search-track-skeleton" key={i} aria-hidden="true">
          <span /><span><i /><i /></span><span /><span /><span />
        </div>)}
    </div>}
  </div>
}
