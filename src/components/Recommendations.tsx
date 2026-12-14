import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, AudioLines, ChevronLeft, ChevronRight, Play, RefreshCw, Shuffle } from 'lucide-react'
import { locale, t } from '../renderer/language'
import { displayTrack, useMetadata } from '../store/metadata'
import { useRecommendations } from '../store/useRecommendations'
import { canPlay, playback } from '../store/usePlayback'
import { useLibrary } from '../store/useLibrary'
import type { LibraryTrack } from '../types/library'
import { chartLinks, type ChartSource } from '../types/recommendations'
import { trackKey } from '../types/track'
import { SearchTrackList } from './SearchTrackList'
import type { TrackActions } from './TrackList'
import { Empty, IconButton } from './ui'
import { motion } from '../renderer/MotionController'

type CarouselScroll = {
  element: HTMLDivElement
  target: number
  velocity: number
  frame: number
}

function chartDescription(source: ChartSource) {
  if (source.provider === 'listenbrainz') return t('Мировые прослушивания участников ListenBrainz')
  const region = new Intl.DisplayNames([locale()], { type: 'region' })
  if (source.provider === 'appleMusic') return source.countries.map(country => region.of(country)).join(', ')
  return source.countries.length ? t('Интернет-радио · {countries}', { countries: source.countries.map(country => region.of(country)).join(', ') }) :
    t('Мировой чарт интернет-радио')
}

export function Recommendations({ library, actions, onViewAll, onBack }: {
  library: LibraryTrack[]; actions: TrackActions
} & ({ onViewAll: () => void; onBack?: never } | { onBack: () => void; onViewAll?: never })) {
  useMetadata(state => state.revision)
  const { result, loading, failed, load, hide } = useRecommendations()
  const viewport = useRef<HTMLDivElement>(null)
  const scrolling = useRef<CarouselScroll | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const [edges, setEdges] = useState({ previous: false, next: false })
  const saved = new Map(library.map(track => [trackKey(track), track]))
  const tracks = (result?.tracks ?? []).map((track): LibraryTrack => {
    const known = saved.get(trackKey(track))
    return known ??
      { ...displayTrack(track), searchOnly: track.providerId === 'soundcloud',
      favorite: false, likedAt: null, likeOrder: null, missing: track.providerId === 'local', addedOrder: null, lastPlayed: null }
  })
  const playable = tracks.filter(canPlay)
  const source = result?.source
  const popularSubtitle = source && !source.countries.length ? t('Популярное в мире') : t('Популярное в СНГ')
  const subtitle = result?.mode === 'mixed' || (result?.mode === 'personal' && tracks.length > 0)
    ? t('На основе ваших любимых треков') : result?.mode === 'personal'
      ? t('Подбираем музыку по вашим лайкам') : popularSubtitle
  const label = t('Рекомендации')
  const all = !!onBack
  useLayoutEffect(() => {
    if (all) heading.current?.focus({ preventScroll: true })
  }, [all])

  function updateEdges() {
    const element = viewport.current
    if (!element) return
    const previous = element.scrollLeft > 1
    const next = element.scrollWidth - element.clientWidth - element.scrollLeft > 1
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.parentElement === element.parentElement &&
      ((!previous && focused.classList.contains('recommendation-previous')) ||
       (!next && focused.classList.contains('recommendation-next')))) element.focus({ preventScroll: true })
    setEdges(old => old.previous === previous && old.next === next ? old : { previous, next })
  }

  function cancelScroll() {
    const active = scrolling.current
    if (!active) return
    cancelAnimationFrame(active.frame)
    active.element.removeAttribute('data-carousel-scrolling')
    scrolling.current = undefined
  }

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (width !== element.clientWidth) {
        width = element.clientWidth
        cancelScroll()
      }
      updateEdges()
    })
    observer.observe(element)
    updateEdges()
    return () => { observer.disconnect(); cancelScroll() }
  }, [tracks.length, loading])

  function step(direction: -1 | 1) {
    const element = viewport.current
    const [first, second] = element?.querySelectorAll<HTMLElement>('.search-track-row') ?? []
    if (!element || !first || !second) return
    const stride = second.getBoundingClientRect().left - first.getBoundingClientRect().left
    if (stride <= 0) return
    const previous = scrolling.current
    const max = element.scrollWidth - element.clientWidth
    const index = Math.round((previous?.target ?? element.scrollLeft) / stride) + direction
    const target = Math.max(0, Math.min(max, index * stride))
    if (previous?.target === target) return
    const from = element.scrollLeft
    const distance = target - from
    const duration = motion.carouselDuration()
    if (!duration || Math.abs(distance) < .5) {
      cancelScroll()
      element.scrollTo({ left: target, behavior: 'instant' })
      return
    }

    if (previous) cancelAnimationFrame(previous.frame)
    const limit = 3 * Math.abs(distance) / duration
    const velocity = Math.max(-limit, Math.min(limit, previous?.velocity ?? 0))
    // Break the current snap only while Motion writes intermediate scroll positions.
    element.setAttribute('data-carousel-scrolling', '')
    const active: CarouselScroll = { element, target, velocity, frame: 0 }
    scrolling.current = active
    const started = performance.now()
    const advance = (now: number) => {
      const progress = motion.carouselDuration() ? Math.min(1, Math.max(0, (now - started) / duration)) : 1
      // Enter at the current velocity and end at rest, including when a click changes the destination.
      const p2 = progress * progress, p3 = p2 * progress
      const tangent = velocity * duration
      const position = from + distance * (3 * p2 - 2 * p3) + tangent * (p3 - 2 * p2 + progress)
      active.velocity = (distance * (6 * progress - 6 * p2) + tangent * (3 * p2 - 4 * progress + 1)) / duration
      element.scrollTo({ left: position, behavior: 'instant' })
      if (progress === 1) cancelScroll()
      else active.frame = requestAnimationFrame(advance)
    }
    active.frame = requestAnimationFrame(advance)
  }

  function play(shuffle: boolean) {
    if (!playable.length) return
    if (playback.state().shuffle !== shuffle) playback.toggleShuffle()
    const first = shuffle ? playable[Math.floor(Math.random() * playable.length)]! : playable[0]!
    actions.play(first, playable)
  }

  const cards = <SearchTrackList tracks={tracks} actions={actions} selected={null} layout="covers"
    label={label} loading={loading && !tracks.length} loadingLabel={t('Подбираем рекомендации…')} onHide={track => {
      void hide(track).catch(() => useLibrary.setState({ message: t('Не удалось скрыть рекомендацию.') }))
    }} />
  const empty = <Empty icon={AudioLines}
    title={failed || result?.limited ? t('Рекомендации пока недоступны') : t('Подходящих рекомендаций пока нет')} />

  return <section className={'recommendations ' + (all ? 'recommendations-page' : 'home-section')}
    aria-labelledby="recommendations-heading" aria-busy={loading}>
    {onBack && <button type="button" className="button recommendation-back" onClick={onBack}>
      <ArrowLeft size={15} />{t('На главную')}
    </button>}
    <div className="section-heading recommendations-heading">
      <div>{all ? <h1 id="recommendations-heading" ref={heading} tabIndex={-1}>{label}</h1>
        : <h2 id="recommendations-heading">{label}</h2>}<p>{subtitle}</p></div>
      <div className="recommendation-tools">
        {all ? <>
          <IconButton icon={RefreshCw} label={t('Обновить рекомендации')} disabled={loading} onClick={() => {
            viewport.current?.scrollTo({ left: 0, behavior: 'instant' })
            void load(true)
          }} />
          <button type="button" className="button primary" disabled={!playable.length} onClick={() => play(false)}>
            <Play size={15} />{t('Воспроизвести всё')}
          </button>
          <button type="button" className="button" disabled={playable.length < 2} onClick={() => play(true)}>
            <Shuffle size={15} />{t('Перемешать')}
          </button>
        </> : <>
        <button type="button" className="text-button recommendation-view-all" onClick={onViewAll}>{t('Посмотреть все')}</button>
        <IconButton icon={Play} label={t('Воспроизвести подборку')} disabled={!playable.length} onClick={() => play(false)} />
        <IconButton icon={Shuffle} label={t('Перемешать подборку')} disabled={playable.length < 2} onClick={() => play(true)} />
        <IconButton icon={RefreshCw} label={t('Обновить рекомендации')} disabled={loading} onClick={() => {
          cancelScroll()
          viewport.current?.scrollTo({ left: 0, behavior: 'instant' })
          void load(true)
        }} />
        </>}
      </div>
    </div>
    {source && tracks.length > 0 && <p className="recommendation-source">
      {result?.mode === 'mixed' && <>{t('В подборку также входят популярные треки.')} </>}
      {chartDescription(source)}{source.provider === 'tuneping' && <> · {t('по метаданным станций')}</>}
      {source.through && <> · {t('данные до {date}', { date: new Intl.DateTimeFormat(locale(), {
        day: 'numeric', month: 'short', timeZone: 'UTC',
      }).format(new Date(source.through)) })}</>}
      {result?.stale && <> · {t('сохранённая подборка')}</>}{' · '}
      <a href={chartLinks[source.provider]} className="text-button" onClick={event => {
        event.preventDefault()
        void window.lumen.openChartSource(source.provider).catch(() => useLibrary.setState({ message: t('Не удалось открыть источник трека.') }))
      }}>{source.provider === 'appleMusic' ? 'Apple Music' : source.provider === 'tuneping' ? 'Data by Tuneping' : 'ListenBrainz'}</a>
    </p>}
    {tracks.length > 0 || loading ? all ? cards : <div className="recommendation-carousel">
      <IconButton icon={ChevronLeft} className="recommendation-arrow recommendation-previous"
        label={t('Предыдущая рекомендация')} aria-controls="recommendation-viewport" hidden={!edges.previous}
        tabIndex={edges.previous ? 0 : -1} aria-hidden={!edges.previous} onClick={() => step(-1)} />
      <div id="recommendation-viewport" className="recommendation-viewport" ref={viewport} tabIndex={-1}
        onScroll={updateEdges} onWheel={cancelScroll} onPointerDown={cancelScroll} onKeyDown={event => {
          if (event.target !== event.currentTarget || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
          event.preventDefault()
          step(event.key === 'ArrowLeft' ? -1 : 1)
        }}>
        {cards}
      </div>
      <IconButton icon={ChevronRight} className="recommendation-arrow recommendation-next"
        label={t('Следующая рекомендация')} aria-controls="recommendation-viewport" hidden={!edges.next}
        tabIndex={edges.next ? 0 : -1} aria-hidden={!edges.next} onClick={() => step(1)} />
    </div> : empty}
  </section>
}
