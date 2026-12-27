import { parseDocument } from 'yaml'
import { sections } from './fields'

export type Plan = {
  runs: number
  sessions: number
  series_budget_seconds: number
  warmup_seconds: number
  measurement_seconds: number
  frequency_hz: number
}
export type FileState = { source: string; files: string[]; template: string; plan: Plan | null; problem?: string }
export const templatePath = 'configs/benchmark.yaml'

// Fetch or validate the exact text that the experiment will receive.
export async function request(config: string, body?: object): Promise<FileState> {
  const response = await fetch(
    '/api/config?config=' + encodeURIComponent(config),
    body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config, ...body }),
    },
  )
  const data = await response.json()
  if (!response.ok) {
    const group = String(data.error).replace(/^\$\./, '').split('.')[0]
    const advice =
      sections[group]?.[1] || 'Проверьте тип значения, допустимый диапазон и обязательные поля YAML.'
    throw new Error(/[а-яё]/i.test(data.error) ? data.error : advice + ' ' + data.error)
  }
  return data
}

// Compare semantic fields even when the YAML formatting differs.
export function values(source: string) {
  const result = new Map<string, string>()
  // Flatten nested mappings and keep lists together.
  function visit(value: unknown, path: string) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, path ? path + '.' + key : key)
    } else result.set(path, JSON.stringify(value))
  }
  visit(parseDocument(source).toJS(), '')
  return result
}
