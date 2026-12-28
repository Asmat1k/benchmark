import { colors, profileLabel, seriesLabel } from '../shared/presentation'
import type { Page } from '../shared/pages'
import { useState } from 'react'
import { Alert, Button, Card, Flex, Progress, Tag, Tooltip } from 'antd'
import { Job, Detail } from '../shared/api'
import { checks } from '../shared/checks'

// Hide only the dismissed command across polling and page changes.
export default function ActivityStatus({
  job,
  current,
  page,
  show,
}: {
  job?: Job | null
  current?: Detail
  page: Page
  show: (page: Page) => void
}) {
  const [dismissed, dismiss] = useState(() => sessionStorage.getItem('dismissedJob'))
  const recentRuns = current?.runs
    .filter((run) => run.status !== 'planned')
    .slice(-5)
    .reverse()
  const activeRun = current?.runs.find((run) => run.status === 'running')
  const jobName =
    checks.find(([key]) => key === job?.action)?.[1] ||
    (job?.action === 'prepare'
      ? 'Подготовка серии'
      : job?.action === 'start'
        ? job.exit === null ? 'Ожидание запуска контроллера' : 'Эксперимент'
        : job?.action === 'analyze' ? 'Повторный анализ' : 'Базовые проверки')
  return (
    <>
      {current ? (
        <Card
          title={seriesLabel(current.id)}
          extra={
            <Flex wrap gap={8}>
              <Button onClick={() => show('monitoring')}>Мониторинг</Button>
              <Tooltip title="Посмотреть вывод и ошибки текущей серии.">
                <Button onClick={() => show('terminal')}>Журнал</Button>
              </Tooltip>
            </Flex>
          }
        >
          {current.finished} из {current.total} ·{' '}
          {activeRun
            ? [activeRun.mode, profileLabel(activeRun.profile), activeRun.run_id].join(' · ')
            : 'Контроллер работает'}
          <Progress percent={Math.floor((100 * current.finished) / current.total)} />
          <Flex wrap gap={12}>
            <span>Успешно {current.complete}</span>
            <span>Ошибок {current.failed}</span>
            {current.deadline_utc && (
              <span>Бюджет до {new Date(current.deadline_utc).toLocaleString('ru')}</span>
            )}
          </Flex>
          <Flex vertical gap={6} style={{ marginTop: 16 }}>
            {recentRuns?.map((run) => (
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
        </Card>
      ) : (
        job &&
        dismissed !== String(job.started) && (
          <Alert
            key={job.started}
            closable={{ 'aria-label': 'Скрыть уведомление' }}
            onClose={() => {
              const id = String(job.started)
              dismiss(id)
              sessionStorage.setItem('dismissedJob', id)
            }}
            showIcon
            type={job.exit === null ? 'info' : job.exit ? 'error' : 'success'}
            title={
              jobName +
              ' · ' +
              (job.exit === null ? 'Выполняется' : job.exit ? 'Код выхода ' + job.exit : 'Готово')
            }
            action={
              page !== 'terminal' && (
                <Tooltip title="Открыть журнал последней команды.">
                  <Button onClick={() => show('terminal')}>Показать вывод</Button>
                </Tooltip>
              )
            }
          />
        )
      )}
    </>
  )
}
