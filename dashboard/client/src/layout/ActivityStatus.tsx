import { colors, profileLabel, seriesLabel } from '../shared/presentation'
import type { Page } from '../shared/pages'
import { useEffect, useRef } from 'react'
import { App, Button, Flex, Progress, Spin, Tag, Tooltip } from 'antd'
import { Job, Detail, Series } from '../shared/api'
import { checks } from '../shared/checks'
import { seriesState } from '../shared/SeriesStatus'

const activityKey = 'activity'

// Show the current run and the last five outcomes outside the monitoring page.
function RunProgress({ current }: { current: Detail }) {
  const recentRuns = current.runs
    .filter((run) => run.status !== 'planned')
    .slice(-5)
    .reverse()
  const activeRun = current.runs.find((run) => run.status === 'running')

  return (
    <div style={{ maxHeight: '45vh', overflow: 'auto' }}>
      {current.finished} из {current.total} ·{' '}
      {activeRun
        ? [activeRun.mode, profileLabel(activeRun.profile), activeRun.run_id].join(' · ')
        : 'Контроллер работает'}
      <Progress percent={current.total ? Math.floor((100 * current.finished) / current.total) : 0} />
      <Flex wrap gap={12}>
        <span>Успешно {current.complete}</span>
        <span>Ошибок {current.failed}</span>
        {current.deadline_utc && (
          <span>Бюджет до {new Date(current.deadline_utc).toLocaleString('ru')}</span>
        )}
      </Flex>
      <Flex vertical gap={6} style={{ marginTop: 16 }}>
        {recentRuns.map((run) => (
          <Flex key={run.run_id} wrap gap={10} align="center">
            <Tag
              color={run.status === 'complete' ? 'green' : run.status === 'running' ? 'blue' : 'orange'}
            >
              {run.status === 'complete'
                ? 'Завершён'
                : run.status === 'running'
                  ? 'В работе'
                  : run.status === 'interrupted'
                    ? 'Прерван'
                    : run.status === 'rejected'
                      ? 'Отклонён'
                      : 'Ошибка'}
            </Tag>
            {run.run_id} <Tag color={colors[run.mode]}>{run.mode}</Tag> {profileLabel(run.profile)}
          </Flex>
        ))}
      </Flex>
    </div>
  )
}

// Keep a single toast through controller startup, live progress and completion.
export default function ActivityStatus({
  job,
  current,
  running,
  history,
  lastDeleted,
  page,
  show,
}: {
  job?: Job | null
  current?: Detail
  running?: string | null
  history: Series[]
  lastDeleted?: string
  page: Page
  show: (page: Page, id?: string) => void
}) {
  const { notification } = App.useApp()
  const external = useRef<{ id: string; started?: number } | null>(null)

  const jobName =
    checks.find(([key]) => key === job?.action)?.[1] ||
    (job?.action === 'prepare'
      ? 'Подготовка серии'
      : job?.action === 'start'
        ? job.exit === null ? 'Ожидание запуска контроллера' : 'Эксперимент'
        : job?.action === 'analyze' ? 'Повторный анализ' : 'Базовые проверки')

  useEffect(() => () => notification.destroy(activityKey), [notification])

  useEffect(() => {
    if (running && running !== job?.series) external.current = { id: running, started: job?.started }
    else if (external.current?.id === lastDeleted || external.current?.started !== job?.started) external.current = null
    const series = running || external.current?.id || job?.series
    if (!series && !job) {
      notification.destroy(activityKey)
      return
    }

    const active = !!running || job?.exit === null
    const id = external.current ? 'series:' + series : String(job?.started)
    if (sessionStorage.getItem('dismissedJob') === id) {
      if (!active) return
      sessionStorage.removeItem('dismissedJob')
    }

    const result = !active && history.find((item) => item.id === series)
    const exit = !external.current && job?.exit
    const failed = exit || (result && (result.analysis_failed || result.failed))
    const warning = series && (!result || !result.total || result.complete !== result.total)
    const outcome = exit ? 'Код выхода ' + exit : result ? seriesState(result) : series ? 'Итог неизвестен' : 'Готово'

    notification.open({
      key: activityKey,
      duration: 0,
      role: active ? 'status' : 'alert',
      closable: active ? false : {
        'aria-label': 'Скрыть уведомление',
        onClose: () => sessionStorage.setItem('dismissedJob', id),
      },
      type: active ? 'info' : failed ? 'error' : warning ? 'warning' : 'success',
      icon: active ? <Spin size="small" aria-label="Выполняется" /> : undefined,
      title: (running ? seriesLabel(running) : external.current ? seriesLabel(external.current.id) : jobName)
        + ' · ' + (active ? 'Выполняется' : outcome),
      description: current && page !== 'monitoring' && <RunProgress current={current} />,
      actions: page !== 'terminal' || running ? (
        <Flex wrap gap={8}>
          {running && page !== 'monitoring' && (
            <Button onClick={() => show('monitoring')}>Мониторинг</Button>
          )}
          {page !== 'terminal' && (
            <Tooltip title={series ? 'Посмотреть вывод и ошибки серии.' : 'Открыть журнал последней команды.'}>
              <Button onClick={() => show('terminal', series)}>{series ? 'Журнал' : 'Показать вывод'}</Button>
            </Tooltip>
          )}
        </Flex>
      ) : undefined,
    })
  }, [notification, job, jobName, running, current, history, lastDeleted, page, show])

  return null
}
