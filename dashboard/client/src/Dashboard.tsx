import { lazy, Suspense, useEffect, useState } from 'react'
import { Alert, App, Result, Spin } from 'antd'
import { Job, Status, Plan, Series, Detail, request } from './api'
import Navigation from './Navigation'
import ActivityStatus from './ActivityStatus'
import Checks from './Checks'
import Terminal from './Terminal'
import Experiment from './Experiment'
import Overview from './Overview'
const Config = lazy(() => import('./settings/Config'))
const Results = lazy(() => import('./results/Results'))
const defaultConfig = 'configs/benchmark.yaml'
const statusInterval = 10000
const checkInterval = 2000
// Coordinate navigation, local jobs and low-frequency monitoring.
export default function Dashboard({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const { modal, message } = App.useApp()
  const [page, setPage] = useState(0)
  const [dirty, setDirty] = useState(false)
  // Ask before discarding an unsaved configuration.
  function show(next: number) {
    if (page === 1 && dirty && next !== page) {
      modal.confirm({
        title: 'Выйти из настроек без сохранения?',
        content: 'Изменения в черновике будут потеряны.',
        okText: 'Выйти',
        onOk: () => {
          setDirty(false)
          setPage(next)
        },
      })
    } else setPage(next)
  }
  const [config, choose] = useState(defaultConfig)
  const [revision, reload] = useState(0)
  const [plan, setPlan] = useState<Plan>()
  const [status, setStatus] = useState<Status>()
  const [history, setHistory] = useState<Series[]>([])
  const [detail, setDetail] = useState<Detail>()
  const [error, setError] = useState('')
  const [selected, select] = useState<string>()
  const [isolated, isolate] = useState(true)
  const [closed, close] = useState<'exit' | 'start'>()
  const [sending, send] = useState(false)
  const busy = !status || status.busy || sending || !!error
  const prepared = status?.prepared
  const job = status?.job
  const running = status?.running
  const previous = history.find((item) => item.id === prepared?.id)
  useEffect(() => {
    if (closed || sending) return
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
  }, [closed, sending])
  useEffect(() => {
    let ignore = false
    setPlan(undefined)
    request('config?config=' + encodeURIComponent(config))
      .then((data) => {
        if (!ignore) setPlan(data.plan)
      })
      .catch((reason) => message.error(String(reason)))
    return () => {
      ignore = true
    }
  }, [config, revision])
  // Submit an allowlisted action and release the page after isolated startup.
  async function run(action: string) {
    send(true)
    try {
      const result: Job = await request('run', { action, config, isolated, series: prepared?.id })
      if (result.isolated) {
        close('start')
        return
      }
      if (action === 'start' && isolated) message.warning('Изоляция не подтверждена. Проверьте журнал серии.')
      setStatus((old) => old && { ...old, job: result, busy: true })
      show(5)
    } catch (reason) {
      message.error(String(reason))
    } finally {
      send(false)
    }
  }
  const waiting = job?.exit === null && job.action !== 'start'
  // End the local dashboard without signalling a detached experiment.
  function exitDashboard() {
    modal.confirm({
      title: 'Выйти из панели?',
      content:
        (dirty ? 'Несохранённые правки пропадут. ' : '') +
        'Сервер панели отключится для всех вкладок. Запущенная серия продолжит работу.',
      okText: 'Выйти',
      onOk: async () => {
        send(true)
        try {
          await request('exit', {})
          close('exit')
        } catch (reason) {
          message.error(String(reason))
        } finally {
          send(false)
        }
      },
    })
  }
  if (closed === 'exit')
    return (
      <Result
        status="success"
        title="Панель отключена"
        subTitle="Вкладку можно закрыть. Чтобы снова открыть панель, запустите ./dashboard/start.sh."
      />
    )
  if (closed)
    return (
      <Result
        status="success"
        title="Контроллер запущен"
        subTitle="Панель завершает работу. Закройте вкладку, чтобы освободить ресурсы. Для проверки хода серии и ошибок допуска снова запустите ./dashboard/start.sh."
      />
    )
  const current = running === detail?.id ? detail : undefined

  return (
    <Navigation
      page={page}
      show={(next) => {
        select(undefined)
        show(next)
      }}
      waiting={waiting}
      sending={sending}
      exitDashboard={exitDashboard}
      dark={dark}
      toggle={toggle}
      error={error}
      status={status}
      busy={busy}
    >
      {error && (
        <Alert
          type="error"
          title={error}
          description="Проверьте, запущена ли панель. Повторное подключение выполняется автоматически."
        />
      )}
      <ActivityStatus job={job} current={current} page={page} show={show} />
      <Suspense fallback={<Spin />}>
        {page === 0 && (
          <Overview
            config={config}
            plan={plan}
            history={history}
            busy={busy}
            running={running}
            select={select}
            show={show}
          />
        )}
        {page === 1 && (
          <Config
            onDirty={setDirty}
            config={config}
            onConfig={(path) => {
              choose(path)
              reload((value) => value + 1)
            }}
            busy={busy}
          />
        )}

        {page === 2 && <Checks config={config} busy={busy} run={run} />}
        {page === 3 && (
          <Experiment
            config={config}
            plan={plan}
            prepared={prepared}
            previous={previous}
            busy={busy}
            show={show}
            run={run}
            isolated={isolated}
            isolate={isolate}
          />
        )}
        {page === 4 && !busy && <Results id={selected} />}
        {page === 4 && busy && <Alert title="Аналитика доступна после освобождения стенда." />}
        {page === 5 && (
          <Terminal key={job?.started} job={job ?? null} history={history} active={running ?? null} />
        )}
      </Suspense>
    </Navigation>
  )
}
