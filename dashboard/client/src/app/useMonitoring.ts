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

  const [revision, invalidate] = useState(0)

  // Drop deleted entries immediately and cancel polling started before the deletion.
  function forgetSeries(id: string) {
    setHistory((items) => items.filter((item) => item.id !== id))
    setDetail((item) => item?.id === id ? undefined : item)
    setStatus((state) => state && {
      ...state,
      prepared: state.prepared?.id === id ? null : state.prepared,
      job: state.job?.series === id || (state.job?.action === 'prepare' && state.prepared?.id === id) ? null : state.job,
      last_deleted: id,
    })
    invalidate((value) => value + 1)
  }

  useEffect(() => {
    if (paused) return

    let cancelled = false
    let timer: number
    let historyLoaded = false
    let lastDeleted: string | undefined

    // Stop reading archives during a measurement and poll only its progress.
    async function refresh() {
      let delay = statusInterval
      let state: Status | undefined

      try {
        state = await request('status') as Status
        if (cancelled) return
        if (state.busy || state.last_deleted !== lastDeleted) historyLoaded = false
        lastDeleted = state.last_deleted

        // Publish the idle status together with the final series counts.
        if (!state.busy && !historyLoaded) {
          const items = await request('history')
          if (cancelled) return
          setHistory(items)
          historyLoaded = true
        }

        setStatus(state)
        setUpdated(Date.now())
        if (state.running) {
          const current = await request('progress?id=' + encodeURIComponent(state.running))
          if (cancelled) return
          setDetail(current)
          setHistory((old) => [current, ...old.filter((item) => item.id !== current.id)])
        } else if (state.busy) delay = checkInterval
        if (!cancelled) setError('')
      } catch (reason) {
        if (cancelled) return
        if (state && !state.busy) {
          setStatus(state)
          setHistory([])
        }

        setError(String(reason))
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
  }, [paused, viewingResults, revision])

  return { updated, status, setStatus, history, detail, error, forgetSeries }
}
