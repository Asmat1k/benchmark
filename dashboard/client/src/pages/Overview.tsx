import { duration } from '../shared/duration'
import type { Page } from '../shared/pages'
import { Button, Card, Col, Flex, Row, Statistic, Table, Tag, Tooltip } from 'antd'
import { ArrowRight, ChevronRight, ClipboardCheck, Settings2, ShieldCheck } from 'lucide-react'
import { Plan, Series } from '../shared/api'

// Summarize the selected plan and recent series.
export default function Overview({
  config,
  plan,
  history,
  busy,
  running,
  select,
  show,
}: {
  config: string
  plan?: Plan
  history: Series[]
  busy: boolean
  running?: string | null
  select: (id?: string) => void
  show: (page: Page) => void
}) {
  return (
    <>
      <Card className="blueprint" variant="borderless">
        <Flex align="center" justify="space-between" wrap gap={16}>
          <div>
            <div className="eyebrow">ПЛАН ЭКСПЕРИМЕНТА</div>
            <h2>{config.split('/').pop()}</h2>
            <Flex gap={8}>
              {plan?.modes.map((mode) => (
                <Tag key={mode}>{mode}</Tag>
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
      <Row gutter={[18, 18]}>
        {(
          [
            [ClipboardCheck, 'Проверки стенда', 'Сборка, сеть, TLS и пробные измерения', 'checks'],
            [ShieldCheck, 'Изолированный запуск', 'Отключение панели при старте серии', 'experiment'],
          ] as const
        ).map(([Icon, title, description, destination]) => (
          <Col xs={24} lg={12} key={String(title)}>
            <Card hoverable className="shortcut" onClick={() => show(destination)}>
              <Flex align="center" gap={16}>
                <span className="tile">{<Icon />}</span>
                <div style={{ flex: 1 }}>
                  <Tooltip
                    title={
                      destination === 'checks'
                        ? 'Выбрать проверку или запустить базовый набор.'
                        : 'Выбрать режим и запустить подготовленную серию.'
                    }
                  >
                    <Button type="link" style={{ padding: 0, height: 'auto', fontWeight: 600 }}>
                      {String(title)}
                    </Button>
                  </Tooltip>
                  <div className="caption">{String(description)}</div>
                </div>
                <ChevronRight size={18} />
              </Flex>
            </Card>
          </Col>
        ))}
      </Row>
      <Card
        title="Последние серии"
        extra={
          <Tooltip title="Открыть графики и отчёты сохранённых серий.">
            <Button
              type="link"
              disabled={busy}
              onClick={() => {
                select(undefined)
                show('results')
              }}
            >
              Все результаты <ArrowRight size={15} />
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
                <Tooltip title="Посмотреть метрики и файлы этой серии.">
                  <Button
                    style={{ padding: 0 }}
                    type="link"
                    disabled={busy}
                    onClick={() => {
                      select(item.id)
                      show('results')
                    }}
                  >
                    {item.id}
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
                ) : item.failed ? (
                  <Tag color="orange">С ошибками · {item.failed}</Tag>
                ) : item.finished === item.total ? (
                  <Tag color="green">Завершена</Tag>
                ) : (
                  <Tag>Ожидает</Tag>
                ),
            },
          ]}
        />
      </Card>
    </>
  )
}
