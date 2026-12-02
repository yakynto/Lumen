import { useEffect, useId, useRef, useState } from 'react'
import { Heart, MoreHorizontal } from 'lucide-react'
import { t } from '../renderer/language'
import { useLibrary } from '../store/useLibrary'
import type { Playlist } from '../types/library'
import { trackKey } from '../types/track'
import { menuPlacement } from './TrackList'
import { IconButton } from './ui'

export function PlaylistMenu({ playlist }: { playlist: Playlist }) {
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const [expanded, setExpanded] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const label = t('Добавить все треки в любимые')
  useEffect(() => {
    if (!expanded) return
    const close = () => menu.current?.hidePopover()
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [expanded])

  return <>
    <IconButton icon={MoreHorizontal} label={t('Действия с плейлистом «{name}»', { name: playlist.name })}
      className="playlist-menu-trigger" aria-expanded={expanded} popoverTarget={menuId} onClick={event => {
        const element = menu.current!
        const position = menuPlacement(event.currentTarget)
        Object.assign(element.style, { left: position.left + 'px', width: position.width + 'px',
          top: 'top' in position ? position.top + 'px' : '', bottom: 'bottom' in position ? position.bottom + 'px' : '' })
      }} />
    <div id={menuId} ref={menu} popover="auto" className="track-menu playlist-menu-popover" role="group"
      aria-label={t('Действия с плейлистом «{name}»', { name: playlist.name })}
      onToggle={event => setExpanded(event.newState === 'open')}>
      <button type="button" autoFocus onClick={() => { menu.current?.hidePopover(); setConfirm(true) }}>
        <Heart size={15} aria-hidden="true" />{label}
      </button>
    </div>
    {confirm && <FavoritePlaylistDialog playlist={playlist} close={() => setConfirm(false)} />}
  </>
}

function FavoritePlaylistDialog({ playlist, close }: { playlist: Playlist; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const tracks = useLibrary(state => state.library.tracks)
  const update = useLibrary(state => state.update)
  const favorites = new Set(tracks.filter(track => track.favorite).map(trackKey))
  const total = playlist.tracks.length
  const liked = playlist.tracks.filter(track => favorites.has(trackKey(track))).length
  const remaining = total - liked

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function add() {
    if (inFlight.current || remaining === 0) return
    inFlight.current = true
    setPending(true)
    setFailed(false)
    const id = await update({ kind: 'favoritePlaylist', id: playlist.id })
    if (id !== undefined) {
      close()
      return
    }
    inFlight.current = false
    setPending(false)
    setFailed(true)
  }

  return <dialog ref={dialog} className="playlist-favorite-dialog" aria-labelledby="playlist-favorite-heading"
    onCancel={event => { event.preventDefault(); if (!inFlight.current) close() }}>
    <form onSubmit={event => { event.preventDefault(); void add() }} aria-busy={pending}>
      <h2 id="playlist-favorite-heading"><Heart size={19} aria-hidden="true" />{t('Добавить все треки в любимые?')}</h2>
      <p className="playlist-favorite-name">{playlist.name}</p>
      <dl className="playlist-favorite-counts">
        <div><dt>{t('Всего треков')}</dt><dd>{total}</dd></div>
        <div><dt>{t('Уже в любимых')}</dt><dd>{liked}</dd></div>
        <div><dt>{t('Будет добавлено')}</dt><dd>{remaining}</dd></div>
      </dl>
      {remaining === 0 && <p role="status">{t(total ? 'Все треки плейлиста уже в любимых.' : 'В плейлисте пока нет треков.')}</p>}
      {failed && <p role="alert">{t('Не удалось сохранить изменения.')}</p>}
      <div className="playlist-import-actions">
        <button type="button" className="button" onClick={close} disabled={pending} autoFocus>{t('Отмена')}</button>
        <button type="submit" className="button primary" disabled={pending || remaining === 0}>
          {t(pending ? 'Добавление…' : 'Добавить')}
        </button>
      </div>
    </form>
  </dialog>
}
