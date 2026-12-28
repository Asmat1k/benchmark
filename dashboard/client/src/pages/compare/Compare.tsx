import { SeriesStatus } from '../../shared/SeriesStatus'
import { useState, useEffect } from 'react'
import { Alert, Card, Empty, Flex, Select, Spin, Table, Tag, Typography } from 'antd'
import { request, type Series } from '../../shared/api'
import { readNotes } from '../../shared/notes'
import { colors, profileLabel, seriesLabel } from '../../shared/presentation'
import { formatEstimate } from '../results/analysis'

const labels = { Q_ms: 'p95 RTT, мс', S_pct: 'В срок, %', U_pct: 'Без ответа, %' }
type Metric = Record<keyof typeof labels, { value: number | null; n: number }> & {
  profile: string
  mode: string
  network: string
}
type Snapshot = {
  settings: Record<string, string | number | null>
  metrics: Metric[]
  failed: boolean
  incomplete: boolean
}

// Match only identical network profiles and transports from both archived reports.
function Summary({ a, b }: { a: Snapshot; b: Snapshot }) {
  const settings = Object.entries(a.settings).map(([key, left]) => ({ key, left, right: b.settings[key] }))
  const changed = settings.filter((item) => item.left !== item.right)
  const missing = settings.some((item) => item.left == null || item.right == null)
  const rows = a.metrics.flatMap((left) => {
    const right = b.metrics.find((row) => row.network === left.network && row.mode === left.mode)
    if (!right) return []
    return (Object.keys(labels) as (keyof typeof labels)[]).map((key) => ({
      key: [left.profile, left.mode, key].join('/'),
      profile: profileLabel(left.profile),
      mode: left.mode,
      metric: labels[key],
      left: left[key],
      right: right[key],
    }))
  })

  return (
    <>
      {(a.incomplete || b.incomplete) && (
        <Alert
          showIcon
          type="warning"
          title="В одной или обеих сериях есть пропуски. Учитываются только успешные прогоны с доступной метрикой."
        />
      )}
      <Card title="Условия эксперимента">
        <Flex vertical gap="middle">
          <Typography.Text>
            Различий в таблице — {changed.length}. {missing && 'Часть условий неизвестна.'}{' '}
            {changed.length > 0 && 'Различия могут влиять на результаты.'}
          </Typography.Text>
          <Table
            dataSource={settings}
            pagination={false}
            size="small"
            scroll={{ x: 580 }}
            columns={[
              {
                title: 'Параметр',
                render: (_, row) => (
                  <>
                    {row.key} {row.left !== row.right && <Tag color="orange">Различие</Tag>}
                  </>
                ),
              },
              ...(['left', 'right'] as const).map((field, index) => ({
                title: index ? 'B' : 'A',
                dataIndex: field,
                width: '30%',
                render: (value: string | number | null) =>
                  value == null ? (
                    '—'
                  ) : typeof value === 'string' && /^(sha256:)?[a-f0-9]{40,}$/.test(value) ? (
                    <span title={value}>{value.replace('sha256:', '').slice(0, 12)}</span>
                  ) : (
                    value
                  ),
              })),
            ]}
          />
        </Flex>
      </Card>
      {a.failed || b.failed ? (
        <Alert type="warning" title="Анализ завершился с ошибкой. Сравнение метрик недоступно." />
      ) : !rows.length ? (
        <Empty description="Нет общих профилей и транспортов с успешными прогонами в обоих отчётах." />
      ) : (
        <Card title="Медианы по прогонам">
          <Typography.Paragraph style={{ marginBottom: 16 }}>
            Описательное сравнение без проверки статистической значимости. Показаны общие профили и
            транспорты. В скобках — число прогонов с доступной метрикой. Разность для долей дана в процентных
            пунктах.
          </Typography.Paragraph>
          <Table
            size="small"
            scroll={{ x: 620 }}
            dataSource={rows}
            pagination={{ pageSize: 12 }}
            columns={[
              { title: 'Профиль', dataIndex: 'profile' },
              { title: 'Транспорт', dataIndex: 'mode', render: (mode) => <Tag color={colors[mode]}>{mode}</Tag> },
              { title: 'Метрика', dataIndex: 'metric' },
              ...(['left', 'right'] as const).map((field, index) => ({
                title: index ? 'B' : 'A',
                dataIndex: field,
                render: ({ value, n }: { value: number | null; n: number }) =>
                  formatEstimate(value) + ' (' + n + ')',
              })),
              {
                title: 'B − A',
                render: (_, row) =>
                  row.left.value == null || row.right.value == null
                    ? '—'
                    : formatEstimate(row.right.value - row.left.value),
              },
            ]}
          />
        </Card>
      )}
    </>
  )
}

// Isolate asynchronous responses by the pair selected in the archive.
function Pair({ a, b }: { a: string; b: string }) {
  const [values, setValues] = useState<Snapshot[]>()
  const [error, setError] = useState('')

  useEffect(() => {
    let stale = false
    Promise.all([a, b].map((id) => request('comparison?id=' + encodeURIComponent(id))))
      .then((data) => {
        if (!stale) setValues(data)
      })
      .catch((reason) => {
        if (!stale) setError(String(reason))
      })

    return () => {
      stale = true
    }
  }, [a, b])

  if (error) return <Alert type="error" title={error} />
  return values ? <Summary a={values[0]} b={values[1]} /> : <Spin />
}

// Choose distinct series and inspect their saved conditions before interpreting deltas.
export default function Compare({ history, id, other, onSelect }: {
  history: Series[]
  id?: string
  other?: string
  onSelect: (a: string, b: string) => void
}) {
  if (history.length < 2) return <Empty description="Для сравнения нужны две серии." />
  const a = id ?? history[0].id
  const b = other ?? history.find((series) => series.id !== a)!.id
  const missing = [a, b].find((key) => !history.some((series) => series.id === key))
  const options = history.map((series) => ({
    value: series.id,
    title: series.id,
    label: (
      <>
        <SeriesStatus series={series} />{' '}
        {[readNotes(series.id).name, seriesLabel(series.id)].filter(Boolean).join(' · ')}
      </>
    ),
  }))

  return (
    <>
      <Card>
        <Flex wrap gap="small">
          <Select
            aria-label="Серия A"
            prefix="A"
            style={{ flex: '1 1 335px', minWidth: 0 }}
            options={options}
            placeholder="Выберите серию"
            value={history.some((item) => item.id === a) ? a : null}
            onChange={(value) => onSelect(value, value === b ? a : b)}
          />
          <Select
            aria-label="Серия B"
            prefix="B"
            style={{ flex: '1 1 335px', minWidth: 0 }}
            options={options.filter((item) => item.value !== a)}
            placeholder="Выберите серию"
            value={history.some((item) => item.id === b) ? b : null}
            onChange={(value) => onSelect(a, value)}
          />
        </Flex>
      </Card>
      {missing || a === b ? (
        <Alert type="warning" title={missing ? 'Серия не найдена в истории — ' + seriesLabel(missing) : 'Выберите две разные серии.'} />
      ) : <Pair key={a + '/' + b} a={a} b={b} />}
    </>
  )
}
