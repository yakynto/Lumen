import { motion } from '../renderer/MotionController'
import { useEffect, useRef, useState } from 'react'
import { CloudDownload, LoaderCircle } from 'lucide-react'
import { profileLink } from '../providers/soundcloud/links'
import { t } from '../renderer/language'
import { notifyPlaylistImport, playlistImportMessage, useSoundCloudImport } from '../store/useSoundCloudImport'
import type { LikesImportProgress, PlaylistImportProgress } from '../types/soundcloudImport'

export function SoundCloudPlaylistDialog({ close, open, refresh }: {
  close: () => void; open?: (id: number) => void; refresh?: { id: number; link: string }
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | null>(null)
  const committing = useRef(false)
  const [link, setLink] = useState(refresh?.link ?? '')
  const [stage, setStage] = useState<'idle' | 'loading' | 'saving'>('idle')
  const [progress, setProgress] = useState<PlaylistImportProgress | LikesImportProgress | null>(null)
  const [error, setError] = useState('')
  const { busy, addPlaylist } = useSoundCloudImport()
  const profile = profileLink(link)
  const profileName = profile && new URL(profile).pathname.slice(1)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => { request.current?.abort(); element.close() }
  }, [])

  function dismiss() {
    if (committing.current) return
    request.current?.abort()
    motion.closeDialog(dialog.current, close)
  }

  async function submit() {
    if (request.current || busy || !link.trim()) return
    const controller = new AbortController()
    request.current = controller
    setError('')
    setProgress(null)
    setStage('loading')
    const result = await addPlaylist(link, controller.signal, setProgress, () => {
      committing.current = true
      setStage('saving')
    }, refresh?.id)
    if (controller.signal.aborted) return
    request.current = null
    committing.current = false
    setStage('idle')
    if (result.status === 'imported' || result.status === 'existing' || result.status === 'updated') {
      notifyPlaylistImport(result, !!profile)
      close()
      open?.(result.playlistId)
    } else if (result.status !== 'cancelled') setError(playlistImportMessage(result, !!profile))
  }

  return <dialog ref={dialog} className="playlist-import-dialog" aria-labelledby="playlist-import-heading"
    onCancel={event => { event.preventDefault(); dismiss() }}>
    <form noValidate onSubmit={event => { event.preventDefault(); void submit() }}>
      <h2 id="playlist-import-heading"><CloudDownload size={19} aria-hidden="true" />
        {t(refresh ? 'Обновить лайки SoundCloud' : 'Импортировать плейлист')}</h2>
      <label htmlFor="playlist-import-link">{t('Ссылка на плейлист или профиль SoundCloud')}</label>
      <input id="playlist-import-link" className="select" type="url" maxLength={2048} autoFocus required
        placeholder="https://soundcloud.com/…" value={link} disabled={stage !== 'idle'} readOnly={!!refresh}
        aria-invalid={error !== '' || undefined} onChange={event => { setLink(event.currentTarget.value); setError('') }} />
      {profileName && stage === 'idle' && <p className="playlist-import-status">
        {refresh ? t('Список треков будет заменён актуальными публичными лайками @{name}.', { name: profileName }) :
          t('Импортировать публичные лайки @{name} отдельным плейлистом?', { name: profileName })}
      </p>}
      {stage !== 'idle' && <p className="playlist-import-status" role="status">
        <LoaderCircle size={16} aria-hidden="true" />
        <span>{stage === 'saving' && t('Сохраняем плейлист…')}
          {stage === 'saving' && progress && ' '}
          {progress ? progress.total === null ? t('Обработано треков: {processed}', { processed: progress.processed }) :
            t('Обработано треков: {processed} из {total}', { processed: progress.processed, total: progress.total }) :
            stage === 'loading' && t('Получаем сведения из SoundCloud…')}</span>
      </p>}
      {error && <p className="playlist-import-error" role="alert">{error}</p>}
      <div className="playlist-import-actions">
        <button type="button" className="button" disabled={stage === 'saving'} onClick={dismiss}>{t('Отмена')}</button>
        <button type="submit" className="button primary" disabled={stage !== 'idle' || busy || !link.trim()}>
          {t(refresh ? 'Обновить лайки' : profile ? 'Импортировать лайки' : 'Импортировать')}</button>
      </div>
    </form>
  </dialog>
}
