import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { writeFile } from 'node:fs/promises'
import type { ZapretManager } from '../zapret/ZapretManager'
import { zapretChannels as channel, type PlayerObservation } from '../types/zapret'

export function registerZapret(window: BrowserWindow, manager: ZapretManager,
  validate: (event: IpcMainInvokeEvent, args: unknown[], count?: number) => void) {
  function handle(id: string, count: number, run: (...args: unknown[]) => unknown) {
    ipcMain.handle(id, async (event, ...args: unknown[]) => {
      validate(event, args, count)
      try { return await run(...args) } catch {
        try { manager.log.event('error', id === channel.chooseFolder ? 'Не удалось прочитать выбранную папку Zapret.' :
          id === channel.exportReport ? 'Не удалось экспортировать диагностический отчёт.' : 'Операция раздела Zapret завершилась ошибкой.') } catch { /* The log itself can be unavailable. */ }
        throw new Error('Не удалось выполнить операцию Zapret. Проверьте доступ к папке и данным раздела.')
      }
    })
  }
  handle(channel.snapshot, 0, () => manager.snapshot())
  handle(channel.chooseFolder, 0, async () => {
    const choice = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'Выберите папку Zapret с service.bat' })
    if (choice.canceled || !choice.filePaths[0]) return false
    await manager.choose(choice.filePaths[0])
    return true
  })
  handle(channel.selectProfile, 1, name => {
    if (name !== null && (typeof name !== 'string' || name.length > 255 || /[\\/:]/.test(name))) throw new Error()
    return manager.selectProfile(name)
  })
  handle(channel.autoCheck, 1, enabled => {
    if (typeof enabled !== 'boolean') throw new Error()
    manager.autoCheck(enabled)
  })
  handle(channel.checkUpdates, 0, () => manager.checkUpdates())
  handle(channel.diagnose, 1, data => {
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 3) throw new Error()
    const { widget, playback, elapsed } = data as PlayerObservation
    if (!['unknown', 'pass', 'error'].includes(widget) || !['unknown', 'pass', 'warning', 'error'].includes(playback) ||
      !Number.isSafeInteger(elapsed) || elapsed < 0 || elapsed > 120000) throw new Error()
    return manager.diagnose({ widget, playback, elapsed })
  })
  handle(channel.exportReport, 1, async at => {
    if (typeof at !== 'number' || !Number.isSafeInteger(at)) throw new Error()
    const report = manager.log.history().find(item => item.at === at)
    if (!report) throw new Error()
    const result = await dialog.showSaveDialog(window, { title: 'Экспорт диагностического отчёта',
      defaultPath: 'Lumen-diagnostics-' + new Date(at).toISOString().replace(/:/g, '-') + '.json',
      filters: [{ name: 'Отчёт JSON', extensions: ['json'] }] })
    if (result.canceled || !result.filePath) return false
    if (!result.filePath.toLowerCase().endsWith('.json')) throw new Error()
    await writeFile(result.filePath, JSON.stringify(report, null, 2), 'utf8')
    return true
  })
  handle(channel.clearLog, 0, () => manager.log.clear())
  handle(channel.reset, 0, () => manager.reset())
  manager.start()
  window.once('closed', () => {
    manager.close()
    for (const id of Object.values(channel)) ipcMain.removeHandler(id)
  })
}
