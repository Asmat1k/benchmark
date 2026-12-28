import IsolationGuide from '../shared/IsolationGuide'
import { seriesLabel } from '../shared/presentation'
import { route, type Page } from '../shared/pages'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Alert, App, Result, Spin } from 'antd'
import { Job, Plan, request } from '../shared/api'
import Navigation from '../layout/Navigation'
import ActivityStatus from '../layout/ActivityStatus'
import Checks, { type Readiness } from '../pages/checks/Checks'
import Monitoring from '../pages/monitoring/Monitoring'
import Terminal from '../pages/terminal/Terminal'
import Experiment from '../pages/experiment/Experiment'
import Overview from '../pages/overview/Overview'
import { useMonitoring } from './useMonitoring'

const History = lazy(() => import('../pages/history/History'))
const Compare = lazy(() => import('../pages/compare/Compare'))
const Config = lazy(() => import('../pages/settings/Config'))
const Results = lazy(() => import('../pages/results/Results'))

const defaultConfig = 'configs/benchmark.yaml'

// Coordinate navigation, local jobs and low-frequency monitoring.
export default function Dashboard({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const { modal, notification } = App.useApp()
  const [locationState, navigate] = useState(route)
  const [dirty, setDirty] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [readiness, setReadiness] = useState<Readiness>()
  const [config, choose] = useState(() => localStorage.getItem('config') || defaultConfig)

  const { page, id: selected, run: logRun, other } = locationState

  // Keep the address bar and the selected series in sync across back and forward.
  useEffect(() => {
    // Restore the editor URL when a browser navigation would discard the draft.
    function restore() {
      const next = route()
      if (dirty && (next.page !== page || next.id !== selected) && !confirm('Отменить несохранённые изменения?')) {
        window.history.replaceState(null, '', '#' + page + (selected ? '?id=' + encodeURIComponent(selected) : ''))
        return
      }

      if (next.page !== page || next.id !== selected) setDirty(false)
      navigate(next)
    }

    window.addEventListener('hashchange', restore)

    return () => window.removeEventListener('hashchange', restore)
  }, [dirty, page, selected])

  const [revision, reload] = useState(0)
  const [plan, setPlan] = useState<Plan>()
  const [isolated, isolate] = useState(true)
  const [closed, close] = useState<'exit' | 'start'>()
  const [sending, send] = useState(false)

  const { updated, status, setStatus, history, detail, error, forgetSeries } = useMonitoring(!!closed || sending, page === 'results')

  // Keep a single connection warning until polling recovers or the panel closes.
  useEffect(() => {
    if (!error || closed) return
    notification.error({
      key: 'connection',
      title: error,
      description: 'Проверьте, запущена ли панель. Повторное подключение выполняется автоматически.',
      closable: false,
    })

    return () => notification.destroy('connection')
  }, [error, closed, notification])

  const busy = !status || status.busy || sending || !!error
  const prepared = status?.prepared
  const job = status?.job
  const running = status?.running
  const starting = job?.action === 'start' && job.exit === null

  // Leave the live view once the controller stops or a stale link opens.
  useEffect(() => {
    if (page !== 'monitoring' || !status || running || starting) return
    window.history.replaceState(null, '', '#overview')
    navigate(route())
  }, [page, status, running, starting])

  // Pin implicit archive choices so reloading a link cannot silently change the series.
  useEffect(() => {
    if (busy || !history.length || (page !== 'results' && page !== 'compare')) return

    const id = selected || history[0].id
    const params = new URLSearchParams({ id })
    if (page === 'compare') {
      const second = other || history.find((item) => item.id !== id)?.id
      if (!second) return
      params.set('other', second)
    }

    if (!selected || (page === 'compare' && !other)) {
      window.history.replaceState(null, '', '#' + page + '?' + params)
      navigate(route())
    }
  }, [busy, history, page, selected, other])

  const previous = history.find((item) => item.id === prepared?.id)

  useEffect(() => {
    let ignore = false
    setPlan(undefined)
    request('config?config=' + encodeURIComponent(config))
      .then((data) => {
        if (!ignore) setPlan(data.plan)
      })
      .catch((reason) => {
        if (ignore) return
        notification.error({ key: 'config', title: 'Не удалось загрузить конфигурацию', description: String(reason) })
        if (config !== defaultConfig && [400, 404].includes(reason.status)) {
          localStorage.removeItem('config')
          choose(defaultConfig)
        }
      })

    return () => {
      ignore = true
    }
  }, [config, revision])

  // Confirm leaving a draft before publishing a shareable local link.
  function show(next: Page, id?: string, extra?: string) {
    const params = new URLSearchParams()
    if (id) params.set('id', id)
    if (extra) params.set(next === 'compare' ? 'other' : 'run', extra)
    const hash = '#' + next + (params.toString() ? '?' + params : '')
    if (hash === location.hash || (page === 'settings' && next === page && !id)) return

    // Commit a navigation once the user has accepted any draft loss.
    function go() {
      window.history.pushState(null, '', hash)
      setDirty(false)
      navigate(route())
      window.scrollTo(0, 0)
    }

    if (page === 'settings' && dirty) {
      modal.confirm({ title: 'Выйти из настроек без сохранения?', okText: 'Выйти', onOk: go })
    } else go()
  }

  // Open the selected run directly from its status.
  function openLog(series: string, run?: string) {
    show('terminal', series, run)
  }

  // Submit an allowlisted action and release the page after isolated startup.
  async function run(action: string, series = prepared?.id) {
    send(true)
    notification.info({ key: 'submit', title: 'Запуск команды…', closable: false })
    try {
      const result: Job = await request('run', { action, config, isolated, series })
      notification.destroy('submit')
      if (result.isolated) {
        close('start')
        return
      }

      if (action === 'start' && isolated) notification.warning({ key: 'isolation', title: 'Изоляция не подтверждена. Проверьте журнал серии.' })
      setStatus((old) => old && { ...old, job: result, busy: true })
      show(action === 'start' && !isolated ? 'monitoring' : 'terminal')
    } catch (reason) {
      notification.error({ key: 'submit', title: 'Не удалось запустить команду', description: String(reason) })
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
          notification.error({ key: 'exit', title: 'Не удалось отключить панель', description: String(reason) })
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
        subTitle="Вкладку можно закрыть. Чтобы снова открыть панель, запустите ./scripts/start-dashboard.sh."
      />
    )

  if (closed)
    return (
      <Result
        status="success"
        title="Контроллер запущен"
        subTitle={
          <>
            Серия {prepared && seriesLabel(prepared.id)}. Подтверждён только запуск контроллера. Допуск ещё может завершиться ошибкой.
            {prepared && <IsolationGuide id={prepared.id} />}
          </>
        }
      />
    )

  const current = running === detail?.id ? detail : undefined

  return (
    <Navigation
      page={page}
      show={show}
      updated={updated}
      docker={readiness?.checks.find((item) => item.name === 'Docker Engine')?.value}
      waiting={waiting}
      sending={sending}
      exitDashboard={exitDashboard}
      dark={dark}
      toggle={toggle}
      error={error}
      status={status}
      busy={busy}
    >
      <ActivityStatus lastDeleted={status?.last_deleted} job={job} current={current} running={running} history={history} page={page} show={show} />
      <Suspense fallback={<Spin />}>
        {page === 'overview' && (
          <Overview
            config={config}
            plan={plan}
            history={history}
            busy={busy}
            running={running}
            status={status}
            readiness={readiness}
            current={current}
            show={show}
          />
        )}
        {page === 'settings' && (
          <Config
            snapshot={selected}
            onDirty={setDirty}
            config={config}
            onConfig={(path) => {
              if (selected) {
                window.history.replaceState(null, '', '#settings')
                navigate(route())
              }

              localStorage.setItem('config', path)
              choose(path)
              reload((value) => value + 1)
            }}
            busy={busy}
          />
        )}

        {page === 'checks' && <Checks
          readiness={readiness} onReadiness={setReadiness} loading={inspecting} setLoading={setInspecting}
          config={config} busy={busy} run={run}
        />}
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
        {page === 'history' && !busy && (
          <History history={history} onDeleted={forgetSeries} open={(id) => show('results', id)} repeat={(id) => show('settings', id)}
            compare={(id) => show('compare', id)} openLog={openLog} />
        )}
        {page === 'compare' && !busy && <Compare history={history} id={selected} other={other} onSelect={(a, b) => show('compare', a, b)} />}
        {page === 'results' && !busy && (
          <Results history={history} id={selected} openLog={openLog} onSelect={(id) => show('results', id)}
            analyze={(id) => modal.confirm({
              title: 'Повторить анализ серии ' + seriesLabel(id) + '?',
              content: 'Обновятся отчёты в derived. Исходные измерения сохранятся. Сбор данных не запускается.',
              okText: 'Повторить анализ',
              onOk: () => run('analyze', id),
            })} />
        )}
        {['history', 'results', 'compare'].includes(page) && busy && (
          <Alert title="Архив и аналитика доступны после освобождения стенда." />
        )}
        {page === 'monitoring' && (current
          ? <Monitoring key={current.id} current={current} openLog={openLog} />
          : <Spin />)}
        {page === 'terminal' && (!status ? <Spin /> : (
          <Terminal
            key={[job?.started, selected, logRun].join('/')}
            busy={busy}
            initial={selected ? { series: selected, run: logRun } : undefined}
            job={job ?? null}
            history={history}
            active={running ?? null}
          />
        ))}
      </Suspense>
    </Navigation>
  )
}
