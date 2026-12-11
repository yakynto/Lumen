import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { Check, ImagePlus, ListPlus, Plus, X } from 'lucide-react'
import { countLabel, t } from '../renderer/language'
import { motion } from '../renderer/MotionController'
import { useLibrary } from '../store/useLibrary'
import { playlistCoverMaxBytes, type LibraryAction, type Playlist } from '../types/library'
import { trackKey, type TrackKey } from '../types/track'
import { Cover, IconButton, SearchBox } from './ui'

export interface PlaylistDestination {
  tracks: readonly TrackKey[]
  complete: (() => void) | undefined
}

type Tab = 'existing' | 'create'
type DestinationAction = Extract<LibraryAction, { kind: 'addTracksToPlaylists' }>
const tabs: readonly Tab[] = ['existing', 'create']

export function AddToPlaylistsDialog({ tracks, playlists, close, complete }: PlaylistDestination & {
  playlists: readonly Playlist[]; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const outsidePress = useRef(false)
  const inFlight = useRef(false)
  const didAdd = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()
  const update = useLibrary(state => state.update)
  const [tab, setTab] = useState<Tab>('existing')
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [cover, setCover] = useState<File | null>(null)
  const [pending, setPending] = useState<number | 'create' | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const keys = tracks.map(({ providerId, trackId }) => ({ providerId, trackId }))
  const selected = new Set(keys.map(trackKey))
  const search = query.trim().toLocaleLowerCase()
  const matches = playlists.filter(playlist => playlist.name.toLocaleLowerCase().includes(search))

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    document.getElementById(id + '-search')?.focus()
    return () => { if (element.open) element.close() }
  }, [id])

  function dismiss() {
    motion.closeDialog(dialog.current, () => {
      close()
      if (didAdd.current) complete?.()
    })
  }

  function outside(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientX < rect.left || event.clientX >= rect.right ||
      event.clientY < rect.top || event.clientY >= rect.bottom
  }

  async function add(destination: number | 'create') {
    if (inFlight.current || !keys.length || (destination === 'create' && !name.trim())) return
    inFlight.current = true
    setPending(destination)
    setNotice('')
    setError('')
    try {
      let action: DestinationAction = { kind: 'addTracksToPlaylists', tracks: keys, playlistIds: [] }
      if (destination === 'create') action = { ...action, newPlaylistName: name.trim(),
        ...(cover ? { newPlaylistCover: await cover.arrayBuffer() } : {}) }
      else action.playlistIds = [destination]
      const count = await update(action)
      if (count === undefined) throw new Error('Playlist update failed')
      didAdd.current = true
      if (destination === 'create') {
        setName('')
        setCover(null)
        setQuery('')
        setTab('existing')
        setNotice(t('Плейлист создан.'))
        requestAnimationFrame(() => document.getElementById(id + '-search')?.focus())
      } else {
        setNotice(t(count ? 'Выбранные треки добавлены в плейлисты.' : 'Все выбранные треки уже есть в этих плейлистах.'))
      }
    } catch {
      setError(t('Не удалось сохранить изменения.'))
    } finally {
      inFlight.current = false
      setPending(null)
    }
  }

  return <dialog ref={dialog} className="playlist-favorite-dialog add-to-playlists-dialog" aria-labelledby={id + '-title'}
    onPointerDown={event => { outsidePress.current = outside(event) }}
    onClick={event => { if (outsidePress.current && outside(event)) dismiss(); outsidePress.current = false }}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
      else if (event.key === ' ' && event.target === list.current) event.stopPropagation()
    }}>
    <header className="playlist-picker-heading">
      <div>
        <h2 id={id + '-title'}><ListPlus size={21} aria-hidden="true" />{t('Добавить в плейлист')}</h2>
        {selected.size > 1 && <p>{t('Выбрано: {tracks}', { tracks: countLabel(selected.size) })}</p>}
      </div>
      <IconButton icon={X} label={t('Закрыть')} onClick={dismiss} />
    </header>
    <div className="playlist-picker-tabs" role="tablist" aria-label={t('Плейлисты')}>
      {tabs.map((value, index) => <button key={value} type="button" className="button" role="tab"
        id={id + '-' + value} aria-controls={id + '-panel-' + value} aria-selected={value === tab} tabIndex={value === tab ? 0 : -1}
        onClick={() => setTab(value)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          event.stopPropagation()
          const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : 1 - index]!
          setTab(next)
          document.getElementById(id + '-' + next)?.focus()
        }}>{t(value === 'existing' ? 'Добавить в плейлист' : 'Создать плейлист')}</button>)}
    </div>
    <section hidden={tab !== 'existing'} role="tabpanel" className="playlist-picker-panel"
      id={id + '-panel-existing'} aria-labelledby={id + '-existing'} aria-busy={pending !== null}>
      <SearchBox value={query} onChange={value => { setQuery(value); if (list.current) list.current.scrollTop = 0 }}
        label={t('Поиск по плейлистам')} inputId={id + '-search'} />
      {matches.length > 0 ? <ul className="playlist-destinations" ref={list} tabIndex={0} aria-label={t('Плейлисты')}>
        {matches.map(playlist => {
          const included = playlist.tracks.reduce((count, item) => count + Number(selected.has(trackKey(item))), 0)
          const added = included === selected.size
          return <li key={playlist.id} className="playlist-destination">
            <Cover track={playlist} className="playlist-destination-cover" />
            <div className="playlist-destination-copy">
              <strong>{playlist.name}</strong>
              <span>{countLabel(playlist.tracks.length)}</span>
            </div>
            <button type="button" className="button playlist-destination-add" disabled={added || pending !== null}
              aria-label={t(added ? 'Добавлено в «{name}»' : 'Добавить в «{name}»', { name: playlist.name })}
              onClick={() => { void add(playlist.id) }}>
              {added ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              {t(added ? 'Добавлено' : pending === playlist.id ? 'Добавление…' : 'Добавить')}
            </button>
          </li>
        })}
      </ul> : <p className="playlist-picker-empty">{t(search ? 'Плейлисты не найдены' : 'Плейлистов пока нет')}</p>}
    </section>
    <section hidden={tab !== 'create'} role="tabpanel" className="playlist-picker-panel"
      id={id + '-panel-create'} aria-labelledby={id + '-create'} aria-busy={pending !== null}>
      <form className="playlist-picker-create" onSubmit={event => { event.preventDefault(); void add('create') }}>
        <label htmlFor={id + '-name'}>{t('Название плейлиста')}</label>
        <input id={id + '-name'} className="select" value={name} onChange={event => setName(event.currentTarget.value)}
          maxLength={80} required disabled={pending !== null} />
        <div className="playlist-picker-artwork">
          <label className="button playlist-picker-file"><ImagePlus size={17} aria-hidden="true" />
            {t('Выбрать обложку')}
            <input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" aria-label={t('Выбрать обложку')}
              disabled={pending !== null} onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (!file) return
                if (file.size < 12 || file.size > playlistCoverMaxBytes || !/\.(png|jpe?g)$/i.test(file.name)) {
                  setError(t('Не удалось открыть обложку. Выберите PNG или JPEG до 8 МиБ.'))
                  return
                }
                setError('')
                setCover(file)
              }} />
          </label>
          {cover && <><span>{cover.name}</span><IconButton icon={X} label={t('Убрать обложку')}
            disabled={pending !== null} onClick={() => setCover(null)} /></>}
        </div>
        <button type="submit" className="button primary" disabled={!name.trim() || pending !== null}>
          {t(pending === 'create' ? 'Добавление…' : 'Создать')}
        </button>
      </form>
    </section>
    {error ? <p className="playlist-picker-message" role="alert">{error}</p> :
      notice && <p className="playlist-picker-message" role="status">{notice}</p>}
  </dialog>
}
