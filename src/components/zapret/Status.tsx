import { Activity, CircleAlert, CircleCheck, CircleHelp, CircleX } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Check, CheckStatus, DiagnosticReport, NativeReport } from '../../types/zapret'

export const date = (value?: number | null) => value == null ? 'Нет данных' : new Date(value).toLocaleString('ru-RU')
export const states = { running: 'Работает', stopped: 'Остановлена', pending: 'Переходное состояние', paused: 'Приостановлена', absent: 'Не установлена', unknown: 'Не проверено' }
export const files = { present: 'Доступен', missing: 'Отсутствует', unreadable: 'Недоступен' }
export const checkLabels = { pass: 'Проверка пройдена', warning: 'Предупреждение', error: 'Ошибка', unknown: 'Не проверено' }
const marks = { pass: CircleCheck, warning: CircleAlert, error: CircleX, unknown: CircleHelp }
export function Indicator({ state, children }: { state: CheckStatus; children?: ReactNode }) {
  const Icon = marks[state]
  return <span className="zap-indicator" data-state={state} title={checkLabels[state]}><Icon size={14}/>{children ?? checkLabels[state]}</span>
}
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="zap-fact"><dt>{label}</dt><dd>{children}</dd></div>
}
function Checks({ rows }: { rows: Check[] }) {
  return <ul className="zap-checks">{rows.map(row => <li key={row.label}><div><strong>{row.label}</strong><small>{row.detail}</small></div>
    <Indicator state={row.status}/></li>)}</ul>
}
export function Report({ report }: { report: DiagnosticReport }) {
  return <div className="zap-report"><p className="settings-note"><Activity size={14}/> {date(report.at)} · {(report.duration / 1000).toLocaleString('ru-RU')} с</p>
    <h3>SoundCloud</h3><Checks rows={report.soundcloud}/><h3>Компоненты и Windows</h3><Checks rows={report.local}/></div>
}
export function NativeReports({ reports, readable }: { reports: NativeReport[]; readable: boolean }) {
  return <>{(['standard', 'dpi', 'unknown'] as const).map(kind => {
    const group = reports.filter(report => report.kind === kind)
    if (!group.length && kind === 'unknown') return null
    return <details className="zap-details" key={kind}><summary>{kind === 'standard' ? 'Standard Tests' : kind === 'dpi' ? 'DPI Checkers' : 'Нераспознанные отчёты'} · {group.length}</summary>
      {!group.length && <p className="settings-note">{readable ? 'В папке результатов нет отчётов этого типа.' : 'Папка результатов недоступна.'}</p>}
      {group.map(item => <div className="zap-native" key={item.at}><strong>{date(item.at)}</strong><small>Профилей в отчёте · {item.configs}</small>
        <p>{Object.entries(item.counts).map(([key, number]) => key + ' ' + number).join(' · ') || 'Сводка недоступна.'}</p></div>)}</details>
  })}</>
}
