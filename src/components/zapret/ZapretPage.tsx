import { motion } from '../../renderer/MotionController'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Activity, ArrowLeft, ClipboardList, Download, FolderOpen, Gauge, Layers, RefreshCw, RotateCcw, Server, SlidersHorizontal, Trash2, X } from 'lucide-react'
import type { DiagnosticReport, ZapretSnapshot } from '../../types/zapret'
import { PageHeader } from '../LibraryPages'
import { IconButton, SearchBox } from '../ui'
import { active, Advanced, AutoCheck, Profiles, Services } from './Configuration'
import { date, Fact, files, Indicator, NativeReports, Report, states } from './Status'
import { observePlayer } from './observePlayer'
import './zapret.css'

const sections = [
  ['overview', 'Основные', Gauge], ['profiles', 'Режимы', Layers], ['services', 'Службы', Server],
  ['advanced', 'Дополнительные настройки', SlidersHorizontal], ['updates', 'Обновления', Download],
  ['diagnostics', 'Диагностика и тестирование', Activity], ['log', 'Журнал событий', ClipboardList],
] as const
type Section = typeof sections[number][0]
const lastSection = 'lumen-zapret-section'
function savedSection(): Section {
  try { return sections.find(([key]) => key === localStorage.getItem(lastSection))?.[0] ?? 'overview' }
  catch { return 'overview' }
}
const api = () => window.lumen.zapret
const updateResult = (d: ZapretSnapshot) => !d.release ? 'Ещё не проверялось' : d.release.error ?? (
  d.newer === null ? 'Релиз найден. Версия установки неизвестна.' : d.newer ? 'Доступно обновление' : 'Новых версий нет')
const levelName = { error: 'Ошибка', warning: 'Предупреждение', info: 'Информация' }

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const dismiss = () => motion.closeDialog(ref.current, close)
  useEffect(() => { const el = ref.current!; el.showModal(); return () => el.close() }, [])
  return <dialog ref={ref} className="zap-dialog" aria-labelledby="zap-modal-title" onCancel={e => { e.preventDefault(); dismiss() }}>
    <header><h2 id="zap-modal-title">{title}</h2><IconButton icon={X} label="Закрыть" onClick={dismiss}/></header>{children}
  </dialog>
}
function Overview({ data }: { data: ZapretSnapshot }) {
  const s = data.system, latest = data.history[0], site = latest?.soundcloud.find(item => item.label === 'Сайт SoundCloud')
  const running = s.running === null ? 'Не проверено' : s.running ? 'Запущен' : 'Остановлен'
  return <dl className="zap-overview">
    <Fact label="Установленная версия">{data.installation?.version ?? 'Не определена'}</Fact>
    <Fact label="Zapret · winws.exe"><Indicator state={s.running === null ? 'unknown' : s.running ? 'pass' : 'warning'}>{running}</Indicator></Fact>
    <Fact label="WinDivert">{states[s.driver]}</Fact><Fact label="Служба Windows">{states[s.service]}</Fact>
    <Fact label="Текущий профиль">{active(data)}</Fact><Fact label="Обновления">{updateResult(data)}</Fact>
    <Fact label="Последняя диагностика">{date(latest?.at)}</Fact>
    <Fact label="Сайт SoundCloud"><Indicator state={site?.status ?? 'unknown'}>{site?.status === 'pass' ? 'Доступен' : site?.status === 'error' ? 'Не ответил' : 'Не проверено'}</Indicator></Fact>
  </dl>
}
function Updates({ data, busy, run, toggle }: { data: ZapretSnapshot; busy: boolean; run: () => void; toggle: (v: boolean) => void }) {
  const list = data.installation?.list, release = data.release
  return <><h3>Check for Updates</h3><dl><Fact label="Установленная версия">{data.installation?.version ?? 'Нет данных'}</Fact>
    <Fact label="Последний официальный релиз">{release?.version ?? 'Нет данных'}</Fact><Fact label="Дата выпуска">{date(release?.published)}</Fact>
    <Fact label="Результат проверки">{updateResult(data)}</Fact></dl>
    <button type="button" className="button" disabled={busy} onClick={run}><RefreshCw size={15}/>Проверить релизы GitHub</button>
    <AutoCheck data={data} busy={busy} toggle={toggle}/>
    {release?.version && <details className="zap-details"><summary>Изменения в {release.version}</summary>
      <p className="zap-release">{release.notes || 'Автор не опубликовал описание.'}</p></details>}
    <details className="zap-details" open><summary>Update IPSet List</summary><dl><Fact label="Файл списка">{list ? files[list.state] : 'Нет данных'}</Fact>
      <Fact label="Режим">{data.installation?.ipset ?? 'Нет данных'}</Fact><Fact label="Изменение файла на диске">{date(list?.modified)}</Fact></dl></details>
    <details className="zap-details" open><summary>Update Hosts File</summary><dl><Fact label="Системный hosts">{files[data.hosts.state]}</Fact>
      <Fact label="Размер">{data.hosts.size == null ? 'Нет данных' : data.hosts.size + ' байт'}</Fact>
      <Fact label="Изменение на диске">{date(data.hosts.modified)}</Fact></dl></details>
    <p className="settings-note">Обновлением компонентов, IPSet и системного hosts управляет администратор.</p></>
}
export function ZapretPage({ back }: { back: () => void }) {
  const [section, setSection] = useState<Section>(savedSection)
  const [data, setData] = useState<ZapretSnapshot | null>(null)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState<'reset' | 'clear' | DiagnosticReport | null>(null)
  const mounted = useRef(true), pending = useRef(false)
  const operate = useCallback(async (action?: () => Promise<string | void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      const message = await action?.()
      const snapshot = await api().snapshot()
      if (mounted.current) { setData(snapshot); if (action || message) setNotice(message || '') }
    } catch { if (mounted.current) setNotice('Не удалось получить данные. Проверьте доступ к выбранной папке Zapret и повторите попытку.') }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }, [])
  useEffect(() => {
    mounted.current = true
    const refresh = () => { if (document.visibilityState === 'visible') void operate() }
    void operate()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted.current = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [operate])
  const action = (run: () => Promise<string | void>) => { void operate(run) }
  const toggle = (v: boolean) => action(() => api().autoCheck(v))
  const folder = () => action(async () => (await api().chooseFolder()) ? 'Каталог Zapret выбран.' : '')
  const inspect = () => action(async () => { await api().diagnose(await observePlayer()); return 'Диагностический отчёт сохранён.' })
  const saveReport = (at: number) => action(async () => await api().exportReport(at) ? 'Отчёт экспортирован.' : '')
  const latest = data?.history[0]
  function navigate(value: Section) {
    setSection(value)
    try { localStorage.setItem(lastSection, value) } catch { /* Storage is optional. */ }
  }
  const events = data?.events.filter(e => (e.message + ' ' + levelName[e.level] + ' ' + date(e.at)).toLowerCase().includes(query.toLowerCase().trim()))
  return <div className="settings-page zap-page">
    <button type="button" className="zap-back" onClick={back}><ArrowLeft size={15}/> Настройки Lumen</button>
    <PageHeader title="Zapret" actions={<button type="button" className="button" disabled={busy} onClick={() => void operate()}
      title="Перечитать файлы и состояние Windows"><RefreshCw size={15}/>{busy ? 'Проверяем…' : 'Обновить статус'}</button>}/>
    <nav className="zap-nav" aria-label="Разделы Zapret">{sections.map(([id, label, Icon]) => <button className="button" type="button" key={id}
      aria-current={section === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={15}/>{label}</button>)}</nav>
    {notice && <p className="settings-feedback" role="status">{notice}</p>}
    {!data ? <p className="settings-note" role="status">{busy ? 'Читаем состояние Windows…' : 'Состояние недоступно.'}</p> :
      <section className="settings-group zap-section" aria-busy={busy}><h2>{sections.find(([id]) => id === section)?.[1]}</h2>
        {section === 'overview' && <><Overview data={data}/><div className="zap-source">
          <div><strong>Папка Zapret</strong><small>{data.location === 'none' ? 'Для переносной версии выберите папку с service.bat.' :
            !data.installation?.version ? 'Прежняя папка недоступна или изменилась.' : data.location === 'service' ? 'Определена по службе Windows.' : 'Выбрана в Lumen.'}</small></div>
          <button className="button" type="button" disabled={busy} onClick={folder}><FolderOpen size={15}/>Выбрать папку</button></div>
          <div className="zap-footer"><small>Обновлено · {date(data.observedAt)}</small><button type="button" className="button" disabled={busy} onClick={() => setModal('reset')}>
            <RotateCcw size={14}/>Сбросить настройки раздела</button></div></>}
        {section === 'profiles' && <Profiles data={data} busy={busy} select={name => action(() => api().selectProfile(name))}/>}
        {section === 'services' && <><Services data={data}/><button type="button" className="button" disabled={busy} onClick={() => void operate()}>
          <RefreshCw size={15}/>Check Status</button></>}
        {section === 'advanced' && <Advanced data={data} busy={busy} toggle={toggle}/>}
        {section === 'updates' && <Updates data={data} busy={busy} toggle={toggle} run={() => action(() => api().checkUpdates())}/>}
        {section === 'diagnostics' && <><div className="zap-tools"><button className="button" type="button" disabled={busy} onClick={inspect}><Activity size={15}/>Проверить в Lumen</button>
          {latest && <button type="button" className="button" disabled={busy} onClick={() => saveReport(latest.at)}><Download size={15}/>Экспорт отчёта</button>}</div>
          {latest ? <Report report={latest}/> : <p className="settings-note">Диагностика ещё не запускалась.</p>}
          <details className="zap-details"><summary>История проверок Lumen · {data.history.length}</summary>{data.history.map(report =>
            <button className="button" key={report.at} type="button" onClick={() => setModal(report)}>{date(report.at)} · {Math.round(report.duration / 1000)} с</button>)}</details>
          <h3>Штатные тесты Zapret</h3><p className="settings-note">Сводки последних 30 отчётов из папки результатов Service Manager.</p>
          <NativeReports reports={data.installation?.reports ?? []} readable={data.installation?.reportsReadable ?? false}/></>}
        {section === 'log' && <><div className="zap-tools"><SearchBox value={query} onChange={setQuery} label="Поиск по журналу"/>
          <button className="button" type="button" disabled={busy || !data.events.length} onClick={() => setModal('clear')}><Trash2 size={15}/>Очистить</button></div>
          {!events?.length && <p className="settings-note">{query ? 'Совпадений нет.' : 'Журнал пока пуст.'}</p>}
          {events?.map((event, index) => <div className="zap-native" key={index}><small>{date(event.at)} · {levelName[event.level]}</small><strong>{event.message}</strong></div>)}</>}
      </section>}
    {modal && <Modal title={modal === 'reset' ? 'Сбросить настройки Zapret в Lumen?' : modal === 'clear' ? 'Очистить журнал Zapret?' : 'Диагностический отчёт'}
      close={() => setModal(null)}>{typeof modal === 'object' ? <><Report report={modal}/><button className="button" disabled={busy} onClick={() => saveReport(modal.at)}>Экспорт отчёта</button></>
        : <><p>{modal === 'reset' ? 'Lumen забудет папку и профиль и выключит автопроверку релизов.' : 'Записи журнала будут удалены. История диагностики хранится отдельно.'}</p>
          <div className="zap-tools"><button className="button" onClick={() => setModal(null)}>Отмена</button><button type="button" className="button" disabled={busy} onClick={() => {
            const reset = modal === 'reset'; setModal(null); action(() => reset ? api().reset() : api().clearLog())
          }}>{modal === 'reset' ? 'Сбросить' : 'Очистить журнал'}</button></div></>}</Modal>}
  </div>
}
