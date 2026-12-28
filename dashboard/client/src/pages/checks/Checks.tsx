import { Alert, App, Button, Card, Flex, Table, Tabs, Tag, Tooltip, Typography } from 'antd'
import { Play } from 'lucide-react'
import { request } from '../../shared/api'
import { checks } from '../../shared/checks'

export type Readiness = {
  checked_at: number
  checks: { name: string; value: string; ok: boolean | null; advice: string }[]
}

const unchecked: Readiness['checks'] = [
  'Диск хоста', 'Docker Compose', 'Docker Engine', 'Платформа Docker',
  'Процессоры', 'Память Docker', 'Подсети Docker', 'Диск внутри Docker',
].map((name) => ({ name, value: '', ok: null, advice: '' }))

const basicCount = 5
const basic = checks.slice(0, basicCount)
const tools = checks.slice(basicCount)

// Run one diagnostic or the ordered group with the selected file.
export default function Checks({
  config,
  busy,
  run,
  loading,
  setLoading,
  onReadiness,
  readiness: report,
}: {
  config: string
  busy: boolean
  run: (action: string) => void
  loading: boolean
  setLoading: (loading: boolean) => void
  onReadiness: (result: Readiness) => void
  readiness?: Readiness
}) {
  const { notification } = App.useApp()

  // Refresh the environment snapshot shared with the overview.
  async function inspect() {
    setLoading(true)
    const key = 'readiness'
    notification.info({ key, title: 'Проверяем окружение…', closable: false })
    try {
      const result: Readiness = await request('readiness')
      onReadiness(result)
      const failures = result.checks.filter((item) => item.ok === false)
      const skipped = result.checks.filter((item) => item.ok === null && item.value !== 'При запуске серии')
      notification.open({
        key,
        type: failures.length ? 'error' : skipped.length ? 'warning' : 'success',
        title: failures.length ? 'Обнаружены проблемы' : skipped.length ? 'Часть проверок пропущена' : 'Окружение проверено',
        description: (failures.length ? failures : skipped).map((item) => item.name).join(', '),
      })
    } catch (reason) {
      notification.error({ key, title: 'Не удалось проверить окружение', description: String(reason) })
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
                <Flex wrap align="center" gap="small">
                  <Button type="primary" loading={loading} disabled={busy} onClick={inspect}>
                    {loading ? 'Проверяем окружение…' : report ? 'Проверить ещё раз' : 'Проверить окружение'}
                  </Button>
                  <Typography.Text type="secondary">
                    Без запуска контейнеров и измерений. Проверка не заменяет допуск.
                  </Typography.Text>
                </Flex>
                {busy && <Alert type="info" title="Когда стенд освободится, вы сможете запустить проверку." />}
                {report && (
                  <strong>
                    Пройдено {passed} из {tested.length} выполненных проверок ·{' '}
                    {new Date(report.checked_at * 1000).toLocaleString('ru')}
                  </strong>
                )}
                <Table
                  rowKey="name"
                  dataSource={report?.checks ?? unchecked}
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
                          {!item.ok && item.advice && <div className="caption">{item.advice}</div>}
                        </>
                      ),
                    },
                  ]}
                />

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
                <Flex wrap align="center" gap="small">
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
              <Flex vertical gap="middle">
                <span>Файл настроек — {config}. Вывод откроется в журналах.</span>
                {commands(tools)}
              </Flex>
            ),
          },
        ]}
      />
    </Card>
  )
}
