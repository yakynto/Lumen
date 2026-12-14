import { t } from '../renderer/language'
import { Check, Heart, Pause, Play } from 'lucide-react'
import type { MouseEvent } from 'react'
import { canPlay, playback, useCurrentTrack, useIsPlaying } from '../store/usePlayback'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'
import { Cover, duration, IconButton, ProviderIcon } from './ui'
import { TrackMenu, type TrackActions, type TrackSelection } from './TrackList'
import { TrackCardCover } from './TrackCardCover'

export function SearchTrackList({ tracks, queue = tracks, actions, selected, loading, onHide, selection, layout = 'list', label = t("Результаты поиска"),
  loadingLabel = t("Поиск…") }: {
  tracks: LibraryTrack[]; queue?: LibraryTrack[]; actions: TrackActions; selected: string | null; loading: boolean
  onHide?: (track: LibraryTrack) => void; selection?: TrackSelection; layout?: 'list' | 'covers'; label?: string; loadingLabel?: string
}) {
  const current = useCurrentTrack()
  const currentKey = current && trackKey(current)
  const playing = useIsPlaying()

  return <div className={'search-track-list' + (layout === 'covers' ? ' search-track-covers' : '')} aria-label={label}>
    {tracks.map(track => {
      const key = trackKey(track)
      const active = currentKey === key
      const pausedAction = active && playing
      const playable = canPlay(track)
      const choosing = selection?.active
      const checked = choosing && selection.keys.has(key)
      const label = selection && !playable ? t('Информация') : pausedAction ? t("Пауза") : t("Воспроизвести")
      const artist = track.missing ? t("Файл недоступен") : track.artist || t("Исполнитель не указан")
      const subtitle = track.providerId === 'local' ? artist : artist + ' · ' + actions.sourceName(track.providerId)
      const activate = (event: MouseEvent) => {
        if (selection && (selection.active || event.ctrlKey || event.shiftKey)) {
          if (event.detail <= 1) selection.choose(key, event.shiftKey)
        } else if (playable) {
          if (active) playback.toggle()
          else actions.play(track, queue)
        } else if (selection) actions.select(track)
      }
      return <div key={key}
        className={'search-track-row' + (active ? ' is-current' : '') +
          (!choosing && selected === key ? ' is-selected' : '') + (checked ? ' is-checked' : '')}
        onClick={event => {
          if (event.target === event.currentTarget) activate(event)
        }}
        onContextMenu={event => {
          event.preventDefault()
          if (!(event.target instanceof Element) || event.target.closest('.track-menu')) return
          event.currentTarget.querySelector<HTMLButtonElement>('.track-menu-anchor > button')?.click()
        }}>
        <button className="search-track-play" type="button" aria-current={active && !choosing ? 'true' : undefined}
          aria-pressed={choosing ? checked : undefined}
          aria-label={choosing ? t('Выбрать трек · ') + track.title : label + ' · ' + track.title + ' · ' + actions.sourceName(track.providerId)}
          disabled={!selection && !playable} onClick={activate}>
          <span className="search-track-artwork">
            {layout === 'covers' ? <TrackCardCover track={track} active={active} /> : <Cover track={track} />}
            {choosing ? <span className="favorite-card-check" aria-hidden="true">{checked && <Check size={15} />}</span>
              : (!selection || playable) && <span className="search-cover-action" aria-hidden="true">
                {pausedAction ? <Pause size={19} /> : <Play size={19} />}</span>}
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
        <TrackMenu track={track} actions={actions} queue={queue} toggleCurrent={pausedAction} onHide={onHide} />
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
