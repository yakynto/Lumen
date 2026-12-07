import { useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { countLabel, t } from '../renderer/language'
import { useLibrary } from '../store/useLibrary'
import { usePreferences } from '../store/preferences'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'
import { artistName, IconButton, SearchBox } from './ui'

const pageSize = 30

export function LocalTrackRemoval({ remove }: { remove: (track: LibraryTrack) => void }) {
  const tracks = useLibrary(state => state.library.tracks)
  const busy = useLibrary(state => state.busy)
  const update = useLibrary(state => state.update)
  const autoScan = usePreferences(state => state.autoScan)
  const [removing, setRemoving] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const local = useMemo(() => tracks.filter(track => track.providerId === 'local'), [tracks])
  const matches = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return term ? local.filter(track => [track.title, track.artist, track.album].some(value =>
      value?.toLocaleLowerCase().includes(term))) : local
  }, [local, query])
  async function removeAll() {
    if (busy || removing || !local.length) return
    const confirmation = t('Удалить все локальные треки ({tracks}) из медиатеки и плейлистов? Аудиофайлы останутся на диске.',
      { tracks: countLabel(local.length) })
    if (!window.confirm(confirmation + (autoScan ? '\n\n' + t('Автосканирование может снова добавить файлы из сохранённых папок.') : ''))) return
    setRemoving(true)
    try { await update({ kind: 'removeAllLocalTracks' }) }
    finally { setRemoving(false) }
  }
  return <details className="settings-subsection settings-local-tracks">
    <summary>{t('Удаление локальных треков')} · {local.length}</summary>
    <p className="settings-note">{t('Треки удаляются из медиатеки и плейлистов. Аудиофайлы остаются на диске.')}</p>
    <button className="button" type="button" disabled={busy || removing || !local.length} onClick={() => { void removeAll() }}>
      <Trash2 size={15} />{t('Удалить все локальные треки')}
    </button>
    {!!local.length && <SearchBox value={query} onChange={value => {
      setQuery(value)
      setLimit(pageSize)
    }} label={t('Поиск локальных треков')} />}
    {matches.length ? <ul>
      {matches.slice(0, limit).map(track => <li className="local-track-removal-row" key={trackKey(track)}>
        <span className="track-text"><strong title={track.title}>{track.title}</strong><small>{artistName(track)}</small></span>
        <IconButton icon={Trash2} label={t('Убрать из медиатеки · {title}', { title: track.title })}
          disabled={busy || removing} onClick={() => remove(track)} />
      </li>)}
    </ul> : <p className="settings-note">{t(local.length ? 'Треки не найдены' : 'Нет локальных треков')}</p>}
    {matches.length > limit && <button className="button show-more" type="button"
      onClick={() => setLimit(limit + pageSize)}>{t('Показать ещё')}</button>}
  </details>
}
