import { useState } from 'react'
import { Alert, Button, Card, Descriptions, Empty, Flex, Progress, Spin, Tag, Typography } from 'antd'
import type { Detail } from '../../shared/api'
import { colors, profileLabel, seriesLabel } from '../../shared/presentation'
import './monitoring.css'

type Run = Detail['runs'][number]
type Props = { current?: Detail; openLog: (series: string, run?: string) => void }
const statuses: Record<string, string> = {
  complete: 'Успешно',
  running: 'В работе',
  planned: 'Ожидает',
  failed: 'Ошибка',
  rejected: 'Отклонён',
  interrupted: 'Прерван',
}

const legend = {
  complete: 'Завершён',
  running: 'В работе',
  partial: 'Начат',
  planned: 'Ожидает',
  failed: 'Есть ошибки',
}

const secondsPerMinute = 60
const minutesPerHour = 60
const millisecondsPerSecond = 1000

// Show human-readable elapsed times without updating between controller polls.
function elapsed(seconds: number) {
  const minutes = Math.floor(seconds / secondsPerMinute)

  if (minutes >= minutesPerHour)
    return Math.floor(minutes / minutesPerHour) + ' ч ' + (minutes % minutesPerHour) + ' мин'

  return (minutes ? minutes + ' мин ' : '') + Math.floor(seconds % secondsPerMinute) + ' с'
}

// Keep problematic blocks visible even when a later transport is running.
function blockState(runs: Run[]) {
  if (runs.some((run) => ['failed', 'rejected', 'interrupted'].includes(run.status))) return 'failed'
  if (runs.some((run) => run.status === 'running')) return 'running'
  if (runs.every((run) => run.status === 'complete')) return 'complete'
  return runs.some((run) => run.status === 'complete') ? 'partial' : 'planned'
}

// Display the controller snapshot without opening a second polling loop.
export default function Monitoring({ current, openLog }: Props) {
  const [picked, pick] = useState<string>()

  if (!current)
    return (
      <Card>
        <Empty description="Сейчас нет активной серии. Мониторинг доступен в режиме наблюдения." />
      </Card>
    )

  const { id, runs, finished, total, remaining_seconds: remaining } = current
  const active = runs.find((run) => run.status === 'running')
  const now = Date.parse(current.updated_utc)
  const deadline = current.deadline_utc && Date.parse(current.deadline_utc)
  const finish = remaining == null ? null : now + remaining * millisecondsPerSecond
  const sessions = new Set(runs.map((run) => run.session))
  const blocks = new Map<string, Run[]>()
  const profiles = new Map<string, Set<string>>()
  for (const run of runs) {
    if (!blocks.has(run.block)) blocks.set(run.block, [])
    blocks.get(run.block)!.push(run)
    if (!profiles.has(run.profile)) profiles.set(run.profile, new Set())
    profiles.get(run.profile)!.add(run.block)
  }

  const blockNumbers = new Map([...blocks.keys()].map((block, index) => [block, index + 1]))
  const selected =
    picked && blocks.has(picked)
      ? picked
      : (active?.block ?? runs.find((run) => run.status === 'planned')?.block ?? runs.at(-1)?.block)
  const selectedRuns = selected && blocks.get(selected)

  // Measure from the controller timestamp to the last received snapshot.
  function since(start?: string | null) {
    return start ? elapsed(Math.max(0, now - Date.parse(start)) / millisecondsPerSecond) : '—'
  }

  return (
    <>
      <Card
        title={
          <Flex align="center" gap={8}>
            {active && <Spin size="small" aria-label="Идёт прогон" />}
            {seriesLabel(id)}
          </Flex>
        }
        extra={<Button onClick={() => openLog(id)}>Журнал серии</Button>}
      >
        <Flex vertical gap="middle">
          <Flex wrap gap="middle">
            <strong>
              Выполнено {finished} из {total}
            </strong>
            <span>Успешно {current.complete}</span>
            <span>С ошибками {current.failed}</span>
            <span>Осталось {total - finished}</span>
          </Flex>
          <Progress percent={total ? Math.floor((100 * finished) / total) : 0} />
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2 }}
            items={[
              { label: 'Прошло с начала', children: since(current.started_utc) },
              {
                label: 'До конца сбора',
                children: remaining == null ? 'Пока нет оценки' : '≈ ' + elapsed(remaining),
              },
              {
                label: 'Прогноз завершения',
                children: finish && remaining ? new Date(finish).toLocaleString('ru') : '—',
              },
              { label: 'Бюджет до', children: deadline ? new Date(deadline).toLocaleString('ru') : '—' },
            ]}
          />
          <Typography.Text type="secondary">
            Обновлено в {new Date(now).toLocaleTimeString('ru')}. Прогноз по средней длительности прогонов без
            пауз и итогового анализа.
          </Typography.Text>
          {!!deadline && !!finish && remaining !== 0 && finish > deadline && (
            <Alert
              type="warning"
              showIcon
              title="По прогнозу, времени на все оставшиеся прогоны не хватит."
            />
          )}
        </Flex>
      </Card>
      {active ? (
        <Card
          title="Текущий прогон"
          extra={<Button onClick={() => openLog(id, active.run_id)}>Журнал прогона</Button>}
        >
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2, xl: 3 }}
            items={[
              { label: 'Прогон', children: active.run_id },
              { label: 'Транспорт', children: <Tag color={colors[active.mode]}>{active.mode}</Tag> },
              { label: 'Профиль', children: profileLabel(active.profile) },
              {
                label: 'Сессия',
                children: active.session
                  ? [...sessions].indexOf(active.session) + 1 + ' из ' + sessions.size
                  : '—',
              },
              { label: 'Блок', children: blockNumbers.get(active.block) + ' из ' + blocks.size },
              {
                label: 'Прошло',
                children:
                  since(active.started_utc) +
                  (current.run_timeout_seconds ? ' · лимит ' + elapsed(current.run_timeout_seconds) : ''),
              },
            ]}
          />
        </Card>
      ) : (
        <Alert
          type="info"
          title={finished === total ? 'Сбор завершён' : 'Контроллер работает. Активного прогона пока нет.'}
        />
      )}
      <Card title="Карта блоков">
        <Flex vertical gap={16}>
          <Flex gap="middle" wrap>
            {Object.entries(legend).map(([state, label]) => (
              <span key={state}>
                <i className={'block-dot ' + state} /> {label}
              </span>
            ))}
          </Flex>
          <Typography.Text type="secondary">
            Номера соответствуют порядку блоков в расписании. Выберите блок для просмотра прогонов.
          </Typography.Text>
          {[...profiles].map(([profile, ids]) => (
            <Flex key={profile} gap={8} vertical>
              <strong>{profileLabel(profile)}</strong>
              <Flex wrap gap="small">
                {[...ids].map((block) => {
                  const state = blockState(blocks.get(block)!)
                  const number = blockNumbers.get(block)

                  return (
                    <button
                      key={block}
                      className={'block-cell ' + state}
                      aria-label={'Блок ' + number + ' · ' + legend[state]}
                      aria-pressed={selected === block}
                      onClick={() => pick(block)}
                    >
                      {number}
                    </button>
                  )
                })}
              </Flex>
            </Flex>
          ))}
          {selectedRuns && (
            <Flex vertical gap="small" className="block-runs">
              <Flex wrap align="center" gap="middle">
                <strong>
                  Блок {blockNumbers.get(selectedRuns[0].block)} · {profileLabel(selectedRuns[0].profile)}
                </strong>
                {picked && (
                  <Button size="small" onClick={() => pick(undefined)}>
                    Следить за текущим блоком
                  </Button>
                )}
              </Flex>
              {selectedRuns.map((run) => (
                <Flex key={run.run_id} wrap gap="small" align="center">
                  <Tag color={colors[run.mode]}>{run.mode}</Tag>
                  <span>{run.run_id}</span>
                  <strong>{statuses[run.status]}</strong>
                  {run.status !== 'complete' && run.reason && <span>{run.reason}</span>}
                  {run.status !== 'planned' && (
                    <Button size="small" onClick={() => openLog(id, run.run_id)}>
                      Журнал
                    </Button>
                  )}
                </Flex>
              ))}
            </Flex>
          )}
        </Flex>
      </Card>
    </>
  )
}
