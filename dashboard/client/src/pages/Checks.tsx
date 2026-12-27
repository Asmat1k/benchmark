import { Button, Card, Flex, Table, Tag, Tooltip, Typography } from 'antd'
import { Play } from 'lucide-react'
import { checks } from '../shared/checks'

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
