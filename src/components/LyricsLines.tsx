import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useStore } from 'zustand'
import { activeLyricsLine } from '../lyrics/lrc'
import { t } from '../renderer/language'
import { motion } from '../renderer/MotionController'
import { playback } from '../store/usePlayback'
import type { LyricsLine, LyricsMatch, LyricsPreferences, LyricsWord } from '../types/lyrics'
import { rt } from './LyricsRecognitionSettings'

const navigationKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

function KaraokeLine({ words, offset }: { words: LyricsWord[]; offset: number }) {
  const active = useStore(playback.store, state => {
    const position = (state.mediaPosition ?? -Infinity) - offset
    const next = words.findIndex(word => word.endMs > position)
    return next === -1 ? words.length * 2 : next * 2 + Number(words[next]!.timeMs <= position)
  })
  return words.map((word, index) => <span key={index} data-lyrics-word={active === index * 2 + 1 ? 'current' : active > index * 2 ? 'past' : 'next'}>{word.text}</span>)
}

function Verse({ line, offset, karaoke }: { line: LyricsLine; offset: number; karaoke: boolean }) {
  return <span className="lyrics-verse">
    {karaoke && line.words?.length ? <KaraokeLine words={line.words} offset={offset} /> : line.text}
    {line.background && <span className="lyrics-secondary">{line.background}</span>}
    {line.romanization && <span className="lyrics-secondary">{line.romanization}</span>}
    {line.translation && <span className="lyrics-secondary">{line.translation}</span>}
  </span>
}

export function LyricsLines({ match, offsetMs, preferences }: {
  match: Extract<LyricsMatch, { status: 'synced' }>; offsetMs: number; preferences: LyricsPreferences
}) {
  const offset = offsetMs - match.fileOffsetMs
  const list = useRef<HTMLOListElement>(null)
  const frame = useRef(0)
  const previousRevision = useRef(-1)
  const [following, setFollowing] = useState(true)
  const [centerRequest, setCenterRequest] = useState(0)
  const active = useStore(playback.store, state => {
    if (state.mediaPosition === null) return -1
    const mostRecent = activeLyricsLine(match.lines, state.mediaPosition, offset)
    if (mostRecent < 0) return -1
    const position = state.mediaPosition - offset
    const line = match.lines[mostRecent]!
    if (line.endMs === undefined || line.endMs > position || line.duet?.some(voice => (voice.endMs ?? Infinity) > position)) return mostRecent
    for (let index = mostRecent - 1; index >= 0; index--) {
      const previous = match.lines[index]!
      if ((previous.endMs ?? 0) > position || previous.duet?.some(voice => (voice.endMs ?? 0) > position)) return index
    }
    return -1
  })
  const revision = useStore(playback.store, state => state.progressRevision)

  function stopFollowing() {
    cancelAnimationFrame(frame.current)
    setFollowing(false)
  }

  useLayoutEffect(() => {
    const pane = list.current!
    const direct = previousRevision.current !== revision
    previousRevision.current = revision
    if (!following || !preferences.autoScroll) return
    function center(animate: boolean) {
      cancelAnimationFrame(frame.current)
      const current = pane.querySelector<HTMLElement>('[aria-current=true]')
      if (!current && (active >= 0 || !direct && pane.scrollTop > 0)) return
      const from = pane.scrollTop
      const target = current ? Math.max(0, Math.min(pane.scrollHeight - pane.clientHeight,
        current.offsetTop - (pane.clientHeight - current.offsetHeight) * 0.39)) : 0
      const duration = animate && Math.abs(target - from) < pane.clientHeight ? motion.lyricsScrollDuration() : 0
      if (!duration || Math.abs(target - from) < 1) { pane.scrollTop = target; return }
      const started = performance.now()
      function step(now: number) {
        const fraction = Math.min(1, (now - started) / duration)
        pane.scrollTop = from + (target - from) * (1 - (1 - fraction) ** 3)
        if (fraction < 1) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    }
    center(!direct)
    const current = pane.querySelector('[aria-current=true]')
    // ResizeObserver first reports the initial box, which has already been measured above.
    let initial = true
    const changes = new ResizeObserver(() => { if (initial) initial = false; else center(false) })
    changes.observe(pane)
    if (current) changes.observe(current)
    return () => { changes.disconnect(); cancelAnimationFrame(frame.current) }
  }, [active, match, revision, following, centerRequest, preferences.autoScroll, preferences.fontSize, preferences.lineHeight, preferences.weight])

  function returnToLine() {
    if (preferences.autoScroll) {
      setFollowing(true)
      setCenterRequest(value => value + 1)
      return
    }
    const pane = list.current!
    const row = pane.querySelector<HTMLElement>('[aria-current=true]')
    if (row) pane.scrollTop = row.offsetTop - (pane.clientHeight - row.offsetHeight) * 0.39
    else if (active < 0) pane.scrollTop = 0
  }

  const style = { '--lyrics-size': `${preferences.fontSize}px`, '--lyrics-weight': preferences.weight,
    '--lyrics-leading': preferences.lineHeight, '--lyrics-dim': (100 - preferences.dim) / 100 } as CSSProperties
  return <div className="lyrics-reader" style={style}>
    <ol className="lyrics-scroll lyrics-lines" ref={list} tabIndex={0} aria-label={t('Синхронизированный текст')}
      onWheel={stopFollowing} onPointerDown={event => {
        if (event.pointerType === 'touch' || event.target === event.currentTarget) stopFollowing()
      }} onKeyDown={event => { if (navigationKeys.has(event.key)) stopFollowing() }}>
      {match.lines.map((line, index) => line.text && <li key={line.timeMs}
        data-line={index < active ? 'past' : index === active ? 'current' : 'next'} aria-current={index === active ? 'true' : undefined}>
        <button type="button" className="lyrics-line" onClick={() => {
          setFollowing(true)
          void playback.seek(line.timeMs + offset)
        }}>{[line, ...line.duet ?? []].map((verse, voice) => <Verse key={voice} line={verse} offset={offset}
          karaoke={index === active && preferences.wordSync} />)}</button>
      </li>)}
    </ol>
    <div className="lyrics-follow">
      {(!following || !preferences.autoScroll) && <button className="button" type="button" onClick={returnToLine}>
        {rt('К текущей строке', 'Back to current line')}</button>}
    </div>
  </div>
}
