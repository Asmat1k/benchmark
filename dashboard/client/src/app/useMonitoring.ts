import { useEffect, useState } from 'react'
import { type Status, type Series, type Detail, request } from '../shared/api'

const statusInterval = 10000
const checkInterval = 2000

// Poll the active series while visible and refresh the archive when the stand becomes idle.
export function useMonitoring(paused: boolean, viewingResults: boolean) {
  const [updated, setUpdated] = useState<number>()
  const [status, setStatus] = useState<Status>()
  const [history, setHistory] = useState<Series[]>([])
  const [detail, setDetail] = useState<Detail>()
  const [error, setError] = useState('')

  useEffect(() => {
    if (paused) return
    let cancelled = false
    let timer: number
    let historyLoaded = false
    // Stop reading archives during a measurement and poll only its progress.
    async function refresh() {
      let delay = statusInterval
      try {
        const state: Status = await request('status')
        if (cancelled) return
        setStatus(state)
        setUpdated(Date.now())
        if (state.busy) historyLoaded = false
        if (state.running) {
          const current = await request('progress?id=' + encodeURIComponent(state.running))
          if (cancelled) return
          setDetail(current)
          setHistory((old) => [current, ...old.filter((item) => item.id !== current.id)])
        } else if (!state.busy && !historyLoaded) {
          const items = await request('history')
          if (!cancelled) {
            setHistory(items)
            historyLoaded = true
          }
        } else if (state.busy) delay = checkInterval
        if (!cancelled) setError('')
      } catch (reason) {
        if (!cancelled) setError(String(reason))
      }
      if (!cancelled && !document.hidden) timer = window.setTimeout(refresh, delay)
    }
    // Resume immediately after the user returns to the dashboard.
    function visible() {
      clearTimeout(timer)
      if (!document.hidden) refresh()
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [paused, viewingResults])

  return { updated, status, setStatus, history, detail, error }
}
