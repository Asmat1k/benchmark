import { profileLabel } from '../../shared/presentation'
import { Alert, Card, Table, Tooltip, Typography } from 'antd'
import { formatEstimate, type Pair } from './analysis'

// Display only intervals emitted by the paired analysis.
export function Pairs({ pairs }: { pairs: Pair[] }) {
  if (!pairs.length)
    return (
      <Alert
        type="info"
        showIcon
        title="Парный анализ недоступен"
        description="В каждом блоке нужны результаты WS и WT-S со всеми тремя метриками."
      />
    )

  return (
    <Card title="Разница WT-S − WS">
      <Typography.Paragraph>
        Если ΔQ ниже нуля, у WT-S меньше задержка. Если ΔS выше нуля, у WT-S больше ответов в срок.
      </Typography.Paragraph>
      <Table<Pair>
        rowKey="profile"
        dataSource={pairs}
        pagination={false}
        scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Профиль', dataIndex: 'profile', render: profileLabel },
          { title: 'Пар', dataIndex: 'n' },
          {
            title: (
              <Tooltip title="Медиана разницы p95 RTT в парах WT-S и WS.">
                <span>ΔQ, мс</span>
              </Tooltip>
            ),
            dataIndex: 'theta_ms',
            render: formatEstimate,
          },
          {
            title: (
              <Tooltip title="95%-й доверительный интервал для медианы разницы задержек.">
                <span>ДИ 95%</span>
              </Tooltip>
            ),
            render: (_, pair) => pair.CI95?.bounds?.map(formatEstimate).join(' … ') ?? '—',
          },
          {
            title: (
              <Tooltip title="Средняя разница долей ответов в срок, в процентных пунктах.">
                <span>ΔS, п. п.</span>
              </Tooltip>
            ),
            render: (_, pair) => formatEstimate(pair.fullness?.estimate),
          },
          {
            title: (
              <Tooltip title="Доверительный интервал для ΔS. Его рассчитывают по повторным выборкам целых парных блоков.">
                <span>ДИ bootstrap</span>
              </Tooltip>
            ),
            render: (_, { fullness }) =>
              fullness && (
                <>
                  {formatEstimate(fullness.confidence * 100)}% · {fullness.bounds?.map(formatEstimate).join(' … ')}
                </>
              ),
          },
          { title: 'Выборок', render: (_, pair) => formatEstimate(pair.fullness?.replicates) },
        ]}
      />
    </Card>
  )
}
