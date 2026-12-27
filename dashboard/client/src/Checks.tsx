import { Button, Card, Flex, Table, Tag, Tooltip, Typography } from 'antd'
import { Play } from 'lucide-react'
export const checks = [
  ['build', 'Сборка стенда', 'Собрать четыре образа Docker и проверить код клиента и сервера.', '1–10 мин'],
  ['validate-config', 'Проверка YAML', 'Найти ошибки в значениях и связях между настройками.', '2–10 с'],
  ['show-plan', 'План серии', 'Рассчитать число запусков и длительность этапов без измерений.', '2–10 с'],
  ['smoke', 'Сеть и TLS', 'Проверить сертификаты и соединение браузера с сервером.', '20–60 с'],
  [
    'measurement-smoke',
    'Пробные измерения',
    'Проверить, как стенд измеряет WS и WT-S и сохраняет ответы.',
    '3–5 мин',
  ],
  ['docker-test', 'Диагностика Docker', 'Проверить средства диагностики на тестовых данных.', '5–30 с'],
  [
    'python-test',
    'Все тесты Python',
    'Собрать тестовый образ и проверить управление серией и анализ данных.',
    '1–5 мин',
  ],
  ['analysis-test', 'Анализ', 'Проверить расчёт метрик и создание отчётов.', '10–60 с'],
  ['comparison-test', 'Сравнение', 'Проверить пары прогонов и графики сравнения.', '10–60 с'],
  ['controller-test', 'Контроллер', 'Проверить порядок запусков и обработку сбоев.', '5–20 с'],
  ['acceptance-test', 'Допуск', 'Проверить правила допуска к серии на тестовых данных.', '5–30 с'],
  [
    'quick',
    'Планировщик',
    'Сравнить интервалы отправки в Chromium с сохранением снимков и без него.',
    '2–4 мин',
  ],
  [
    'quick-integration',
    'Интеграция',
    'Проверить обмен с сервером и сохранение снимков на последнем профиле.',
    '1–5 мин',
  ],
  [
    'quick-calibration',
    'Калибровка',
    'Измерить задержку и долю UDP-запросов без ответа для каждого профиля.',
    '1–5 мин',
  ],
]

// Run one diagnostic or the ordered group with the selected file.
export default function Checks({
  config,
  busy,
  run,
}: {
  config: string
  busy: boolean
  run: (action: string) => void
}) {
  return (
    <Card
      title="Проверки стенда"
      extra={
        <Tooltip title="Запустить первые пять проверок по порядку. При первой ошибке стенд остановится и покажет журнал.">
          <Button type="primary" disabled={busy} onClick={() => run('all')}>
            Запустить базовые
          </Button>
        </Tooltip>
      }
    >
      <p>
        Первые пять проверок займут примерно 5–16 мин. Время зависит от настроек и кэша Docker.
        <br />
        Файл настроек — {config}.
      </p>
      <Table
        rowKey={(row) => row[0]}
        dataSource={checks}
        pagination={false}
        showHeader={false}
        columns={[
          {
            render: (_, row) => (
              <>
                <Flex align="center" wrap gap={8}>
                  <strong>{row[1]}</strong>
                  <Tag>≈ {row[3]}</Tag>
                  <Typography.Text code>make {row[0]}</Typography.Text>
                </Flex>
                <div className="caption">{row[2]}</div>
              </>
            ),
          },
          {
            width: 64,
            render: (_, row) => (
              <Tooltip title={row[2] + ' Вывод откроется в терминале.'}>
                <Button
                  disabled={busy}
                  aria-label={row[1]}
                  icon={<Play size={16} />}
                  onClick={() => run(row[0])}
                />
              </Tooltip>
            ),
          },
        ]}
      />
    </Card>
  )
}
