import { useState } from 'react'
import type { LyricsManualQuery, LyricsTiming, LyricsVariant } from '../types/lyrics'
import { rt } from './LyricsRecognitionSettings'

export function timingLabel(timing: LyricsTiming) {
  switch (timing) {
    case 'syllable': return rt('Послоговый', 'Syllable timing')
    case 'word': return rt('Пословный', 'Word timing')
    case 'line': return rt('Построчный', 'Line timing')
    case 'plain': return rt('Обычный текст', 'Plain text')
    case 'instrumental': return rt('Инструментал', 'Instrumental')
  }
}

function durationLabel(value: number) {
  const seconds = Math.round(value)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function LyricsVariants({ title, artist, variants, current, pinned, busy, manualSearch, choose }: {
  title: string; artist: string; variants: LyricsVariant[]; current: string | undefined; pinned: boolean; busy: boolean
  manualSearch: (query: LyricsManualQuery) => void; choose: (id: string | null) => void
}) {
  const [query, setQuery] = useState({ title, artist })
  return <div className="lyrics-options lyrics-scroll">
    <form className="lyrics-search-form" onSubmit={event => {
      event.preventDefault()
      if (query.title.trim() && query.artist.trim()) manualSearch(query)
    }}>
      <label>{rt('Название', 'Title')}<input className="select" value={query.title} required maxLength={240}
        onChange={event => setQuery({ ...query, title: event.target.value })} /></label>
      <label>{rt('Исполнитель', 'Artist')}<input className="select" value={query.artist} required maxLength={240}
        onChange={event => setQuery({ ...query, artist: event.target.value })} /></label>
      <button className="button" type="submit" disabled={busy}>{rt('Искать по запросу', 'Search by query')}</button>
    </form>
    {variants.map(variant => <div className="lyrics-variant" key={variant.id}>
      <strong>{variant.title}{variant.artist ? ` · ${variant.artist}` : ''}</strong>
      <small>{[variant.source, timingLabel(variant.timing), variant.durationSeconds === null ? null : durationLabel(variant.durationSeconds),
        `${rt('Совпадение', 'Match')} ${variant.score}%`, variant.translation ? rt('Есть перевод', 'Translation') : null,
        variant.original ? rt('Текст оригинальной версии', 'Original version text') : null].filter(Boolean).join(' · ')}</small>
      {variant.preview && <details><summary>{rt('Предпросмотр', 'Preview')}</summary><p>{variant.preview}</p></details>}
      <button type="button" className="button" disabled={busy || current === variant.id && pinned} onClick={() => choose(variant.id)}>
        {current === variant.id && pinned ? rt('Выбран', 'Selected') : rt('Выбрать', 'Select')}</button>
    </div>)}
    {!variants.length && <p className="lyrics-status">{busy ? rt('Поиск вариантов…', 'Looking for variants…') :
      rt('Вариантов пока нет', 'No variants available')}</p>}
    {pinned && <button className="button" type="button" disabled={busy} onClick={() => choose(null)}>{rt('Вернуть автоматический выбор', 'Restore automatic selection')}</button>}
  </div>
}
