import { parentPort, workerData } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import { statisticsReport } from '../library/statisticsReport'
import type { StatisticsPeriod } from '../types/statistics'

const db = new DatabaseSync(String(workerData), { readOnly: true })
db.exec('PRAGMA busy_timeout=2500; PRAGMA temp_store=MEMORY')
db.function('lumen_lower', { deterministic: true }, value => String(value).toLowerCase())
const port = parentPort!
port.on('message', ({ id, period }: { id: number; period: StatisticsPeriod }) => {
  try { port.postMessage({ id, report: statisticsReport(db, period) }) }
  catch (error) {
    console.error('Listening statistics report failed', error)
    port.postMessage({ id })
  }
})
