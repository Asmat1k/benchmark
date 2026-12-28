export type Job = { series?: string; action: string; started: number; exit: number | null; isolated: boolean }
export type Status = {
  last_deleted?: string
  busy: boolean
  running: string | null
  prepared: {
    id: string
    budget: number
    created_utc?: string
    series_end_utc?: string
    latest_start_utc?: string
    blocked?: string
  } | null
  job: Job | null
}
export type Plan = {
  warnings: string[]
  runs: number
  sessions: number
  profiles: string[]
  modes: string[]
  series_budget_seconds: number
  frequency_hz: number
  estimated_run_seconds: number
  measurement_seconds: number
  warmup_seconds: number
}
export type Series = {
  id: string
  report: boolean
  ended_utc?: string | null
  analysis_failed?: boolean
  complete: number
  total: number
  finished: number
  failed: number
  started_utc?: string
  deadline_utc?: string
}
export type Detail = Series & {
  updated_utc: string
  run_timeout_seconds: number | null
  remaining_seconds: number | null
  runs: {
    run_id: string
    status: string
    mode: string
    profile: string
    block: string
    session: string | null
    started_utc: string | null
    ended_utc: string | null
    reason: string | null
  }[]
}
// Decode the server's JSON envelope and preserve validation messages.
export async function request(path: string, body?: object) {
  const response = await fetch(
    '/api/' + path,
    body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  const data = await response.json()
  if (!response.ok) throw Object.assign(Error(data.error), { status: response.status })
  return data
}
