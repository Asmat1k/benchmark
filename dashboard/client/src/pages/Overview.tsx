import { duration } from '../shared/duration'
import type { Page } from '../shared/pages'
import { Button, Card, Col, Flex, Row, Statistic, Table, Tag, Tooltip } from 'antd'
import { ArrowRight, Settings2 } from 'lucide-react'
import { Detail, Plan, Series, Status } from '../shared/api'

import { colors } from '../shared/presentation'
import { readNotes } from '../shared/notes'
import type { Readiness } from './Checks'
import './overview.css'

type Step = { title: string; detail: string; action: string; page: Page }

// Prefer the active controller and completed results over expired admission data.
function nextStep(status: Status, series?: Series, current?: Detail): Step {
  const prepared = status.prepared
  if (status.running)
    return {
      title: 'Идёт сбор данных',
      detail: current?.remaining_seconds === 0
        ? 'Контроллер завершает работу.'
        : current?.remaining_seconds
          ? 'Ожидаемое окончание сбора — ' +
            new Date(Date.now() + current.remaining_seconds * 1000).toLocaleString('ru')
          : 'Пока нет данных для прогноза.',
      action: 'Открыть мониторинг',
      page: 'monitoring',
    }
  if (!status.busy && series?.analysis_failed)
    return {
      title: 'Ошибка анализа',
      detail: series.id + ' · Сохранённый отчёт может быть устаревшим.',
      action: 'Проверить результаты',
      page: 'results',
    }
  if (status.busy || status.job?.exit)
    return {
      title: status.busy ? 'Стенд занят' : 'Последняя команда завершилась с ошибкой',
      detail: 'Подробности выполнения доступны в журнале.',
      action: 'Открыть журналы',
      page: 'terminal',
    }
  if (series && series.finished === series.total)
    return {
      title: series.report ? 'Сбор завершён' : 'Сбор завершён, отчёт пока недоступен',
      detail: series.id,
      action: series.report ? 'Посмотреть результаты' : 'Проверить анализ',
      page: 'results',
    }
  if (series?.deadline_utc && Date.parse(series.deadline_utc) <= Date.now())
    return {
      title: 'Бюджет серии исчерпан',
      detail: series.id,
      action: 'Открыть результаты',
      page: 'results',
    }
  if (prepared?.blocked)
    return {
      title: 'Запуск недоступен',
      detail: prepared.blocked,
      action: 'Подготовить новую серию',
      page: 'experiment',
    }
  if (prepared)
    return {
      title: series?.started_utc ? 'Остались прогоны' : 'Серия подготовлена',
      detail: prepared.id + ' · Запуск использует сохранённый снимок настроек.',
      action: series?.started_utc ? 'Условия продолжения' : 'Перейти к запуску',
      page: 'experiment',
    }
  return {
    title: 'Новая серия',
    detail: 'Выберите настройки ниже. Подготовка проверит сеть и выполнит пробные измерения.',
    action: 'Перейти к подготовке',
    page: 'experiment',
  }
}

// Summarize the selected plan and recent series.
export default function Overview({
  config,
  plan,
  history,
  busy,
  running,
  status,
  readiness,
  current,
  show,
}: {
  config: string
  plan?: Plan
  history: Series[]
  busy: boolean
  running?: string | null
  status?: Status
  readiness?: Readiness
  current?: Detail
  show: (page: Page, id?: string) => void
}) {
  const series = history.find((item) => item.id === status?.prepared?.id)
  const step = status && nextStep(status, series, current)
  return (
    <>
      <div className="overview-next">
        <Card loading={!step}>
          {step && (
            <>
              <h3>{step.title}</h3>
              <span className="caption">{step.detail}</span>
              <Button
                type="primary"
                disabled={busy && !['monitoring', 'terminal'].includes(step.page)}
                onClick={() => {
                  show(step.page, step.page === 'results' ? series?.id : undefined)
                }}
              >
                {step.action} <ArrowRight size={16} />
              </Button>
            </>
          )}
        </Card>
        <Card>
          <h3>Окружение стенда</h3>
          {readiness ? (
            <>
              <span className="caption">
                Проверено {new Date(readiness.checked_at * 1000).toLocaleString('ru')}
              </span>
              <Flex wrap gap={6}>
                {readiness.checks.map((check) => (
                  <Tooltip key={check.name} title={check.value}>
                    <Tag color={check.ok === null ? 'default' : check.ok ? 'success' : 'error'}>
                      {check.ok === null ? '—' : check.ok ? '✓' : '✕'} {check.name}
                    </Tag>
                  </Tooltip>
                ))}
              </Flex>
            </>
          ) : (
            <span className="caption">В этой вкладке ещё не проверяли Docker, подсети и место на диске.</span>
          )}
          <Button onClick={() => show('checks')}>Открыть диагностику</Button>
        </Card>
      </div>
      <Card className="blueprint" variant="borderless">
        <Flex align="center" justify="space-between" wrap gap={16}>
          <div>
            <div className="eyebrow">ПЛАН НОВОЙ СЕРИИ</div>
            <h2>{config.split('/').pop()}</h2>
            <Flex gap={8}>
              {plan?.modes.map((mode) => (
                <Tag key={mode} style={{ background: colors[mode] }}>{mode}</Tag>
              ))}
            </Flex>
          </div>
          <Tooltip title="Открыть файл и изменить план серии.">
            <Button icon={<Settings2 size={16} />} onClick={() => show('settings')}>
              Настроить
            </Button>
          </Tooltip>
        </Flex>
        {plan ? (
          <Row gutter={[12, 16]} className="metrics">
            {['Запуски', 'Профили сети', 'Сессии', 'Бюджет времени'].map((title, index) => (
              <Col key={title} xs={12} sm={6}>
                <Statistic
                  title={title}
                  styles={{ title: { color: '#d5e4ff' } }}
                  value={
                    [plan.runs, plan.profiles.length, plan.sessions, duration(plan.series_budget_seconds)][
                      index
                    ]
                  }
                  formatter={(value) => value}
                />
              </Col>
            ))}
          </Row>
        ) : (
          <p>Откройте настройки для проверки плана.</p>
        )}
      </Card>
      <Card
        title="Последние серии"
        extra={
          <Tooltip title="Открыть историю экспериментов.">
            <Button
              type="link"
              disabled={busy}
              onClick={() => {
                show('history')
              }}
            >
              История <ArrowRight size={15} />
            </Button>
          </Tooltip>
        }
      >
        <Table
          rowKey="id"
          dataSource={history.slice(0, 5)}
          pagination={false}
          scroll={{ x: 630 }}
          columns={[
            {
              title: 'Серия',
              render: (_, item) => (
                <Tooltip title={item.id}>
                  <Button
                    style={{ padding: 0 }}
                    type="link"
                    disabled={busy}
                    onClick={() => {
                      show('results', item.id)
                    }}
                  >
                    {readNotes(item.id).name || item.id}
                  </Button>
                </Tooltip>
              ),
            },
            {
              title: 'Дата начала',
              render: (_, item) =>
                item.started_utc ? new Date(item.started_utc).toLocaleDateString('ru') : '—',
            },
            { title: 'Успешно', render: (_, item) => item.complete + ' / ' + item.total },
            {
              title: 'Состояние',
              render: (_, item) =>
                item.id === running ? (
                  <Tag color="blue">В работе</Tag>
                ) : item.analysis_failed ? (
                  <Tag color="red">Ошибка анализа</Tag>
                ) : item.failed ? (
                  <Tag color="orange">С ошибками · {item.failed}</Tag>
                ) : item.finished === item.total ? (
                  <Tag color="green">Завершена</Tag>
                ) : (
                  <Tag>{item.started_utc ? 'Остановлена' : 'Ожидает'}</Tag>
                ),
            },
          ]}
        />
      </Card>
    </>
  )
}
