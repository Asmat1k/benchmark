import IsolationGuide from '../../shared/IsolationGuide'
import { useEffect, useState } from 'react'
import { Alert, App, Button, Card, Descriptions, Empty, Flex, Radio, Table, Typography } from 'antd'
import { Play } from 'lucide-react'
import { request, type Status, type Plan, type Series } from '../../shared/api'
import { duration, estimate } from '../../shared/duration'
import type { Page } from '../../shared/pages'
import { profileLabel, seriesLabel } from '../../shared/presentation'
import { fields } from '../settings/fields'
import PlanWarnings from '../settings/PlanWarnings'

type Change = { key: string; snapshot: unknown; selected: unknown }
type Comparison = { id: string; plan: Plan; changes: Change[]; warning?: string }

// Make the saved and selected profile lists readable in the same table.
function setting(value: unknown, row: Change) {
  if (row.key === 'network.profiles') return (value as { id: string }[]).map(({ id }) => profileLabel(id)).join(', ')
  return Array.isArray(value) ? value.join(', ') : String(value)
}

// Keep the absolute local deadline visible alongside its remaining time.
function deadline(utc: string) {
  const end = new Date(utc)
  const minutes = Math.ceil((end.getTime() - Date.now()) / 60000)
  const remaining = minutes > 0 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : 'срок истёк'
  return end.toLocaleString('ru') + ' · ' + remaining
}

// Prepare a new series or continue the selected snapshot.
export default function Experiment({
  config, plan, prepared, previous, busy, show, run, isolated, isolate,
}: {
  config: string
  plan?: Plan
  prepared?: Status['prepared']
  previous?: Series
  busy: boolean
  show: (page: Page) => void
  run: (action: string) => Promise<void>
  isolated: boolean
  isolate: (value: boolean) => void
}) {
  const { modal } = App.useApp()

  const complete = previous && previous.finished === previous.total
  const resume = !!previous?.started_utc
  const action = resume ? 'Продолжить серию' : 'Запустить серию'
  const expired = previous?.deadline_utc && Date.parse(previous.deadline_utc) <= Date.now()
  const blocked = complete ? 'Серия завершена.' : expired ? 'Бюджет серии исчерпан.' : prepared?.blocked

  const [review, setComparison] = useState<Comparison>()

  const comparison = review?.id === prepared?.id ? review : undefined

  const [error, setError] = useState('')

  const id = prepared?.id

  useEffect(() => {
    setComparison(undefined)
    setError('')
    if (!id || busy || blocked) return

    let cancelled = false
    request('launch?' + new URLSearchParams({ id, config }))
      .then((data) => {
        if (cancelled) return
        if (data.blocked) setError(data.blocked)
        else setComparison({ ...data, id })
      })
      .catch((reason) => {
        if (!cancelled) setError(String(reason))
      })

    return () => {
      cancelled = true
    }
  }, [config, id, busy, blocked])

  // Estimate the remaining work from the prepared snapshot at confirmation time.
  function confirmStart() {
    if (!prepared || !comparison) return

    const remaining = previous ? previous.total - previous.finished : comparison.plan.runs
    const seconds = remaining * comparison.plan.estimated_run_seconds
    const now = Date.now()
    const finish = new Date(now + seconds * 1000)
    const hasEstimate = seconds > 0 && Number.isFinite(finish.getTime())
    const limit = previous?.deadline_utc ? Date.parse(previous.deadline_utc) : now + prepared.budget * 1000
    modal.confirm({
      title: action + (isolated ? ' в изолированном режиме?' : ' с наблюдением?'),
      width: 580,
      content: (
        <Flex vertical gap="middle">
          <Descriptions size="small" column={1}>
            <Descriptions.Item label="Серия">{seriesLabel(prepared.id)}</Descriptions.Item>
            <Descriptions.Item label="Осталось прогонов">{remaining}</Descriptions.Item>
            {hasEstimate && (
              <Descriptions.Item label="Сбор данных">
                Около {estimate(seconds)} · до {finish.toLocaleString('ru')}
              </Descriptions.Item>
            )}
          </Descriptions>
          {hasEstimate && (
            <Typography.Text type="secondary">Запуск контейнеров, проверки и анализ займут дополнительное время.</Typography.Text>
          )}
          {hasEstimate && finish.getTime() >= limit && <Alert type="warning" title="Бюджета может не хватить на все прогоны." />}
          {isolated ? <IsolationGuide id={prepared.id} /> : (
            <span>Откроется мониторинг. Обновления каждые 10 секунд увеличат нагрузку на стенд.</span>
          )}
        </Flex>
      ),
      okText: action,
      onOk: () => run('start'),
    })
  }

  // Confirm replacement of the only series available for launch through the dashboard.
  function prepare() {
    if (!prepared || blocked) return run('prepare')
    modal.confirm({
      title: 'Подготовить новую серию?',
      content: `Серия ${seriesLabel(prepared.id)} останется в истории. После успешной подготовки запустить её из панели уже не получится.`,
      okText: 'Подготовить новую',
      onOk: () => run('prepare'),
    })
  }

  return (
    <>
      <Card title="Подготовка новой серии" extra={<Button onClick={() => show('settings')}>Настройки</Button>}>
        <Flex vertical gap="middle">
          {plan && (
            <>
              <Descriptions
                column={{ xs: 1, sm: 2, lg: 3 }}
                items={[
                  { label: 'Файл', children: config },
                  { label: 'Добавленный RTT и потери', children: plan.profiles.map(profileLabel).join(', ') },
                  { label: 'Транспорты', children: plan.modes.join(', ') },
                  { label: 'Частота', children: plan.frequency_hz + ' Гц' },
                  { label: 'Прогоны', children: plan.runs },
                  { label: 'Бюджет', children: duration(plan.series_budget_seconds) },
                ]}
              />
              <PlanWarnings plan={plan} />
            </>
          )}
          <Flex wrap align="center" gap="small">
            <Button disabled={busy || !plan} onClick={prepare}>Подготовить новую серию</Button>
            <Typography.Text type="secondary">
              Подготовка включает сборку и проверки. Для продолжения серии повторять их не нужно.
            </Typography.Text>
          </Flex>
        </Flex>
      </Card>
      <Card title="Запуск и продолжение">
        <Typography.Paragraph style={{ marginBottom: 16 }}>Оба режима доступны для любой серии, включая быстрый тест.</Typography.Paragraph>
        <Radio.Group aria-label="Режим запуска" disabled={busy} value={isolated} onChange={(event) => isolate(event.target.value)} style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16, marginBottom: 16,
        }}>
          {[
            ['Изолированный режим', 'После запуска панель отключится. Серия продолжится в фоне. Ход измерений можно проверить в журнале.'],
            ['Наблюдение', 'Панель останется открытой и будет обновлять ход серии каждые 10 секунд. Это создаёт дополнительную нагрузку на стенд.'],
          ].map(([title, description], index) => (
            <Card key={title} size="small" style={{ borderColor: isolated === (index === 0) ? 'var(--accent)' : undefined }}>
              <Radio value={index === 0}><strong>{title}</strong><br />{description}</Radio>
            </Card>
          ))}
        </Radio.Group>
        {!prepared ? <Empty description="Сначала подготовьте серию" /> : (
          <Flex vertical gap="middle">
            <Typography.Text strong copyable={{ text: prepared.id }} title={prepared.id}>{seriesLabel(prepared.id)}</Typography.Text>
            <Descriptions column={{ xs: 1, md: 2 }} items={[
              { label: 'Подготовлена', children: prepared.created_utc ? new Date(prepared.created_utc).toLocaleString('ru') : '—' },
              { label: 'Осталось прогонов', children: previous ? previous.total - previous.finished : '—' },
              { label: 'Допуск до', children: prepared.series_end_utc ? deadline(prepared.series_end_utc) : '—' },
              { label: 'Бюджет с паузами', children: previous?.deadline_utc ? deadline(previous.deadline_utc) : duration(prepared.budget) },
              ...(prepared.latest_start_utc && !complete ? [{
                label: resume ? 'Возобновить по допуску до' : 'Начать по допуску до',
                children: deadline(prepared.latest_start_utc),
              }] : []),
            ]} />
            {!busy && !comparison && !blocked && !error && <Typography.Text>Сравниваем настройки со снимком…</Typography.Text>}
            {(blocked || error) && <Alert showIcon type={complete ? 'info' : 'warning'} title={blocked || error} />}
            {comparison && !blocked && (
              <>
                <Alert
                  type={comparison.warning || comparison.changes.length ? 'warning' : 'success'}
                  showIcon
                  title={comparison.warning || (comparison.changes.length
                    ? 'Выбранные настройки отличаются. Запуск использует снимок серии.'
                    : 'Настройки выбранного файла совпадают со снимком серии.')}
                  description={`${comparison.plan.modes.join(', ')} · ${comparison.plan.runs} прогонов · ${comparison.plan.frequency_hz} Гц`}
                />
                {comparison.changes.length > 0 && (
                  <Table size="small" pagination={false} scroll={{ x: 470 }} dataSource={comparison.changes} columns={[
                    { title: 'Параметр', dataIndex: 'key', render: (key: string) =>
                      key === 'runs' ? 'Прогоны' : key === 'network.profiles' ? 'Профили' : fields[key.split('.').pop()!]?.[0] ?? key },
                    { title: 'Снимок серии', dataIndex: 'snapshot', render: setting },
                    { title: 'Выбранный файл', dataIndex: 'selected', render: setting },
                  ]} />
                )}
                {(comparison.warning || comparison.changes.length > 0) && <PlanWarnings plan={comparison.plan} />}
              </>
            )}
            <Flex>
              <Button
                type="primary"
                icon={<Play size={16} />}
                disabled={busy || !!blocked || !comparison}
                onClick={confirmStart}
              >
                {action}
              </Button>
            </Flex>
          </Flex>
        )}
      </Card>
    </>
  )
}
