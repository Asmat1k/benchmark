import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleHelp, Maximize, Minimize } from 'lucide-react'
import { Button, Card, Flex, Select, Table, Tag, Tooltip, Typography, theme } from 'antd'
import { getInstanceByDom, init, use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TitleComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
import { colors, profileLabel } from '../../shared/presentation'
import { formatEstimate, type Run } from './analysis'

use([LineChart, GridComponent, LegendComponent, TitleComponent, TooltipComponent, CanvasRenderer, SVGRenderer])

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
  running: 'В работе',
}

// Restore only options that still exist in the selected series.
function useFilter<T extends string>(key: string, choices: T[]): [T, (next: T) => void] {
  const [value, setValue] = useState(() => {
    const saved = localStorage.getItem(key)
    return choices.find((item) => item === saved) ?? choices[0]
  })
  return [value, (next) => {
    setValue(next)
    localStorage.setItem(key, next)
  }]
}

// Plot per-run measurements in schedule order, keeping unavailable values as gaps.
function Chart({ runs, metric, id }: { runs: Run[]; metric: Metric; id: string }) {
  const [expanded, setExpanded] = useState(false)
  const panel = useRef<HTMLDivElement>(null)

  const profile = runs[0].profile

  const ref = useRef<HTMLDivElement>(null)

  const {
    token: { colorTextSecondary, colorBorderSecondary, colorBgContainer },
  } = theme.useToken()

  useEffect(() => {
    // Keep the control in sync when the browser exits fullscreen with Escape.
    function syncFullscreen() {
      setExpanded(document.fullscreenElement === panel.current)
    }

    document.addEventListener('fullscreenchange', syncFullscreen)

    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  // Render the visible legend selection into a vector or high-resolution raster download.
  function download(format: 'png' | 'svg') {
    const chart = getInstanceByDom(ref.current!)!
    const link = document.createElement('a')
    link.download = `${id}-${profile}-${metric}.${format}`
    if (format === 'png') {
      link.href = chart.getDataURL({ type: 'png', pixelRatio: 2 })
    } else {
      const vector = init(null, null, {
        renderer: 'svg', ssr: true, width: chart.getWidth(), height: chart.getHeight(),
      })
      vector.setOption(chart.getOption())
      link.href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(vector.renderToSVGString())
      vector.dispose()
    }

    link.click()
  }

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
        backgroundColor: colorBgContainer,
        title: {
          text: metrics[metric][0] + ' · ' + profileLabel(profile),
          textStyle: { fontSize: 13, color: muted },
        },
        legend: { bottom: 0, textStyle: { color: muted } },
        tooltip: { trigger: 'axis', renderMode: 'richText', valueFormatter: formatEstimate },
        grid: { left: 52, right: 24, top: 42, bottom: 60 },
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
  }, [runs, metric, profile, colorTextSecondary, colorBorderSecondary, colorBgContainer])

  return (
    <div ref={panel} className="result-figure">
      <Flex gap="small" wrap justify="end">
        <Button size="small" onClick={() => download('png')}>Скачать PNG</Button>
        <Button size="small" onClick={() => download('svg')}>Скачать SVG</Button>
        {document.fullscreenEnabled && (
          <Button
            size="small"
            icon={expanded ? <Minimize size={14} /> : <Maximize size={14} />}
            onClick={() => expanded ? document.exitFullscreen() : panel.current?.requestFullscreen()}
          >
            {expanded ? 'Свернуть' : 'На весь экран'}
          </Button>
        )}
      </Flex>
      <div ref={ref} className="result-chart" aria-label={metrics[metric][0]} />
    </div>
  )
}

// Compare one network profile at a time to avoid mixing delay conditions.
export function Metrics({ id, runs, openLog }: {
  id: string
  runs: Run[]
  openLog: (id: string, run: string) => void
}) {
  const profiles = [...new Set(runs.map((run) => run.profile))].sort()

  const [profile, setProfile] = useFilter(`results.${id}.profile`, profiles)
  const [metric, setMetric] = useFilter(`results.${id}.metric`, Object.keys(metrics) as Metric[])

  const modes = Object.keys(colors).filter((value) => runs.some((run) => run.mode === value && run.profile === profile))

  const [savedMode, setMode] = useFilter(`results.${id}.mode`, ['', ...modes])

  const mode = modes.includes(savedMode) ? savedMode : ''

  const rows = useMemo(
    () => runs.filter((run) => run.profile === profile && (!mode || run.mode === mode)),
    [runs, profile, mode],
  )

  return (
    <>
      <Card>
        <Flex gap="small" wrap align="center">
          <Select
            aria-label="Сетевой профиль"
            prefix="Профиль"
            value={profile}
            onChange={setProfile}
            options={profiles.map((value) => ({ value, label: profileLabel(value) }))}
            style={{ width: 236 }}
          />
          <Select
            aria-label="Транспорт"
            value={mode}
            onChange={setMode}
            style={{ width: 180 }}
            options={[
              { value: '', label: 'Все транспорты' },
              ...modes.map((value) => ({ value })),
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
        <Chart id={id} runs={rows} metric={metric} />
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
            {
              title: 'Журнал',
              render: (_, row) => (
                <Button size="small" disabled={row.status === 'not_run'} onClick={() => openLog(id, row.run_id)}>
                  Открыть
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </>
  )
}
