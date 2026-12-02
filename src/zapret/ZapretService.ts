import { execFile } from 'node:child_process'
import { dirname, join, win32 } from 'node:path'
import type { Check, ServiceState, SystemState } from '../types/zapret'
import { file, unreadable } from './files'

const system32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
async function query(program: string, args: string[]): Promise<{ code: number | null; output: string }> {
  if (process.platform !== 'win32') return { code: null, output: '' }
  return new Promise(resolve => execFile(join(system32, program), args, {
    windowsHide: true, timeout: 6000, maxBuffer: 256 * 1024, encoding: 'utf8',
  }, (error, stdout) => resolve({ code: error ? typeof error.code === 'number' ? error.code : null : 0, output: stdout })))
}
export function parseService(code: number | null, output: string): ServiceState {
  if (code === 1060) return 'absent'
  if (code !== 0) return 'unknown'
  // SCM emits TYPE, then STATE. Numeric state codes are independent of the Windows display language.
  const state = [...output.matchAll(/^\s*[^:\r\n]+:\s+(\d+)\s+[^\r\n]+/gm)][1]?.[1]
  return state === '4' ? 'running' : state === '1' ? 'stopped' : state === '7' ? 'paused' :
    ['2', '3', '5', '6'].includes(state ?? '') ? 'pending' : 'unknown'
}
async function service(name: 'zapret' | 'WinDivert' | 'BFE') {
  const { code, output } = await query('sc.exe', ['query', name])
  return parseService(code, output)
}
async function powershell(script: string): Promise<Record<string, unknown>> {
  const { code, output } = await query('WindowsPowerShell\\v1.0\\powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive',
    '-Command', "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n" + script])
  try { return code === 0 ? JSON.parse(output) : {} } catch { return {} }
}
const processScript = [
  "$running=$null; try { $running=@(Get-Process -ErrorAction Stop | Where-Object ProcessName -eq 'winws').Count -gt 0 } catch {}",
  "$reg=Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\zapret' -ErrorAction SilentlyContinue",
  "@{running=$running;strategy=$reg.'zapret-discord-youtube';image=$reg.ImagePath} | ConvertTo-Json -Compress",
].join('\n')
const diagnosticScript = [
  "$result=@{}",
  "try {",
  "  $services=@(Get-Service -ErrorAction Stop); $active=@($services | Where-Object Status -eq 'Running')",
  "  $found=@(foreach ($name in @('GoodbyeDPI','discordfix_zapret','winws1','winws2')) { if ($services.Name -contains $name) { $name } })",
  "  $patterns=@{'Killer'='Killer';'Intel Connectivity'='Intel.*Connectivity.*Network';'Check Point'='TracSrvWrapper|EPWD';'SmartByte'='SmartByte';'Happ'='HappService';'VPN'='VPN'}",
  "  foreach ($key in $patterns.Keys) { if ($active | Where-Object { ($_.Name+' '+$_.DisplayName) -match $patterns[$key] }) { $found += $key } }",
  "  $result.conflicts=@($found)",
  "} catch {}",
  "try { $result.adguard=@(Get-Process -ErrorAction Stop | Where-Object ProcessName -eq 'AdguardSvc').Count -gt 0 } catch {}",
  "try { $result.proxy=(Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction Stop).ProxyEnable -eq 1 } catch {}",
  "try { $result.timestamps=[string](Get-NetTCPSetting -SettingName Internet -ErrorAction Stop).Timestamps } catch {}",
  "$result | ConvertTo-Json -Compress",
].join('\n')

export class ZapretService {
  async observe(): Promise<{ system: SystemState; root: string | null }> {
    const [state, driver, data] = await Promise.all([service('zapret'), service('WinDivert'), powershell(processScript)])
    const image = typeof data.image === 'string' && /^(?:"([A-Z]:\\[^"]+\\bin\\winws\.exe)"|([A-Z]:\\[^"]*?\\bin\\winws\.exe)(?=\s|$))/i.exec(data.image)
    const executable = image && (image[1] || image[2])
    return { system: { service: state, driver, running: typeof data.running === 'boolean' ? data.running : null,
      strategy: typeof data.strategy === 'string' && /^[^<>:"/\\|?*\p{C}]{1,251}$/u.test(data.strategy) ? data.strategy + '.bat' : null },
      root: executable ? win32.dirname(win32.dirname(executable)) : null }
  }
  async hosts() {
    if (process.platform !== 'win32') return unreadable
    return (await file(dirname(system32), ['System32', 'drivers', 'etc', 'hosts'])).info
  }
  async diagnostics(): Promise<Check[]> {
    const [bfe, data] = await Promise.all([service('BFE'), powershell(diagnosticScript)])
    const complete = Array.isArray(data.conflicts) && typeof data.adguard === 'boolean'
    const conflicts = Array.isArray(data.conflicts) ? data.conflicts.filter(label => typeof label === 'string') : []
    if (data.adguard === true) conflicts.push('AdGuard')
    const proxy = data.proxy
    const stamps = String(data.timestamps)
    return [
      { label: 'Служба базовой фильтрации (BFE)', status: bfe === 'running' ? 'pass' : bfe === 'unknown' ? 'unknown' : 'error',
        detail: bfe === 'running' ? 'Служба работает.' : bfe === 'unknown' ? 'Windows не вернула состояние.' : 'Служба не работает.' },
      { label: 'Возможные конфликты', status: conflicts.length ? 'warning' : complete ? 'pass' : 'unknown',
        detail: conflicts.length ? 'Обнаружены: ' + conflicts.sort().join(', ') : complete ? 'Проверяемые компоненты не обнаружены.' : 'Список служб или процессов недоступен.' },
      { label: 'Системный прокси', status: typeof proxy !== 'boolean' ? 'unknown' : proxy ? 'warning' : 'pass',
        detail: typeof proxy !== 'boolean' ? 'Параметр недоступен.' : proxy ? 'Включён. Может влиять на подключение.' : 'Выключен.' },
      { label: 'Метки времени TCP · профиль Internet', status: stamps === 'Enabled' ? 'pass' : stamps === 'Disabled' ? 'warning' : 'unknown',
        detail: ['Enabled', 'Disabled', 'Allowed'].includes(stamps) ? stamps : 'Windows не вернула значение.' },
    ]
  }
}
