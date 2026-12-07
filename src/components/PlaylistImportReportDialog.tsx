import { motion } from '../renderer/MotionController'
import { useEffect, useId, useRef, useState } from 'react'
import { ExternalLink, ListMusic, LoaderCircle, RotateCw } from 'lucide-react'
import { t } from '../renderer/language'
import { useLibrary } from '../store/useLibrary'
import { notifyPlaylistImport, playlistImportMessage, useSoundCloudImport } from '../store/useSoundCloudImport'
import { canRetryPlaylistTrack, type PlaylistImportProgress, type PlaylistImportReport,
  type PlaylistSkipReason } from '../types/soundcloudImport'
import { Cover, IconButton } from './ui'

const reasons: Record<PlaylistSkipReason, string> = {
  'missing-entry': 'SoundCloud не передал данные трека.',
  incomplete: 'SoundCloud вернул неполные или некорректные данные трека.',
  'invalid-link': 'SoundCloud вернул некорректную ссылку на трек.',
  'other-kind': 'SoundCloud пометил запись как объект другого типа.',
  'non-public': 'SoundCloud не подтвердил публичный доступ к треку.',
  'embedding-restricted': 'SoundCloud ограничил встраивание трека.',
  'preview-only': 'SoundCloud предоставил только фрагмент трека.',
  'playback-blocked': 'SoundCloud указал, что воспроизведение заблокировано.',
  'not-streamable': 'SoundCloud указал, что потоковое воспроизведение недоступно.',
  'widget-timeout': 'Виджет SoundCloud не завершил загрузку трека вовремя.',
  duplicate: 'Этот трек уже встречался в исходном плейлисте.',
}

export function PlaylistImportReportDialog({ playlistId, close }: { playlistId: number; close: () => void }) {
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = () => motion.closeDialog(dialog.current, close)
  const request = useRef<AbortController | null>(null)
  const busy = useSoundCloudImport(state => state.busy)
  const [report, setReport] = useState<PlaylistImportReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState<PlaylistImportProgress | null>(null)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    let active = true
    const element = dialog.current!
    element.showModal()
    void window.lumen.playlistImportReport(playlistId).then(result => {
      if (!active) return
      setReport(result)
      if (!result) setError(t('Отчёт об импорте недоступен.'))
    }).catch(() => {
      if (active) setError(t('Не удалось прочитать отчёт об импорте.'))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false; request.current?.abort(); element.close() }
  }, [playlistId])

  async function retry(entryId: number | null) {
    if (busy || request.current || !report) return
    const controller = new AbortController()
    request.current = controller
    setError('')
    setFeedback('')
    setProgress(null)
    const result = await useSoundCloudImport.getState().retryPlaylist(playlistId, entryId, controller.signal, setProgress)
    request.current = null
    if (controller.signal.aborted) return
    setProgress(null)
    if (result.status !== 'retried') {
      if (result.status !== 'cancelled') setError(playlistImportMessage(result))
      return
    }
    const { count, skipped } = result.report
    setReport(result.report)
    setFeedback(t('Добавлено при повторном импорте: {count}', { count: count - report.count }))
    const notice = useLibrary.getState().message
    if (typeof notice !== 'string' && notice.skippedPlaylistId === playlistId) {
      notifyPlaylistImport({ status: 'imported', playlistId, count, skipped: skipped.length }, false)
    }
  }

  async function openSource(entryId: number) {
    try { await window.lumen.openSkippedPlaylistTrack(playlistId, entryId) }
    catch { setError(t('Не удалось открыть источник трека.')) }
  }

  return <dialog ref={dialog} className="playlist-favorite-dialog playlist-report-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); dismiss() }}>
    <h2 id={heading}><ListMusic size={19} aria-hidden="true" />{t('Пропущенные треки')}</h2>
    {loading && <p className="playlist-import-status" role="status">{t('Загрузка…')}</p>}
    {report && <p className="playlist-import-status" role="status">{playlistImportMessage({
      status: 'imported', playlistId, count: report.count, skipped: report.skipped.length,
    })}</p>}
    {report && (report.skipped.length ? <ul className="playlist-report-tracks">
      {report.skipped.map(track => <li key={track.id}>
        <Cover track={track} />
        <div className="playlist-report-details">
          <strong>{track.title ?? t('Название недоступно')}</strong>
          {track.artist && <span>{track.artist}</span>}
          <span>{t(reasons[track.reason])}</span>
        </div>
        <div className="playlist-report-track-actions">
          <IconButton icon={ExternalLink} disabled={!track.url}
            label={t(track.url ? 'Открыть в SoundCloud' : 'Ссылка на трек недоступна')}
            onClick={() => { void openSource(track.id) }} />
          {canRetryPlaylistTrack(track) && <IconButton icon={RotateCw} disabled={busy}
            label={t('Повторить импорт трека')} onClick={() => { void retry(track.id) }} />}
        </div>
      </li>)}
    </ul> : <p>{t('Пропущенных треков нет.')}</p>)}
    {request.current && <p className="playlist-import-status" role="status">
      <LoaderCircle size={16} aria-hidden="true" />
      {progress ? t('Обработано треков: {processed} из {total}', { ...progress }) : t('Получаем сведения из SoundCloud…')}
    </p>}
    {feedback && <p role="status">{feedback}</p>}
    {error && <p className="playlist-import-error" role="alert">{error}</p>}
    <div className="playlist-import-actions">
      <button type="button" className="button" onClick={dismiss} autoFocus>{t('Закрыть')}</button>
      {report?.skipped.some(canRetryPlaylistTrack) && <button type="button" className="button primary"
        disabled={busy} onClick={() => { void retry(null) }}>{t('Повторить импорт')}</button>}
    </div>
  </dialog>
}
