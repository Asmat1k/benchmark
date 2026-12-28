import { useEffect, useState } from 'react'
import { Alert, Button, Card, Flex, Table, Tabs, Tag, Tooltip, Typography } from 'antd'
import { Play } from 'lucide-react'
import { request } from '../shared/api'
import { checks } from '../shared/checks'

export type Readiness = {
  checked_at: number
  checks: { name: string; value: string; ok: boolean | null; advice: string }[]
}

const basicCount = 5
const basic = checks.slice(0, basicCount)
const tools = checks.slice(basicCount)

// Run one diagnostic or the ordered group with the selected file.
export default function Checks({
  config,
  busy,
  run,
  onReadiness,
  readiness,
}: {
  config: string
  busy: boolean
  run: (action: string) => void
  onReadiness?: (result: Readiness) => void
  readiness?: Readiness
}) {
  const [report, setReport] = useState(readiness)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Wait for the stand to become idle before inspecting the environment.
  useEffect(() => {
    if (!busy) void inspect()
  }, [busy])

  // Refresh the environment snapshot shared with the overview.
  async function inspect() {
    setLoading(true)
    setError('')
    try {
      const result = await request('readiness')
      setReport(result)
      onReadiness?.(result)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setLoading(false)
    }
  }

  // Keep the command controls consistent across both tabs.
  function commands(rows: typeof checks) {
    return (
      <Table
        rowKey={(row) => row[0]}
        dataSource={rows}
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
              <Tooltip title={row[2] + ' Вывод откроется в журналах.'}>
                <Button
                  disabled={busy || loading}
                  aria-label={row[1]}
                  icon={<Play size={16} />}
                  onClick={() => run(row[0])}
                />
              </Tooltip>
            ),
          },
        ]}
      />
    )
  }

  const tested = report?.checks.filter((item) => item.ok !== null) ?? []
  const passed = tested.filter((item) => item.ok).length
  return (
    <Card>
      <Tabs
        items={[
          {
            key: 'environment',
            label: 'Диагностика стенда',
            children: (
              <Flex vertical gap={16}>
                <Flex wrap align="center" gap={12}>
                  <Button type="primary" loading={loading} disabled={busy} onClick={inspect}>
                    {loading ? 'Проверяем окружение…' : 'Проверить ещё раз'}
                  </Button>
                  <Typography.Text type="secondary">
                    Без запуска контейнеров и измерений. Проверка не заменяет допуск.
                  </Typography.Text>
                </Flex>
                {busy && <Alert type="info" title="Окружение проверим автоматически, когда стенд освободится." />}
                {error && <Alert showIcon type="error" title={error} />}
                {report && !error && (
                  <>
                    <strong>
                      Пройдено {passed} из {tested.length} выполненных проверок ·{' '}
                      {new Date(report.checked_at * 1000).toLocaleString('ru')}
                    </strong>
                    <Table
                      rowKey="name"
                      dataSource={report.checks}
                      pagination={false}
                      showHeader={false}
                      columns={[
                        {
                          render: (_, item) => (
                            <>
                              <Flex align="center" wrap gap={8}>
                                <Tag color={item.ok === null ? 'default' : item.ok ? 'success' : 'error'}>
                                  {item.ok === null ? 'Не проверено' : item.ok ? 'Норма' : 'Проблема'}
                                </Tag>
                                <strong>{item.name}</strong>
                                <span>{item.value}</span>
                              </Flex>
                              {!item.ok && <div className="caption">{item.advice}</div>}
                            </>
                          ),
                        },
                      ]}
                    />
                  </>
                )}
              </Flex>
            ),
          },
          {
            key: 'basic',
            label: 'Базовые проверки',
            children: (
              <Flex vertical gap={16}>
                <div>
                  Подготовка серии уже включает сборку, проверку сети и TLS, пробные измерения.
                  Отдельный запуск нужен для диагностики и занимает около 5–16 мин.
                  При первой ошибке проверки остановятся. Вывод доступен в журналах.
                </div>
                <Flex wrap align="center" gap={12}>
                  <Button disabled={busy || loading} onClick={() => run('all')}>
                    Запустить базовые
                  </Button>
                  <span>{config}</span>
                </Flex>
                {commands(basic)}
              </Flex>
            ),
          },
          {
            key: 'tools',
            label: 'Инструменты разработчика',
            children: (
              <>
                <p>Файл настроек — {config}. Вывод откроется в журналах.</p>
                {commands(tools)}
              </>
            ),
          },
        ]}
      />
    </Card>
  )
}
