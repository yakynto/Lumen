import { ArrowLeft, FileUp, Layers, MessageSquareText, Minus, Pencil, Plus, RotateCcw, X } from 'lucide-react'
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { t } from '../renderer/language'
import { playback } from '../store/usePlayback'
import { lyricsOffsetLimitMs, type LyricsLine, type LyricsManualQuery, type LyricsResult } from '../types/lyrics'
import { trackKey, type Track } from '../types/track'
import { IconButton } from './ui'
import { LyricsEditor, LyricsRecognitionControl } from './LyricsRecognitionControl'
import { LyricsVariants, timingLabel } from './LyricsVariants'
import { rt } from './LyricsRecognitionSettings'
import { LyricsLines } from './LyricsLines'
import { usePreferences } from '../store/preferences'
import { ArtworkAtmosphere } from './ArtworkAtmosphere'

const labels = {
  synced: 'Синхронизированный текст найден',
  plain: 'Найден обычный текст',
  instrumental: 'Инструментальная композиция',
  'not-found': 'Текст для этой версии не найден',
  'network-error': 'Не удалось подключиться к источнику текстов',
}

function LyricsView({ track, visible, fullscreen }: { track: Track; visible: boolean; fullscreen: boolean }) {
  const viewId = useId()
  const { providerId, trackId } = track
  const preferences = usePreferences(state => state.lyrics)
  const sampledDuration = useStore(playback.store, state => state.mediaPosition === null ? null :
    Math.round(state.duration))
  const loading = useStore(playback.store, state => state.phase === 'Loading')
  const [lookup, setLookup] = useState<{ duration: number | null; result: LyricsResult }>()
  const [imported, setImported] = useState<LyricsResult>()
  const [attempt, setAttempt] = useState(0)
  const [recognitionRevision, setRecognitionRevision] = useState(0)
  const [libraryRevision, setLibraryRevision] = useState(0)
  const [editing, setEditing] = useState(false)
  const [personalEditing, setPersonalEditing] = useState(false)
  const [showVariants, setShowVariants] = useState(false)
  const [variants, setVariants] = useState<LyricsResult['variants']>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const duration = sampledDuration ?? lookup?.duration ?? null
  const ready = (preferences.autoSearch && duration !== null) || (visible && !loading) || !!lookup
  const previousAttempt = useRef(0)
  const { autoSearch, autoSelect, sourceOrder, disabledSources, preferSynced, preferWord, multiSource, useRecognition } = preferences
  const sourceKey = JSON.stringify([sourceOrder, disabledSources])

  useEffect(() => {
    function onLocalChange(event: Event) {
      const { track: target, sender } = (event as CustomEvent<{ track: string; sender: string }>).detail
      if (sender !== viewId && target === trackKey({ providerId, trackId })) {
        setImported(undefined)
        setVariants(undefined)
        setLibraryRevision(value => value + 1)
      }
    }
    window.addEventListener('lumen-lyrics-updated', onLocalChange)
    return () => window.removeEventListener('lumen-lyrics-updated', onLocalChange)
  }, [providerId, trackId, viewId])

  function notifyOtherPanels() {
    window.dispatchEvent(new CustomEvent('lumen-lyrics-updated', { detail: { track: trackKey(track), sender: viewId } }))
  }

  useEffect(() => {
    if (!ready || imported) return
    let active = true
    const retry = attempt !== previousAttempt.current
    void window.lumen.lookupLyrics({ providerId, trackId }, duration, retry).then(result => {
      if (active && !result.cancelled) { previousAttempt.current = attempt; setLookup({ duration, result }) }
    }, () => {
      if (active) {
        previousAttempt.current = attempt
        setLookup({ duration, result: { match: { status: 'network-error' }, source: null, offsetMs: 0 } })
      }
    })
    return () => { active = false }
  }, [providerId, trackId, duration, ready, attempt, imported, recognitionRevision, libraryRevision, autoSearch,
    autoSelect, sourceKey, preferSynced, preferWord, multiSource, useRecognition])

  const result = imported ?? (lookup?.duration === duration ? lookup.result : undefined)
  async function importFile() {
    setBusy(true)
    setMessage('')
    try {
      const selected = await window.lumen.importLyrics({ providerId, trackId })
      if (selected.status === 'imported') { setImported(selected.lyrics); setVariants(undefined); notifyOtherPanels() }
      else if (selected.status === 'invalid') setMessage(rt('Не удалось прочитать файл текста.', 'Could not read the lyrics file.'))
    } catch { setMessage('Не удалось импортировать текст.') }
    finally { setBusy(false) }
  }

  async function changeOffset(offsetMs: number) {
    setBusy(true)
    setMessage('')
    try {
      await window.lumen.setLyricsOffset({ providerId, trackId }, offsetMs, result?.recognition ? 'recognition' : result?.variant?.id)
      setLookup(value => value && { ...value, result: { ...value.result, offsetMs } })
      setImported(value => value && { ...value, offsetMs })
      notifyOtherPanels()
    } catch { setMessage('Не удалось сохранить смещение.') }
    finally { setBusy(false) }
  }

  function retry() {
    if (!result?.pinned) {
      setLookup(undefined)
      setAttempt(count => count + 1)
      return
    }
    void searchVariants()
  }

  async function searchVariants(query?: LyricsManualQuery) {
    setShowVariants(true)
    setBusy(true)
    setMessage('')
    try {
      const found = await window.lumen.lookupLyrics({ providerId, trackId }, duration, true, query ? { query } : undefined)
      if (found.cancelled) return
      setVariants(found.variants ?? [])
      if (found.match.status === 'network-error') setMessage(rt('Источники текста временно недоступны.', 'Lyrics sources are unavailable.'))
    } catch { setMessage(rt('Не удалось завершить поиск.', 'Could not complete the lookup.')) }
    finally { setBusy(false) }
  }

  async function chooseVariant(id: string | null) {
    setBusy(true)
    setMessage('')
    try {
      const selected = await window.lumen.selectLyrics({ providerId, trackId }, id)
      setImported(id === null ? undefined : selected)
      setLookup({ duration, result: selected })
      setVariants(undefined)
      setShowVariants(false)
      notifyOtherPanels()
    } catch { setMessage(rt('Вариант недоступен. Повторите поиск.', 'This version is unavailable. Try searching again.')) }
    finally { setBusy(false) }
  }

  async function savePersonal(rows: LyricsLine[]) {
    const written = rows.filter(row => row.text.trim() || Number.isFinite(row.timeMs))
    const hasTiming = written.some(row => Number.isFinite(row.timeMs))
    if (hasTiming && written.some(row => !Number.isSafeInteger(row.timeMs) || row.timeMs < 0 || row.timeMs > 3_600_000)) throw new Error('Invalid timestamps')
    const content = written.map(row => {
      if (!hasTiming) return row.text
      const seconds = Math.floor(row.timeMs / 1000)
      const mark = `[${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.${String(row.timeMs % 1000).padStart(3, '0')}]`
      return row.text.split('\n').map(line => mark + line).join('\n')
    }).join('\n')
    const saved = await window.lumen.saveLyricsEdit({ providerId, trackId }, hasTiming ? 'lrc' : 'txt', content)
    if (saved.status !== 'imported') throw new Error('Invalid lyrics')
    setImported(saved.lyrics)
    setVariants(undefined)
    notifyOtherPanels()
  }

  const status = result?.match.status
  const manual = !autoSearch && !attempt && status === 'not-found'
  const available = variants ?? result?.variants ?? []
  const personalRows = result?.variant?.editable && result.match.status === 'synced' ? result.match.lines.map(line => ({
    timeMs: Math.max(0, line.timeMs - (result.match.status === 'synced' ? result.match.fileOffsetMs : 0)), text: line.text,
  })) : result?.variant?.editable && result.match.status === 'plain' ? result.match.text.split('\n').map(text => ({ timeMs: NaN, text })) :
    [{ timeMs: NaN, text: '' }]
  const compact = fullscreen && (status === 'synced' || status === 'plain') && !editing && !personalEditing
  const versionsLabel = showVariants ? rt('Вернуться к тексту', 'Back to lyrics') : rt('Другие варианты текста', 'Other lyrics versions')
  const editorLabel = result?.variant?.editable ? rt('Править свой текст', 'Edit local lyrics') : rt('Создать свой текст', 'Create local lyrics')
  return <div className="lyrics-view" data-compact={compact || undefined}>
    <p className="lyrics-track" title={track.title}>{track.title}{track.artist ? ` · ${track.artist}` : ''}</p>
    <p className={'lyrics-status' + (!showVariants && !personalEditing &&
      (!status || ['not-found', 'instrumental', 'network-error'].includes(status)) ? ' lyrics-empty' : '')}
      role="status" data-lyrics-state={status ?? 'searching'}>
      {result?.recognition ? `${rt('Распознано ИИ', 'AI recognized')} · ${new Intl.DisplayNames([rt('ru', 'en')], { type: 'language' })
        .of(result.recognition.language)}` : manual ? rt('Автоматический поиск выключен', 'Automatic lookup is off') :
        status === 'not-found' && available.length ? rt('Есть варианты текста', 'Lyrics alternatives available') :
          compact && result?.variant ? timingLabel(result.variant.timing) :
          t(status ? labels[status] : 'Поиск текста…')}{result?.variant && !compact && ` · ${timingLabel(result.variant.timing)}`}
      {result?.source && (result.variant?.url ? <> · <button className="lyrics-source-link" type="button" onClick={() => {
        void window.lumen.openLyricsSource({ providerId, trackId }, result.variant!.id).catch(() =>
          setMessage(rt('Не удалось открыть источник.', 'Could not open the source.')))
      }}>{result.source}</button></> : ` · ${result.source}`)}
      {result?.variant?.credit && ` · ${result.variant.credit}`}
    </p>
    {visible && showVariants && <LyricsVariants title={track.title} artist={track.artist ?? ''} variants={available}
      current={result?.variant?.id} pinned={!!result?.pinned} busy={busy} manualSearch={query => { void searchVariants(query) }}
      choose={id => { void chooseVariant(id) }} />}
    {visible && personalEditing && <LyricsEditor initial={personalRows} close={() => setPersonalEditing(false)} save={savePersonal}
      stamp={() => {
        const position = playback.store.getState().mediaPosition
        if (position === null) return null
        const effectiveOffset = result?.variant?.editable ? result.offsetMs : 0
        return Math.max(0, Math.round(position - effectiveOffset))
      }} />}
    {visible && !showVariants && !editing && !personalEditing && result?.match.status === 'synced' &&
      <LyricsLines match={result.match} offsetMs={result.offsetMs} preferences={preferences} />}
    {!showVariants && !personalEditing && result?.match.status === 'plain' && <div className="lyrics-scroll lyrics-plain" tabIndex={0} style={{
      '--lyrics-size': `${preferences.fontSize}px`, '--lyrics-leading': preferences.lineHeight, '--lyrics-weight': preferences.weight,
    } as React.CSSProperties}>{result.match.text}</div>}
    {!editing && !personalEditing && <div className="lyrics-actions lyrics-tools">
      <button type="button" className="button" disabled={busy} aria-label={t('Импорт TXT / LRC')} title={t('Импорт TXT / LRC')}
        onClick={() => { void importFile() }}>
        <FileUp size={compact ? 16 : 15} />{!compact && t('Импорт TXT / LRC')}
      </button>
      <button type="button" className="button lyrics-versions" disabled={busy} aria-label={versionsLabel} title={versionsLabel} onClick={() => {
        if (showVariants) setShowVariants(false)
        else if (available.length > 1 || variants) setShowVariants(true)
        else void searchVariants()
      }}>{compact ? <>{showVariants ? <ArrowLeft size={16} /> : <Layers size={16} />}
        <span>{showVariants ? rt('К тексту', 'Back') : rt('Варианты', 'Versions')}</span></> : versionsLabel}</button>
      {!showVariants && <button type="button" className="button" disabled={busy} aria-label={editorLabel} title={editorLabel}
        onClick={() => setPersonalEditing(true)}>{compact ? <Pencil size={16} /> : editorLabel}</button>}
      {(status === 'network-error' || status === 'not-found') && <button type="button" className="button" onClick={retry}>
        {manual ? rt('Найти текст', 'Find lyrics') : rt('Повторить поиск', 'Retry lookup')}</button>}
      {result?.match.status === 'synced' && <div className="lyrics-offset" role="group" aria-label={t('Смещение текста')}>
        <IconButton icon={Minus} label={t('Текст раньше на 100 мс')} disabled={busy || result.offsetMs <= -lyricsOffsetLimitMs}
          onClick={() => { void changeOffset(Math.max(-lyricsOffsetLimitMs, result.offsetMs - 100)) }} />
        <output aria-label={t('Смещение текста')}>{t('{offset} мс', { offset: result.offsetMs > 0 ? `+${result.offsetMs}` : result.offsetMs })}</output>
        <IconButton icon={Plus} label={t('Текст позже на 100 мс')} disabled={busy || result.offsetMs >= lyricsOffsetLimitMs}
          onClick={() => { void changeOffset(Math.min(lyricsOffsetLimitMs, result.offsetMs + 100)) }} />
        <IconButton icon={RotateCcw} label={t('Сбросить смещение')} disabled={busy || result.offsetMs === 0}
          onClick={() => { void changeOffset(0) }} />
      </div>}
    </div>}
    {visible && !showVariants && !personalEditing && providerId === 'local' && useRecognition && <LyricsRecognitionControl track={{ providerId, trackId }} result={result}
      refresh={setRecognitionRevision} setResult={value => setLookup({ duration, result: value })}
      editing={editing} setEditing={setEditing} />}
    {message && <p className="lyrics-status" role="status">{t(message)}</p>}
  </div>
}

function LyricsPlaybackObserver({ track }: { track: Track | undefined }) {
  const enabled = usePreferences(state => state.lyrics.autoSearch && state.lyrics.prefetch)
  const active = useStore(playback.store, state => state.active)
  const providerId = track?.providerId
  const trackId = track?.trackId
  const next = useStore(playback.store, state => {
    if (state.repeat === 'one') return undefined
    const index = state.queue.findIndex(entry => entry.id === state.active)
    return index >= 0 ? state.queue[index + 1]?.track : undefined
  })
  useEffect(() => {
    void window.lumen.focusLyrics(providerId && trackId ? { providerId, trackId } : null).catch(() => undefined)
  }, [providerId, trackId])
  useEffect(() => {
    if (enabled && next) void window.lumen.lookupLyrics({ providerId: next.providerId, trackId: next.trackId },
      next.durationMs, false, { prefetch: true }).catch(() => undefined)
  }, [enabled, active, next])
  return null
}

export const LyricsIcon = MessageSquareText

function trackView(track: Track, visible: boolean, fullscreen = false) {
  return <LyricsView key={JSON.stringify([trackKey(track), track.title, track.artist, track.album, track.metadata.artistCredit, track.metadata.lyricsKey])}
    track={track} visible={visible} fullscreen={fullscreen} />
}

export function FullscreenLyrics({ track, preview }: { track: Track | undefined; preview: boolean }) {
  const panelStyle = usePreferences(state => state.lyrics.panelStyle)
  return <section className="lyrics-full-panel" data-panel-style={panelStyle} aria-label={t('Текст песни')}>
    <header className="lyrics-heading"><LyricsIcon size={16} /><h2>{t('Текст песни')}</h2></header>
    {track && !preview ? trackView(track, true, true) : <p className="lyrics-status">{preview ?
      rt('Панель синхронизированного текста', 'Synced lyrics panel') : t('Нет текущего трека')}</p>}
  </section>
}

export const LyricsControl = memo(function LyricsControl({ track, fullscreen }: { track: Track | undefined; fullscreen: boolean }) {
  const id = useId()
  const panel = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)
  const glow = usePreferences(state => state.glow)
  const enabled = !!track && !fullscreen
  useLayoutEffect(() => {
    if (!enabled) panel.current?.hidePopover()
  }, [enabled])

  function close() {
    panel.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }

  return <>
    <LyricsPlaybackObserver track={track} />
    <button ref={trigger} type="button" className="icon-button" disabled={!enabled} popoverTarget={enabled ? id : undefined}
      aria-haspopup="dialog" aria-expanded={visible} aria-label={t('Текст песни')} title={t('Текст песни')}><LyricsIcon size={17} /></button>
    {createPortal(<section ref={panel} id={id} popover="manual" role="dialog" aria-labelledby={id + '-title'}
      className="lyrics-popover" onToggle={event => setVisible(event.newState === 'open')}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') { event.preventDefault(); close() }
      }}>
      {visible && <ArtworkAtmosphere artwork={track?.artwork} enabled={glow} fallbackColor="transparent" />}
      <header className="panel-heading"><h2 id={id + '-title'}>{t('Текст песни')}</h2>
        <IconButton icon={X} label={t('Закрыть текст песни')} onClick={close} /></header>
      {track && trackView(track, visible)}
    </section>, document.body)}
  </>
})
