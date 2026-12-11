import { useEffect, useState, type CSSProperties } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { dayKey, localDay, shiftDay } from '../library/statisticsCalendar'
import { locale, t } from '../renderer/language'
import { canPlay, statisticsResetEvent } from '../store/usePlayback'
import type { StatisticsReport } from '../types/statistics'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'
import { Cover } from './ui'

export function HomeActivity({ ready, open, library, play }: {
  ready: boolean; open: () => void; library: ReadonlyMap<string, LibraryTrack>; play: (track: LibraryTrack) => void
}) {
  const [report, setReport] = useState<StatisticsReport | null>(null)
  const [pickedDay, setPickedDay] = useState<string>()
  useEffect(() => {
    if (!ready) return
    let active = true
    let version = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      clearTimeout(timer)
      const request = ++version
      if (document.visibilityState !== 'visible') return
      try {
        const next = await window.lumen.statistics('week')
        if (active && request === version) setReport(next)
      } catch {
        if (active && request === version) setReport(null)
      } finally {
        if (active && request === version) timer = setTimeout(refresh, 15_000)
      }
    }
    function reset() { setReport(null); void refresh() }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener(statisticsResetEvent, reset)
    return () => {
      active = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener(statisticsResetEvent, reset)
    }
  }, [ready])

  const today = report?.range.through ?? dayKey(new Date())
  const numbers = new Intl.NumberFormat(locale())
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'short' })
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' })
  const days = report ? Array.from({ length: 7 }, (_, index) => {
    const day = shiftDay(today, index - 6)
    return report.days.find(point => point.day === day) ?? { day, ms: 0, plays: 0 }
  }) : []
  const selected = days.find(point => point.day === pickedDay) ?? days.at(-1)
  const selectedDay = selected?.day ?? today
  const minutes = selected ? numbers.format(Math.round(selected.ms / 60_000)) : '—'
  const tracks = selected ? numbers.format(selected.plays) : '—'
  const leader = report?.dayTracks.find(track => track.day === selectedDay)
  const libraryTrack = leader && library.get(trackKey(leader))
  const playable = libraryTrack && canPlay(libraryTrack) ? libraryTrack : undefined
  const maximum = Math.max(1, ...days.map(day => day.ms))
  return <section className="home-activity" aria-labelledby="home-activity-title">
    <div className="home-activity-heading">
      <h2 id="home-activity-title">{t('Твоя активность')}</h2>
      <button type="button" className="text-button" onClick={open}>{t('Статистика')}<ArrowUpRight size={14} /></button>
    </div>
    <div className="home-activity-body">
      <div className="home-activity-summary" aria-live="polite">
        <time className="home-activity-caption" dateTime={selectedDay}>{selectedDay === today ? t('Сегодня') : date.format(localDay(selectedDay))}</time>
        <dl className="home-activity-totals">
          <div><dt>{t('Минуты')}</dt><dd><span key={selectedDay + minutes}>{minutes}</span></dd></div>
          <div><dt>{t('Треки')}</dt><dd><span key={selectedDay + tracks}>{tracks}</span></dd></div>
        </dl>
      </div>
      <div className="home-activity-track" aria-live="polite">
        <h3 className="home-activity-caption">{t('Трек дня')}</h3>
        <div className="home-activity-track-detail">
          <button type="button" className="home-activity-track-cover" disabled={!playable}
            aria-label={leader ? t('Воспроизвести') + ' · ' + leader.title : t('Нет прослушиваний')}
            onClick={() => { if (playable) play(playable) }}>
            <Cover track={libraryTrack ?? leader} animated />
          </button>
          <div className="home-activity-track-copy" key={selectedDay + (leader ? trackKey(leader) : '')}>
            <strong>{leader?.title ?? t('Нет прослушиваний')}</strong>
            {leader && <small aria-label={t('Прослушиваний: {count}', { count: numbers.format(leader.plays) })}>
              {t('{count} просл.', { count: numbers.format(leader.plays) })}
            </small>}
          </div>
        </div>
      </div>
      {report && <ol className="home-activity-chart" aria-label={t('Минуты за последние семь дней')}>
        {days.map(({ day, ms }) => <li key={day}>
          <button type="button" aria-pressed={day === selectedDay} aria-label={date.format(localDay(day))}
            onClick={() => setPickedDay(day === today ? undefined : day)}
            style={{ '--activity-bar': ms / maximum } as CSSProperties}>
            <span className="home-activity-bar" aria-hidden="true" />
            <span aria-hidden="true">{weekday.format(localDay(day))}</span>
          </button>
        </li>)}
      </ol>}
    </div>
  </section>
}
