import { useEffect, useRef, useState } from 'react'
import { Download, CircleHelp } from 'lucide-react'
import {
  Alert,
  Button,
  Card,
  Empty,
  Flex,
  Select,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd'
import { init, use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import './results.css'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

type Series = { id: string; complete: number; total: number; report: boolean }
type Run = {
  run_id: string
  profile: string
  mode: string
  status: string
  reason?: string
  Q_ms: number | null
  S_pct: number | null
  U_pct: number | null
}
type Pair = {
  profile: string
  n: number
  theta_ms: number
  CI95?: { bounds: number[] }
  fullness?: { estimate: number; bounds: number[]; replicates: number; confidence: number }
}
type Analysis = { runs: Run[]; pairs: Pair[]; files: string[]; exit_code: number | null }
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
const sections = ['Метрики', 'Парные сравнения', 'Отчёт и файлы']

// Present missing estimates distinctly from zero.
function number(value?: number | null) {
  return value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
}

// Build a same-origin URL to an allowlisted result file.
function fileUrl(id: string, name: string) {
  return '/api/file?' + new URLSearchParams({ id, name })
}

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
        tooltip: { trigger: 'axis', renderMode: 'richText', valueFormatter: number },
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
function Metrics({ runs }: { runs: Run[] }) {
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
              render: number,
            },
            {
              title: (
                <Tooltip title={metrics['S_pct'][1]}>
                  <span>S, %</span>
                </Tooltip>
              ),
              dataIndex: 'S_pct',
              render: number,
            },
            {
              title: (
                <Tooltip title={metrics['U_pct'][1]}>
                  <span>U, %</span>
                </Tooltip>
              ),
              dataIndex: 'U_pct',
              render: number,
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

// Display only intervals emitted by the paired analysis.
function Pairs({ pairs }: { pairs: Pair[] }) {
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
          { title: 'Профиль', dataIndex: 'profile' },
          { title: 'Пар', dataIndex: 'n' },
          {
            title: (
              <Tooltip title="Медиана разницы p95 RTT в парах WT-S и WS.">
                <span>ΔQ, мс</span>
              </Tooltip>
            ),
            dataIndex: 'theta_ms',
            render: number,
          },
          {
            title: (
              <Tooltip title="95%-й доверительный интервал для медианы разницы задержек.">
                <span>ДИ 95%</span>
              </Tooltip>
            ),
            render: (_, pair) => pair.CI95?.bounds?.map(number).join(' … ') ?? '—',
          },
          {
            title: (
              <Tooltip title="Средняя разница долей ответов в срок, в процентных пунктах.">
                <span>ΔS, п. п.</span>
              </Tooltip>
            ),
            render: (_, pair) => number(pair.fullness?.estimate),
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
                  {number(fullness.confidence * 100)}% · {fullness.bounds?.map(number).join(' … ')}
                </>
              ),
          },
          { title: 'Выборок', render: (_, pair) => number(pair.fullness?.replicates) },
        ]}
      />
    </Card>
  )
}

// Preview original figures and text without executing embedded markup.
function Files({ id, files }: { id: string; files: string[] }) {
  const preview = files.filter((name) => /\.(md|png|yaml)$/.test(name))
  const [name, setName] = useState(preview.find((item) => item.endsWith('rtt-ecdf.png')) ?? preview[0])
  const [text, setText] = useState('')
  useEffect(() => {
    if (!name || name.endsWith('.png')) return
    const controller = new AbortController()
    setText('')
    fetch(fileUrl(id, name), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.text()
      })
      .then(setText)
      .catch(() => {
        if (!controller.signal.aborted) setText('Ошибка чтения файла')
      })
    return () => controller.abort()
  }, [id, name])
  return (
    <>
      {name && (
        <Card>
          <Select
            aria-label="Предпросмотр файла"
            value={name}
            onChange={setName}
            style={{ width: '100%' }}
            options={preview.map((value) => ({ value }))}
          />
          {name.endsWith('.png') ? <img src={fileUrl(id, name)} alt={name} /> : <pre>{text}</pre>}
        </Card>
      )}
      <Card title="Скачать файлы">
        <div className="result-files">
          {files.map((item) => (
            <Tooltip key={item} title={'Скачать файл серии · ' + item}>
              <Typography.Link download={item.split('/').pop()} href={fileUrl(id, item)}>
                <Download size={15} /> {item}
              </Typography.Link>
            </Tooltip>
          ))}
        </div>
      </Card>
    </>
  )
}

// Read one analysis on selection and discard stale responses.
function Detail({ id }: { id: string }) {
  const [data, setData] = useState<Analysis>()
  const [error, setError] = useState(false)
  const [section, setSection] = useState(sections[0])
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/results?' + new URLSearchParams({ id }), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [id])
  if (error) return <Alert type="error" title="Не удалось прочитать результаты серии." />
  if (!data) return <Spin />
  return (
    <>
      {data.exit_code != null && data.exit_code !== 0 && (
        <Alert type="warning" showIcon title="Ошибка анализа. Файлы могут содержать прежние результаты." />
      )}
      <Tabs
        activeKey={section}
        onChange={setSection}
        items={sections.map((label) => ({ key: label, label }))}
      />
      {section === sections[0] &&
        (data.runs.length ? (
          <Metrics runs={data.runs} />
        ) : (
          <Empty description="Для этой серии ещё нет данных анализа." />
        ))}
      {section === sections[1] && <Pairs pairs={data.pairs} />}
      {section === sections[2] && <Files files={data.files} id={id} />}
    </>
  )
}

// Suspend all analysis requests while a measurement is active.
export default function Results({ id, busy }: { id?: string; busy?: boolean }) {
  const [history, setHistory] = useState<Series[]>()
  const [selected, setSelected] = useState(id)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (busy) return
    const controller = new AbortController()
    fetch('/api/history', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then(setHistory)
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [busy])
  if (busy) return <Alert showIcon type="info" title="Результаты откроются, когда стенд освободится." />
  if (error) return <Alert type="error" title="Не удалось открыть историю серий." />
  if (!history) return <Spin />
  if (!history.length) return <Empty description="Сохранённых серий пока нет." />
  const current = history.find((series) => series.id === selected) ?? history[0]
  return (
    <div className="results-view">
      <Flex align="center" wrap gap="middle">
        <Select
          aria-label="Серия"
          value={current.id}
          onChange={setSelected}
          style={{ width: 'min(320px, 100%)' }}
          options={history.map((series) => ({ value: series.id }))}
        />
        <Typography.Text type="secondary">
          Успешно по данным контроллера {current.complete} из {current.total}
        </Typography.Text>
        {current.report && (
          <Tooltip title="Скачать отчёт о серии в формате Markdown">
            <Button
              download="report.md"
              href={fileUrl(current.id, 'report.md')}
              icon={<Download size={16} />}
            >
              Отчёт
            </Button>
          </Tooltip>
        )}
      </Flex>
      <Detail id={current.id} key={current.id} />
    </div>
  )
}
