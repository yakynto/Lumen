import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChartNoAxesColumn, ChevronLeft, ChevronRight, Play } from 'lucide-react'
import { dayKey, localDay, monday, shiftDay, statisticsStart } from '../library/statisticsCalendar'
import { locale } from '../renderer/language'
import { statisticsPeriods, type Activity, type NamedRanking, type StatisticsMetrics,
  type StatisticsPeriod, type StatisticsReport, type TrackRanking } from '../types/statistics'
import type { LibrarySnapshot } from '../types/library'
import { trackKey } from '../types/track'
import { canPlay, statisticsResetEvent } from '../store/usePlayback'
import { PageHeader } from './LibraryPages'
import { ListeningHistory } from './CollectionPages'
import type { TrackActions } from './TrackList'
import { Cover, Empty, IconButton, ProviderIcon } from './ui'

const tr = (ru: string, en: string) => locale() === 'en' ? en : ru
function localizedFormats(language: string) {
  return {
    numbers: [0, 1].map(maximumFractionDigits => new Intl.NumberFormat(language, { maximumFractionDigits })),
    day: new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long', day: 'numeric' }),
    shortDay: new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }),
    month: new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' }),
    shortMonth: new Intl.DateTimeFormat(language, { month: 'short', year: '2-digit' }),
  }
}
const formatters = { ru: localizedFormats('ru'), en: localizedFormats('en') }
const num = (value: number, precision = 0) => formatters[locale()].numbers[precision]!.format(value)
const minutes = (value: number) => num(value / 60_000)
const dayLabel = (key: string, short = false) => formatters[locale()][short ? 'shortDay' : 'day'].format(localDay(key))
const detail = (row: Activity) => tr(`Прослушивания: ${num(row.plays)} · Минуты: ${minutes(row.ms)}`,
  `Plays: ${num(row.plays)} · Minutes: ${minutes(row.ms)}`)
const periodNames = () => [tr('Неделя', 'Week'), tr('Месяц', 'Month'), tr('3 месяца', '3 months'),
  tr('Год', 'Year'), tr('Всё время', 'All time')]
const metricLabels = (): [keyof StatisticsMetrics, string][] => [
  ['ms', tr('Минуты прослушивания', 'Listening minutes')], ['plays', tr('Прослушивания', 'Plays')],
  ['tracks', tr('Уникальные треки', 'Unique tracks')], ['artists', tr('Уникальные исполнители', 'Unique artists')],
  ['days', tr('Активные дни', 'Active days')], ['dailyMs', tr('Минут за активный день', 'Minutes per active day')],
  ['streak', tr('Текущая серия · дни', 'Current streak · days')], ['longest', tr('Самая длинная серия · дни', 'Longest streak · days')],
]

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="statistics-card"><h2>{title}</h2>{children}</section>
}

function Metrics({ report }: { report: StatisticsReport }) {
  return <dl className="statistics-metrics">
    {metricLabels().map(([key, label]) => {
      const value = report.metrics[key], previous = report.previous?.[key]
      const change = previous ? (value - previous) / previous * 100 : previous === 0 && value === 0 ? 0 : null
      return <div key={key} className="statistics-card">
        <dt>{label}</dt><dd key={value} className="statistics-number">{key === 'ms' || key === 'dailyMs' ? minutes(value) : num(value)}</dd>
        {previous !== undefined && <dd className="statistics-comparison" title={tr('К предыдущему периоду', 'Compared with the previous period')}>
          {change === null ? tr('Без базы для сравнения', 'No previous baseline') : (change > 0 ? '+' : '') + num(change, 1) + '%'}
        </dd>}
      </div>
    })}
  </dl>
}

type Grouping = 'day' | 'week' | 'month'
type ChartValue = keyof Activity
interface Point extends Activity { key: string; label: string; short: string }

function activityPoints({ range, days }: StatisticsReport, grouping: Grouping): Point[] {
  const points = new Map<string, Point>()
  const bucket = (key: string) => grouping === 'week' ? monday(key) : grouping === 'month' ? key.slice(0, 7) + '-01' : key
  const last = bucket(range.through)
  let key = bucket(range.from)
  while (key <= last) {
    const date = localDay(key)
    const next = grouping === 'month' ? dayKey(new Date(date.getFullYear(), date.getMonth() + 1, 1, 12)) :
      shiftDay(key, grouping === 'week' ? 7 : 1)
    const start = key < range.from ? range.from : key
    const end = next > range.through ? range.through : shiftDay(next, -1)
    const label = grouping === 'month' ? formatters[locale()].month.format(date) :
      start === end ? dayLabel(start) : dayLabel(start, true) + ' – ' + dayLabel(end)
    points.set(key, { key, label, short: grouping === 'month' ? formatters[locale()].shortMonth.format(date) :
      dayLabel(start, true), ms: 0, plays: 0 })
    key = next
  }
  for (const day of days) {
    const point = points.get(bucket(day.day))
    if (point) { point.ms += day.ms; point.plays += day.plays }
  }
  return Array.from(points.values())
}

function Bars({ points, value, label }: { points: Point[]; value: ChartValue; label: string }) {
  const [active, setActive] = useState('')
  const selected = points.find(point => point.key === active)
  const max = points.reduce((top, point) => Math.max(top, point[value]), 0)
  return <div className="statistics-chart" role="group" aria-label={label} onMouseLeave={() => setActive('')}>
    <div className="statistics-chart-detail">
      {selected ? <><strong>{selected.label}</strong><span>{detail(selected)}</span></> :
        <><strong>{label}</strong><span>{max ? tr('Максимум', 'Peak') + ' · ' + (value === 'ms' ? minutes(max) : num(max)) : '—'}</span></>}
    </div>
    <div className="statistics-bars">
      {points.map(point => <button key={point.key} type="button" className="statistics-bar"
        aria-label={point.label + ' · ' + detail(point)} aria-pressed={point.key === active}
        onFocus={() => setActive(point.key)} onMouseEnter={() => setActive(point.key)} onClick={() => setActive(point.key)}
        onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setActive('') }}>
        <span style={{ '--bar-size': (max ? point[value] / max * 100 : 0) + '%' } as CSSProperties} />
      </button>)}
    </div>
    {points.length > 0 && <div className="statistics-axis"><span>{points[0]?.short}</span>
      {points.length > 1 && <span>{points.at(-1)?.short}</span>}</div>}
  </div>
}

function ActivityChart({ report }: { report: StatisticsReport }) {
  const [grouping, setGrouping] = useState<Grouping>('day')
  const [value, setValue] = useState<ChartValue>('ms')
  const [offset, setOffset] = useState(0)
  const lang = locale()
  const points = useMemo(() => activityPoints(report, grouping), [report, grouping, lang])
  const pageSize = 42
  const limit = Math.max(0, Math.ceil(points.length / pageSize) - 1)
  const end = points.length - Math.min(offset, limit) * pageSize
  const shown = points.slice(Math.max(0, end - pageSize), end)
  return <Card title={tr('Активность', 'Activity')}>
    <div className="statistics-controls">
      <select className="select" aria-label={tr('Группировка активности', 'Activity grouping')} value={grouping}
        onChange={event => { setGrouping(event.currentTarget.value as Grouping); setOffset(0) }}>
        <option value="day">{tr('По дням', 'By day')}</option>
        <option value="week">{tr('По неделям', 'By week')}</option>
        <option value="month">{tr('По месяцам', 'By month')}</option>
      </select>
      <select className="select" aria-label={tr('Показатель активности', 'Activity metric')} value={value}
        onChange={event => setValue(event.currentTarget.value as ChartValue)}>
        <option value="ms">{tr('Минуты', 'Minutes')}</option>
        <option value="plays">{tr('Прослушивания', 'Plays')}</option>
      </select>
      {limit > 0 && <div className="statistics-chart-nav">
        <IconButton icon={ChevronLeft} label={tr('Более ранние даты', 'Earlier dates')} disabled={offset >= limit}
          onClick={() => setOffset(offset + 1)} />
        <IconButton icon={ChevronRight} label={tr('Более поздние даты', 'Later dates')} disabled={!offset}
          onClick={() => setOffset(offset - 1)} />
      </div>}
    </div>
    <Bars key={grouping + shown[0]?.key} points={shown} value={value}
      label={value === 'ms' ? tr('Минуты прослушивания', 'Listening minutes') : tr('Прослушивания', 'Plays')} />
  </Card>
}

function Calendar({ report }: { report: StatisticsReport }) {
  const firstYear = Number(report.range.from.slice(0, 4)), lastYear = Number(report.range.through.slice(0, 4))
  const [year, setYear] = useState(lastYear)
  const from = year === firstYear ? report.range.from : year + '-01-01'
  const through = year === lastYear ? report.range.through : year + '-12-31'
  const { cells, months } = useMemo(() => {
    const daily = new Map(report.days.map(day => [day.day, day]))
    const max = report.days.reduce((value, row) => Math.max(row.ms, value), 0)
    const cells = [], months = []
    let key = monday(from)
    while (key <= through) {
      const row = daily.get(key) ?? { ms: 0, plays: 0 }
      if (key >= from && (key === from || key.endsWith('-01'))) {
        months.push({ column: Math.floor(cells.length / 7) + 1, date: key })
      }
      cells.push({ key, row, level: row.ms && max ? Math.ceil(row.ms / max * 4) : 0 })
      key = shiftDay(key, 1)
    }
    return { cells, months }
  }, [report.days, from, through])
  return <Card title={tr('Календарь активности', 'Activity calendar')}>
    {firstYear !== lastYear && <select className="select" aria-label={tr('Год календаря', 'Calendar year')}
      value={year} onChange={event => setYear(Number(event.currentTarget.value))}>
      {Array.from({ length: lastYear - firstYear + 1 }, (_, index) => lastYear - index)
        .map(year => <option key={year}>{year}</option>)}
    </select>}
    <div className="statistics-calendar-scroll">
      <div className="statistics-calendar-inner" style={{ '--calendar-weeks': Math.ceil(cells.length / 7) } as CSSProperties}>
        <div className="statistics-calendar-months" aria-hidden="true">
          {months.map(({ column, date }) => <span key={date} style={{ gridColumn: column }}>
            {localDay(date).toLocaleDateString(locale(), { month: 'short' })}</span>)}
        </div>
        <div className="statistics-calendar" aria-label={tr('Активность по дням', 'Daily activity')}>
          {cells.map(({ key, row, level }) => <span key={key} data-level={level} data-outside={key < from || undefined}
            title={key >= from ? dayLabel(key) + ' · ' + detail(row) : undefined} />)}
        </div>
      </div>
    </div>
    <div className="statistics-legend"><span>{tr('Меньше минут', 'Fewer minutes')}</span>
      {[0, 1, 2, 3, 4].map(level => <i aria-hidden="true" key={level} data-level={level} />)}
      <span>{tr('Больше минут', 'More minutes')}</span>
    </div>
  </Card>
}

type PlayRow = (track: TrackRanking) => (() => void) | undefined
function Rankings({ rows, play, skipped = false }: { rows: TrackRanking[]; play: PlayRow; skipped?: boolean }) {
  return rows.length ? <ol className="statistics-ranking">
    {rows.map((row, index) => {
      const action = play(row)
      return <li key={trackKey(row)}>
        {rows.length > 1 && <span className="statistics-rank">{index + 1}</span>}
        <Cover track={row} />
        <div className="statistics-label"><strong title={row.title}>{row.title}</strong>
          {row.artist && <span title={row.artist}>{row.artist}</span>}</div>
        <span className="statistics-ranking-values" title={detail(row)}>
          <strong>{num(skipped ? row.skips : row.plays)} <small>{skipped ? tr('проп.', 'skips') : tr('просл.', 'plays')}</small></strong>
          <small>{row.ms || !row.plays ? minutes(row.ms) + ' ' + tr('мин', 'min') : '—'}</small>
        </span>
        <IconButton icon={Play} label={action ? tr('Воспроизвести', 'Play') + ' · ' + row.title :
          tr('Трек недоступен для воспроизведения', 'Track unavailable for playback')} disabled={!action} onClick={action} />
      </li>
    })}
  </ol> : <p className="statistics-muted">{skipped ? tr('Пропусков за этот период нет.', 'No skips in this period.') : tr('Нет данных.', 'No data.')}</p>
}

function NamedRankings({ rows }: { rows: NamedRanking[] }) {
  return rows.length ? <ol className="statistics-ranking">
    {rows.map((row, index) => <li key={row.name}>
      {rows.length > 1 && <span className="statistics-rank">{index + 1}</span>}
      <div className="statistics-label"><strong title={row.name}>{row.name}</strong></div>
      <span className="statistics-ranking-values" title={detail(row)}>
        <strong>{num(row.plays)} <small>{tr('просл.', 'plays')}</small></strong>
        <small>{row.ms || !row.plays ? minutes(row.ms) + ' ' + tr('мин', 'min') : '—'}</small>
      </span>
    </li>)}
  </ol> : <p className="statistics-muted">{tr('Нет данных в метаданных треков.', 'No track metadata available.')}</p>
}

function Sources({ rows, name }: { rows: NamedRanking[]; name: (id: string) => string }) {
  const total = rows.reduce((sum, item) => sum + item.plays, 0)
  const all = [...rows]
  for (const id of ['local', 'soundcloud']) if (!all.some(row => row.name === id)) all.push({ name: id, plays: 0, ms: 0 })
  let start = 0
  const stops = rows.map((row, index) => {
    const from = start
    start += row.plays / total * 100
    return 'var(--statistics-source-' + index % 4 + ') ' + from + '% ' + start + '%'
  })
  return total ? <div className="statistics-sources">
    <div className="statistics-ring" aria-hidden="true" style={{ '--ring-stops': stops.join(',') } as CSSProperties} />
    <ul>{all.map((row, index) => <li key={row.name}
      style={{ '--source-color': 'var(--statistics-source-' + index % 4 + ')' } as CSSProperties}>
      <i aria-hidden="true" /><ProviderIcon provider={row.name} /><span title={name(row.name)}>{name(row.name)}</span>
      <strong title={detail(row)}>{num(row.plays / total * 100, 1)}%</strong>
    </li>)}</ul>
  </div> : <p className="statistics-muted">{tr('Пока нет засчитанных прослушиваний.', 'No qualified plays yet.')}</p>
}

function Additional({ report, name }: { report: StatisticsReport; name: (id: string) => string }) {
  const best = (rows: Activity[]) => rows.reduce((best, row, index) =>
    row.ms > (rows[best]?.ms ?? -1) || (row.ms === rows[best]?.ms && row.plays > rows[best]!.plays) ? index : best, 0)
  const active = report.days[best(report.days)]
  const hour = report.hours.some(row => row.ms || row.plays) ? best(report.hours) : null
  const time = (index: number) => String(index % 24).padStart(2, '0') + ':00'
  const values = [
    [tr('Самый активный день', 'Most active day'), active ? dayLabel(active.day, true) : '—'],
    [tr('Любимое время суток', 'Favorite hour'), hour === null ? '—' : time(hour) + ' – ' + time(hour + 1)],
    [tr('Дослушано', 'Completion rate'), report.outcomes.known ?
      num(report.outcomes.completed * 100 / report.outcomes.known, 1) + '%' : '—'],
    [tr('Пропущенные треки', 'Skipped tracks'), num(report.outcomes.skips)],
  ]
  return <>
    <dl className="statistics-metrics statistics-additional">
      {values.map(([label, value]) => <div key={label} className="statistics-card">
        <dt>{label}</dt><dd key={value} className="statistics-number">{value}</dd>
      </div>)}
    </dl>
    <div className="statistics-pair">
      <Card title={tr('Активность по часам', 'Activity by hour')}>
        <Bars points={report.hours.map((row, index) => ({ ...row, key: String(index),
          label: time(index) + ' – ' + time(index + 1), short: time(index) }))}
          value="plays" label={tr('Прослушивания · местное время', 'Plays · local time')} />
      </Card>
      <Card title={tr('Источники музыки', 'Music sources')}><Sources rows={report.sources} name={name} /></Card>
    </div>
  </>
}

export function StatisticsPage({ library, actions, openHistory }: {
  library: LibrarySnapshot; actions: TrackActions; openHistory: boolean
}) {
  const [period, setPeriod] = useState<StatisticsPeriod>(openHistory ? 'all' : 'week')
  const [result, setResult] = useState<{ period: StatisticsPeriod; report: StatisticsReport } | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const historyJumped = useRef(false)
  const report = result?.period === period ? result.report : null
  const tracks = useMemo(() => new Map(library.tracks.map(track => [trackKey(track), track])), [library.tracks])
  const through = report?.range.through ?? dayKey(new Date())
  const from = period === 'all' ? null : report?.range.from ?? statisticsStart(period, through)
  const history = useMemo(() => {
    if (from === null) return library.history
    const start = Date.parse(from + 'T00:00:00')
    const end = Date.parse(shiftDay(through, 1) + 'T00:00:00')
    return library.history.filter(({ listenedAt }) => listenedAt >= start && listenedAt < end)
  }, [from, library.history, through])
  const playRow: PlayRow = row => {
    const track = tracks.get(trackKey(row))
    return track && canPlay(track) ? () => actions.play(track, [track]) : undefined
  }
  const labels = periodNames()

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        const report = await window.lumen.statistics(period)
        if (!cancelled) { setResult({ period, report }); setError(false) }
      } catch {
        if (!cancelled) setError(true)
      } finally {
        if (!cancelled) timer = setTimeout(load, 15_000)
      }
    }
    void load()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [period, retry])

  useEffect(() => {
    function reload() {
      setResult(null)
      setError(false)
      setRetry(value => value + 1)
    }
    window.addEventListener(statisticsResetEvent, reload)
    return () => window.removeEventListener(statisticsResetEvent, reload)
  }, [])

  const historyLayoutReady = Boolean(report) || error
  useEffect(() => {
    if (!openHistory || !historyLayoutReady || historyJumped.current) return
    historyJumped.current = true
    const heading = document.getElementById('statistics-history-heading')
    heading?.closest('section')?.scrollIntoView({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }, [openHistory, historyLayoutReady])

  return <div className="statistics-page">
    <PageHeader title={tr('Статистика', 'Statistics')} />
    <div className="statistics-periods" role="group" aria-label={tr('Период статистики', 'Statistics period')}>
      {statisticsPeriods.map((value, index) => <button className="button" type="button" key={value}
        aria-pressed={value === period} onClick={() => { setPeriod(value); if (error) setRetry(retry + 1); setError(false) }}>
        {labels[index]}</button>)}
    </div>
    {!report ? error ? <Empty icon={ChartNoAxesColumn} title={tr('Не удалось загрузить статистику.', 'Could not load statistics.')}
      action={<button className="button" type="button" onClick={() => { setError(false); setRetry(retry + 1) }}>{tr('Повторить', 'Retry')}</button>} />
      : <p role="status" className="statistics-muted">{tr('Загрузка статистики…', 'Loading statistics…')}</p> : <>
      <Metrics report={report} />
      {!report.days.length && !report.outcomes.skips && <Empty icon={ChartNoAxesColumn}
        title={tr('За этот период прослушиваний нет', 'No listening activity in this period')}>
        {tr('Включите музыку или выберите другой период.', 'Play some music or choose another period.')}
      </Empty>}
      <ActivityChart key={period} report={report} />
      <Calendar key={period + report.range.through.slice(0, 4)} report={report} />
    </>}
    <div className="statistics-rankings">
      <div className="statistics-stack">
        {report && <div className="statistics-leaders">
          <Card title={tr('Самый прослушиваемый трек', 'Most played track')}>
            <Rankings rows={report.tracks.slice(0, 1)} play={playRow} />
          </Card>
          <Card title={tr('Самый прослушиваемый исполнитель', 'Most played artist')}>
            <NamedRankings rows={report.artists.slice(0, 1)} />
          </Card>
        </div>}
        <ListeningHistory key={period} library={library} entries={history} actions={actions} />
      </div>
      {report && <div className="statistics-leaders">
        <Card title={tr('Топ-10 треков', 'Top 10 tracks')}><Rankings rows={report.tracks} play={playRow} /></Card>
        <div className="statistics-stack">
          <Card title={tr('Топ-10 исполнителей', 'Top 10 artists')}><NamedRankings rows={report.artists} /></Card>
          <Card title={tr('Топ-5 жанров', 'Top 5 genres')}><NamedRankings rows={report.genres} /></Card>
        </div>
      </div>}
    </div>
    {report && <>
      <Additional report={report} name={actions.sourceName} />
      <Card title={tr('Чаще всего пропускаемые треки', 'Most skipped tracks')}>
        <Rankings rows={report.skipped} play={playRow} skipped />
      </Card>
      {report.legacy > 0 && <p className="statistics-muted">{tr('Часть записей из старой истории содержит только факт прослушивания.',
        'Some older history entries only record that a play occurred.')}</p>}
    </>}
  </div>
}
