import { useEffect, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { Button, Card, Flex, Select, Table, Tag, Tooltip, Typography, theme } from 'antd'
import { init, use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { formatEstimate, type Run } from './analysis'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const metrics = {
  Q_ms: [
    'p95 RTT, мс',
    'Q — задержка, в которую укладываются 95% учтённых ответов. Время считают от фактической отправки до первого верного ответа.',
  ],
  S_pct: [
    'В срок, %',
    'S — доля плановых отправок с ответом в срок. Срок отсчитывают от времени отправки по плану.',
  ],
  U_pct: [
    'Без ответа, %',
    'U — доля плановых отправок без ответа к концу наблюдения. Сюда входят и пропущенные отправки.',
  ],
}
type Metric = keyof typeof metrics
const statuses: Record<string, string> = {
  complete: 'Завершён',
  rejected: 'Отклонён',
  interrupted: 'Прерван',
  failed: 'Ошибка',
  not_run: 'Без запуска',
}
const colors: Record<string, string> = { WS: '#3977e9', 'WT-S': '#e58a29', 'WT-D': '#10a783' }

// Plot per-run measurements in schedule order, keeping unavailable values as gaps.
function Chart({ runs, metric }: { runs: Run[]; metric: Metric }) {
  const ref = useRef<HTMLDivElement>(null)
  const {
    token: { colorTextSecondary, colorBorderSecondary },
  } = theme.useToken()
  useEffect(() => {
    const element = ref.current!
    const chart = init(element)
    const observer = new ResizeObserver(() => chart.resize())
    const draw = () => {
      const muted = colorTextSecondary
      const grouped = Object.keys(colors)
        .map((mode) => ({
          mode,
          rows: runs.filter((run) => run.mode === mode),
        }))
        .filter((group) => group.rows.length)
      chart.setOption({
        animation: false,
        legend: { bottom: 0, textStyle: { color: muted } },
        tooltip: { trigger: 'axis', renderMode: 'richText', valueFormatter: formatEstimate },
        grid: { left: 52, right: 24, top: 16, bottom: 60 },
        xAxis: {
          type: 'category',
          axisLabel: { color: muted },
          data: Array.from(
            { length: Math.max(...grouped.map((group) => group.rows.length), 0) },
            (_, index) => '#' + (index + 1),
          ),
        },
        yAxis: {
          type: 'value',
          scale: true,
          axisLabel: { color: muted },
          splitLine: { lineStyle: { color: colorBorderSecondary } },
        },
        series: grouped.map(({ mode, rows }) => ({
          type: 'line',
          name: mode,
          color: colors[mode],
          symbol: 'circle',
          symbolSize: 7,
          data: rows.map((run) => (run.status === 'complete' ? run[metric] : null)),
        })),
      })
    }
    draw()
    observer.observe(element)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [runs, metric, colorTextSecondary, colorBorderSecondary])
  return <div ref={ref} className="result-chart" aria-label={metrics[metric][0]} />
}

// Compare one network profile at a time to avoid mixing delay conditions.
export function Metrics({ runs }: { runs: Run[] }) {
  const profiles = [...new Set(runs.map((run) => run.profile))].sort()
  const [profile, setProfile] = useState(profiles[0])
  const [metric, setMetric] = useState<Metric>('Q_ms')
  const [mode, setMode] = useState('')
  const rows = runs.filter((run) => run.profile === profile && (!mode || run.mode === mode))
  return (
    <>
      <Card>
        <Flex gap="middle" wrap align="center">
          <Select
            aria-label="Сетевой профиль"
            prefix="Профиль"
            value={profile}
            onChange={setProfile}
            options={profiles.map((value) => ({ value }))}
            style={{ width: 180 }}
          />
          <Select
            aria-label="Транспорт"
            value={mode}
            onChange={setMode}
            style={{ width: 180 }}
            options={[
              { value: '', label: 'Все транспорты' },
              ...Object.keys(colors)
                .filter((value) => runs.some((run) => run.mode === value))
                .map((value) => ({ value })),
            ]}
          />
          <Select
            aria-label="Метрика"
            value={metric}
            onChange={setMetric}
            style={{ width: 160 }}
            options={Object.entries(metrics).map(([value, [label]]) => ({ value, label }))}
          />
          <Tooltip trigger={['hover', 'focus', 'click']} title={metrics[metric][1]}>
            <Button type="text" aria-label="Описание метрики" icon={<CircleHelp size={17} />} />
          </Tooltip>
        </Flex>
        <Chart runs={rows} metric={metric} />
        <Typography.Text type="secondary">
          По горизонтали — номер прогона для каждого транспорта. Разрыв линии означает, что данных нет. WT-D в парное сравнение не входит.
        </Typography.Text>
      </Card>
      <Card title={`Прогоны · ${rows.length}`}>
        <Table<Run>
          rowKey="run_id"
          size="middle"
          dataSource={rows}
          scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Прогон', dataIndex: 'run_id' },
            { title: 'Режим', dataIndex: 'mode', render: (mode) => <Tag color={colors[mode]}>{mode}</Tag> },
            {
              title: (
                <Tooltip title={metrics['Q_ms'][1]}>
                  <span>Q, мс</span>
                </Tooltip>
              ),
              dataIndex: 'Q_ms',
              render: formatEstimate,
            },
            {
              title: (
                <Tooltip title={metrics['S_pct'][1]}>
                  <span>S, %</span>
                </Tooltip>
              ),
              dataIndex: 'S_pct',
              render: formatEstimate,
            },
            {
              title: (
                <Tooltip title={metrics['U_pct'][1]}>
                  <span>U, %</span>
                </Tooltip>
              ),
              dataIndex: 'U_pct',
              render: formatEstimate,
            },
            {
              title: 'Статус',
              dataIndex: 'status',
              render: (status, row) => (
                <Tooltip title={row.reason}>
                  <Tag color={status === 'complete' ? 'success' : 'warning'}>
                    {statuses[status] ?? status}
                  </Tag>
                </Tooltip>
              ),
            },
          ]}
        />
      </Card>
    </>
  )
}
