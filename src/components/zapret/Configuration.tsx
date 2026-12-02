import { useState } from 'react'
import type { Installation, ZapretSnapshot } from '../../types/zapret'
import { SearchBox } from '../ui'
import { date, Fact, files, states } from './Status'

const game = { disabled: 'Disabled', all: 'TCP and UDP', tcp: 'TCP', udp: 'UDP' }
const ipsets = { any: 'Пустой список. Фильтр по этому списку допускает любой IP-адрес.',
  none: 'Список содержит служебный адрес-заглушку.', loaded: 'Загружен непустой список адресов.' }
export function family(name: string) {
  if (/SIMPLE FAKE/i.test(name)) return 'SIMPLE FAKE'
  if (/FAKE TLS AUTO/i.test(name)) return 'FAKE TLS AUTO'
  if (/\bEXP\b/i.test(name)) return 'EXP'
  if (/\bALT\d*\b/i.test(name)) return 'ALT'
  return /^general\.bat$/i.test(name) ? 'General' : 'Другие профили'
}
export function active(data: ZapretSnapshot) {
  const s = data.system
  if (s.service === 'running' && s.strategy) return s.strategy
  if (s.running === false && (s.service === 'absent' || s.service === 'stopped')) return 'Нет активного профиля'
  return 'Не определён'
}
export function Profiles({ data, busy, select }: { data: ZapretSnapshot; busy: boolean; select: (value: string | null) => void }) {
  const [query, setQuery] = useState('')
  const profiles = data.installation?.profiles ?? []
  const filtered = profiles.filter(n => n.toLowerCase().includes(query.trim().toLowerCase()))
  const saved = data.prefs.profile
  // Keep the selected value visible even if filtering or an external deletion hides it.
  return <><dl><Fact label="Активный профиль Windows">{active(data)}</Fact><Fact label="Выбран в Lumen">{saved ?? 'Не выбран'}</Fact></dl>
    <SearchBox value={query} onChange={setQuery} label="Найти профиль"/>
    <label className="zap-field">Профиль в настройках Lumen
      <select className="select" value={saved ?? ''} disabled={busy || (!profiles.length && !saved)} onChange={e => select(e.target.value || null)}>
        <option value="">Не выбран</option>
        {saved && !filtered.includes(saved) && <option value={saved}>{saved}{!profiles.includes(saved) ? ' · недоступен' : ''}</option>}
        {[...new Set(filtered.map(family))].map(group => <optgroup key={group} label={group}>{filtered.filter(p => family(p) === group)
          .map(name => <option key={name} value={name}>{name}</option>)}</optgroup>)}
      </select></label>
    <small className="settings-note">{data.installation?.profilesReadable ? 'Найдено профилей: ' + filtered.length + ' из ' + profiles.length : 'Каталог профилей недоступен.'}</small>
    <p className="settings-note">Выбор сохраняется в Lumen. Системный профиль назначает администратор устройства.</p></>
}
export function Services({ data }: { data: ZapretSnapshot }) {
  return <><dl><Fact label="Служба Windows · zapret">{states[data.system.service]}</Fact><Fact label="Драйвер WinDivert">{states[data.system.driver]}</Fact>
    <Fact label="Стратегия в реестре службы">{data.system.strategy ?? 'Нет данных'}</Fact><Fact label="Активный профиль">{active(data)}</Fact></dl>
    <details className="zap-details" open><summary>Операции администратора</summary>
      <dl><Fact label="Install Service">Регистрация службы с выбранной администратором стратегией.</Fact>
        <Fact label="Reinstall Service">В версии 1.10.4 повторная установка входит в Install Service.</Fact>
        <Fact label="Remove Services">Удаление служб средствами администратора.</Fact></dl></details></>
}
export function AutoCheck({ data, busy, toggle }: { data: ZapretSnapshot; busy: boolean; toggle: (v: boolean) => void }) {
  return <><label className="settings-row"><span><strong>Автопроверка релизов в Lumen</strong><small>Раз в сутки, пока Lumen открыт.</small></span>
    <input type="checkbox" role="switch" checked={data.prefs.autoCheck} disabled={busy} onChange={e => toggle(e.target.checked)}/></label>
    <p className="settings-note">Последняя проверка · {date(data.release?.at)}</p></>
}
export function Advanced({ data, busy, toggle }: { data: ZapretSnapshot; busy: boolean; toggle: (v: boolean) => void }) {
  const i = data.installation
  return <>{i?.version && i.version !== '1.10.4' && <p className="settings-feedback">Для этой версии разбор настроек фильтра не подтверждён.</p>}
    <details className="zap-details" open><summary>Game Filter</summary><dl><Fact label="Режим">{i?.game ? game[i.game.mode] : 'Нет данных'}</Fact>
      <Fact label="Заданный диапазон TCP">{i?.game?.tcp ?? 'Нет данных'}</Fact><Fact label="Заданный диапазон UDP">{i?.game?.udp ?? 'Нет данных'}</Fact></dl>
      <p className="settings-note">После изменения настроек администратору требуется перезапустить Zapret.</p></details>
    <details className="zap-details" open><summary>IPSet Filter</summary><dl><Fact label="Текущий режим">{i?.ipset ?? 'Нет данных'}</Fact>
      {Object.entries(ipsets).map(([key, value]) => <Fact key={key} label={key}>{value}</Fact>)}</dl><p className="settings-note">Фильтрация может затронуть трафик других приложений.</p></details>
    <details className="zap-details"><summary>Auto-Update Check</summary><dl><Fact label="Флаг Service Manager">{i?.nativeAuto == null ? 'Нет данных' : i.nativeAuto ? 'Включён' : 'Выключен'}</Fact></dl>
      <AutoCheck data={data} busy={busy} toggle={toggle}/></details>
    <details className="zap-details"><summary>Replace active fakes</summary><FakeFiles installation={i}/></details></>
}
function FakeFiles({ installation }: { installation: Installation | null }) {
  const list = installation?.fakes ?? []
  return <>{!installation?.fakesReadable && <p className="settings-note">Каталог bin недоступен.</p>}
    {list.map(item => {
      const active = /^ACTIVE_/i.test(item.name)
      const matches = active && item.hash ? list.filter(n => !/^ACTIVE_/i.test(n.name) && n.hash === item.hash).map(n => n.name) : []
      return <div className="zap-native" key={item.name}><strong>{active ? (/DISCORD/i.test(item.name) ? 'Discord UDP' : 'Game UDP') + ' · ' : ''}{item.name}</strong>
        <small>{files[item.state]}{item.size !== null && ' · ' + item.size.toLocaleString('ru-RU') + ' байт'}</small>
        {item.hash && <code title="SHA-256">{item.hash}</code>}{active && item.hash && <small>{matches.length ? 'Совпадает с ' + matches.join(', ') : 'Совпадений в каталоге нет.'}</small>}
      </div>
    })}</>
}
