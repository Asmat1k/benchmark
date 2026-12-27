export type Series = { id: string; complete: number; total: number; report: boolean }
export type Run = {
  run_id: string
  profile: string
  mode: string
  status: string
  reason?: string
  Q_ms: number | null
  S_pct: number | null
  U_pct: number | null
}
export type Pair = {
  profile: string
  n: number
  theta_ms: number
  CI95?: { bounds: number[] }
  fullness?: { estimate: number; bounds: number[]; replicates: number; confidence: number }
}
export type Analysis = { runs: Run[]; pairs: Pair[]; files: string[]; exit_code: number | null }

// Present missing estimates distinctly from zero.
export function formatEstimate(value?: number | null) {
  return value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
}
