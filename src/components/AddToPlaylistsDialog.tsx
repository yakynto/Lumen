import { motion } from '../renderer/MotionController'
import { useEffect, useId, useRef, useState } from 'react'
import { ListPlus } from 'lucide-react'
import { countLabel, t } from '../renderer/language'
import { useLibrary } from '../store/useLibrary'
import type { Playlist } from '../types/library'
import type { TrackKey } from '../types/track'
import { SearchBox } from './ui'

export function AddToPlaylistsDialog({ tracks, playlists, close, complete }: {
  tracks: TrackKey[]; playlists: Playlist[]; close: () => void; complete: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = () => motion.closeDialog(dialog.current, close)
  const inFlight = useRef(false)
  const heading = useId()
  const search = useId()
  const update = useLibrary(state => state.update)
  const [query, setQuery] = useState('')
  const [checked, setChecked] = useState<Set<number>>(() => new Set())
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const playlistIds = playlists.filter(playlist => checked.has(playlist.id)).map(playlist => playlist.id)
  const matches = playlists.filter(playlist => playlist.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const destinations = playlistIds.length + Number(creating)
  const canAdd = tracks.length > 0 && destinations > 0 && (!creating || !!name.trim())

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    document.getElementById(search)?.focus()
    return () => element.close()
  }, [search])

  async function add() {
    if (inFlight.current || !canAdd) return
    inFlight.current = true
    setPending(true)
    setFailed(false)
    const result = await update({
      kind: 'addTracksToPlaylists', playlistIds,
      tracks: tracks.map(({ providerId, trackId }) => ({ providerId, trackId })),
      ...(creating ? { newPlaylistName: name.trim() } : {}),
    })
    if (result !== undefined) {
      complete()
      return
    }
    inFlight.current = false
    setPending(false)
    setFailed(true)
  }

  return <dialog ref={dialog} className="playlist-favorite-dialog add-to-playlists-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!inFlight.current) dismiss() }}>
    <form onSubmit={event => { event.preventDefault(); void add() }} aria-busy={pending}>
      <h2 id={heading}><ListPlus size={19} aria-hidden="true" />{t('Добавить в плейлист')}</h2>
      <fieldset disabled={pending}>
        <SearchBox value={query} onChange={setQuery} label={t('Поиск по плейлистам')} inputId={search} onEnter={() => {}} />
        {matches.length > 0 ? <div className="playlist-destinations" role="group" aria-label={t('Плейлисты')}>
          {matches.map(playlist => <label key={playlist.id} className="playlist-destination">
            <input type="checkbox" checked={checked.has(playlist.id)} onChange={event => {
              const next = new Set(checked)
              if (event.currentTarget.checked) next.add(playlist.id)
              else next.delete(playlist.id)
              setChecked(next)
            }} />
            <span>{playlist.name}</span>
          </label>)}
        </div> : <p role="status">{t(query.trim() ? 'Плейлисты не найдены' : 'Плейлистов пока нет')}</p>}
        <label className="playlist-destination">
          <input type="checkbox" checked={creating} onChange={event => setCreating(event.currentTarget.checked)} />
          <span>{t('Создать новый плейлист')}</span>
        </label>
        {creating && <input className="select" aria-label={t('Название плейлиста')} placeholder={t('Название плейлиста')}
          value={name} onChange={event => setName(event.currentTarget.value)} maxLength={80} required />}
      </fieldset>
      <p role="status">{t('Выбрано: {tracks} · Плейлистов: {playlists}', {
        tracks: countLabel(tracks.length), playlists: destinations,
      })}</p>
      {failed && <p role="alert">{t('Не удалось сохранить изменения.')}</p>}
      <div className="playlist-import-actions">
        <button type="button" className="button" onClick={dismiss} disabled={pending}>{t('Отмена')}</button>
        <button type="submit" className="button primary" disabled={!canAdd || pending}>
          {t(pending ? 'Добавление…' : 'Добавить')}
        </button>
      </div>
    </form>
  </dialog>
}
