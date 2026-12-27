import { duration } from '../shared/duration'
import type { Page } from '../shared/pages'
import { Alert, App, Button, Card, Descriptions, Empty, Flex, Radio, Tooltip, Typography } from 'antd'
import { Play } from 'lucide-react'
import { Status, Plan, Series, limit } from '../shared/api'

// Prepare a new series or continue the selected snapshot.
export default function Experiment({
  config,
  plan,
  prepared,
  previous,
  busy,
  show,
  run,
  isolated,
  isolate,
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
  return (
    <>
      <Card
        title="Подготовка новой серии"
        extra={
          <Tooltip title="Изменить параметры новой серии">
            <Button onClick={() => show('settings')}>Настройки</Button>
          </Tooltip>
        }
      >
        <Flex vertical gap={20}>
          {plan && (
            <Descriptions
              column={{ xs: 1, sm: 2, md: 2, lg: 3, xl: 3, xxl: 3 }}
              items={[
                { label: 'Файл', children: config },
                { label: 'Профили', children: plan.profiles.join(', ') },
                { label: 'Транспорты', children: plan.modes.join(', ') },
                { label: 'Частота', children: plan.frequency_hz + ' Гц' },
                { label: 'Запуски', children: plan.runs },
                { label: 'Бюджет', children: duration(plan.series_budget_seconds) },
              ]}
            />
          )}
          {plan && plan.series_budget_seconds > limit && (
            <Alert
              showIcon
              type="warning"
              title="Бюджет превышает 30 минут"
              description="В разделе «Настройки → Время» задайте до 1800 секунд и сохраните копию."
            />
          )}
          <Flex wrap align="center" gap={14}>
            <Tooltip
              title={
                plan && plan.series_budget_seconds > limit
                  ? 'Сначала уменьшите бюджет до 30 минут.'
                  : 'Собрать образы, проверить сеть и создать серию с отдельным сертификатом.'
              }
            >
              <Button
                disabled={busy || !plan || plan.series_budget_seconds > limit}
                onClick={() => run('prepare')}
              >
                Подготовить новую серию
              </Button>
            </Tooltip>
            <Typography.Text type="secondary">
              Чтобы продолжить серию, перейдите к запуску ниже.
            </Typography.Text>
          </Flex>
        </Flex>
      </Card>
      <Card title="Запуск и продолжение">
        <Flex vertical gap={18}>
          {prepared ? (
            <Alert
              showIcon
              title={prepared.id}
              description={
                'Бюджет с паузами — ' +
                duration(prepared.budget) +
                '. ' +
                (complete
                  ? 'Серия завершена.'
                  : prepared.budget > limit
                    ? 'Для запуска нужна новая серия с бюджетом до 30 минут.'
                    : 'После сбора анализ выполняется отдельно.')
              }
            />
          ) : (
            <Empty description="Сначала подготовьте серию" />
          )}
          <Radio.Group
            value={isolated}
            onChange={(event) => isolate(event.target.value)}
            options={[
              { value: true, label: 'Изолированный режим' },
              { value: false, label: 'Наблюдение' },
            ]}
          />
          <div>
            {isolated
              ? 'После запуска панель отключится. Закройте вкладку, чтобы освободить ресурсы.'
              : 'Панель обновляет прогресс каждые 10 секунд. Это создаёт дополнительную нагрузку.'}
          </div>
          <Tooltip
            title={
              complete
                ? 'Серия завершена. Подготовьте новую.'
                : !prepared || prepared.budget > limit
                  ? 'Подготовьте серию с бюджетом до 30 минут.'
                  : previous?.started_utc
                    ? 'Выполнить оставшиеся прогоны с сохранёнными настройками.'
                    : 'Начать измерения с настройками, сохранёнными при подготовке.'
            }
          >
            <Button
              type="primary"
              icon={<Play size={16} />}
              disabled={busy || !prepared || prepared.budget > limit || complete}
              onClick={() =>
                modal.confirm({
                  title: 'Запустить измерения?',
                  content: prepared?.id + ' · ' + (isolated ? 'Изолированный режим' : 'Наблюдение'),
                  okText: 'Запустить',
                  onOk: () => run('start'),
                })
              }
            >
              {previous?.started_utc ? 'Продолжить серию' : 'Запустить серию'}
            </Button>
          </Tooltip>
        </Flex>
      </Card>
    </>
  )
}
