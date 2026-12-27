import type { Page } from '../shared/pages'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Alert, App, Result, Spin } from 'antd'
import { Job, Plan, request } from '../shared/api'
import Navigation from '../layout/Navigation'
import ActivityStatus from '../layout/ActivityStatus'
import Checks from '../pages/Checks'
import Monitoring from '../pages/Monitoring'
import Terminal from '../pages/Terminal'
import Experiment from '../pages/Experiment'
import Overview from '../pages/Overview'
import { useMonitoring } from './useMonitoring'

const Config = lazy(() => import('../pages/settings/Config'))
const Results = lazy(() => import('../pages/results/Results'))
const defaultConfig = 'configs/benchmark.yaml'
// Coordinate navigation, local jobs and low-frequency monitoring.
export default function Dashboard({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const { modal, message } = App.useApp()
  const [page, setPage] = useState<Page>('overview')
  const [dirty, setDirty] = useState(false)
  // Ask before discarding an unsaved configuration.
  function show(next: Page) {
    if (page === 'settings' && dirty && next !== page) {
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
  const [selected, select] = useState<string>()
  const [log, setLog] = useState<{ series: string; run?: string }>()
  // Open the selected run directly from its status.
  function openLog(series: string, run?: string) {
    setLog({ series, run })
    show('terminal')
  }
  const [isolated, isolate] = useState(true)
  const [closed, close] = useState<'exit' | 'start'>()
  const [sending, send] = useState(false)
  const { status, setStatus, history, detail, error } = useMonitoring(!!closed || sending, page === 'results')
  const busy = !status || status.busy || sending || !!error
  const prepared = status?.prepared
  const job = status?.job
  const running = status?.running
  const previous = history.find((item) => item.id === prepared?.id)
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
      setLog(undefined)
      show(action === 'start' && !isolated ? 'monitoring' : 'terminal')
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
        subTitle={
          <>
            Серия {prepared?.id}. Подтверждён только запуск контроллера. Допуск ещё может завершиться ошибкой.
            <p>Журнал — results/main/{prepared?.id}/overnight.log</p>
            Закройте вкладку. Для возврата запустите ./dashboard/start.sh.
          </>
        }
      />
    )
  const current = running === detail?.id ? detail : undefined

  return (
    <Navigation
      page={page}
      show={(next) => {
        setLog(undefined)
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
      {(page !== 'monitoring' || !current) && (
        <ActivityStatus job={job} current={current} page={page} show={(next) => {
          setLog(undefined)
          show(next)
        }} />
      )}
      <Suspense fallback={<Spin />}>
        {page === 'overview' && (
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
        {page === 'settings' && (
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

        {page === 'checks' && <Checks config={config} busy={busy} run={run} />}
        {page === 'experiment' && (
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
        {page === 'results' && !busy && <Results history={history} id={selected} />}
        {page === 'results' && busy && <Alert title="Аналитика доступна после освобождения стенда." />}
        {page === 'monitoring' && (current || job?.action !== 'start' || job.exit !== null) && <Monitoring key={current?.id} current={current} openLog={openLog} />}
        {page === 'terminal' && (
          <Terminal key={job?.started} busy={busy} initial={log} job={job ?? null} history={history} active={running ?? null} />
        )}
      </Suspense>
    </Navigation>
  )
}
