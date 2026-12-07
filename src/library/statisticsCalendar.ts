import type { StatisticsPeriod } from '../types/statistics'

export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}

export function localDay(key: string) { return new Date(key + 'T12:00:00') }

export function shiftDay(key: string, days: number) {
  const date = localDay(key)
  date.setDate(date.getDate() + days)
  return dayKey(date)
}

export function monday(key: string) { return shiftDay(key, -((localDay(key).getDay() + 6) % 7)) }

export function statisticsStart(period: Exclude<StatisticsPeriod, 'all'>, through: string) {
  const until = shiftDay(through, 1)
  if (period === 'week') return shiftDay(until, -7)
  const months = period === 'month' ? 1 : period === 'quarter' ? 3 : 12
  const date = localDay(until)
  const target = new Date(date.getFullYear(), date.getMonth() - months, 1, 12)
  const max = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(max, date.getDate()))
  return dayKey(target)
}
