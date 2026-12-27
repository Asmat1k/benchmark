export type Job = { series?: string; action: string; started: number; exit: number | null; isolated: boolean }
export type Status = {
  busy: boolean
  running: string | null
  prepared: { id: string; budget: number } | null
  job: Job | null
}
export type Plan = {
  runs: number
  sessions: number
  profiles: string[]
  modes: string[]
  series_budget_seconds: number
  frequency_hz: number
  measurement_seconds: number
  warmup_seconds: number
}
export type Series = {
  id: string
  complete: number
  total: number
  finished: number
  failed: number
  started_utc?: string
  deadline_utc?: string
}
export type Detail = Series & { runs: { run_id: string; status: string; mode: string; profile: string }[] }
export const limit = 1800
// Decode the server's JSON envelope and preserve validation messages.
export async function request(path: string, body?: object) {
  const response = await fetch(
    '/api/' + path,
    body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  const data = await response.json()
  if (!response.ok) throw Error(data.error)
  return data
}

// Keep time limits exact for configurations with fractional minutes.
export function duration(seconds: number) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' ч'
  return seconds % 60 === 0 ? seconds / 60 + ' мин' : seconds + ' с'
}
