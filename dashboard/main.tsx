import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  ConfigProvider,
  Descriptions,
  Empty,
  Flex,
  Input,
  Layout,
  Menu,
  Progress,
  Radio,
  Result,
  Row,
  Select,
  Spin,
  Statistic,
  Table,
  Tag,
  theme,
  Tooltip,
  Typography,
} from 'antd'
import ru from 'antd/locale/ru_RU'
import {
  Activity,
  ArrowRight,
  ChartNoAxesCombined,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  FlaskConical,
  LayoutDashboard,
  Moon,
  Play,
  Settings2,
  ShieldCheck,
  SquareTerminal,
  Sun,
  Waypoints,
} from 'lucide-react'
import './main.css'

const Config = lazy(() => import('./Config'))
const Results = lazy(() => import('./Results'))
const sections = ['Обзор', 'Настройки', 'Проверки', 'Эксперимент', 'Результаты', 'Терминал']
const menu = [
  LayoutDashboard,
  Settings2,
  ClipboardCheck,
  FlaskConical,
  ChartNoAxesCombined,
  SquareTerminal,
].map((Icon, index) => ({ key: String(index), label: sections[index], icon: <Icon size={18} /> }))
const checks = [
  [
    'build',
    'Сборка стенда',
    'Собрать четыре Docker-образа и проверить TypeScript и Go. Требуется Linux ARM64 в Docker.',
  ],
  ['validate-config', 'Проверка YAML', 'Проверить структуру файла, значения и связи между полями.'],
  ['show-plan', 'План серии', 'Рассчитать распределение блоков и длительность фаз до измерений.'],
  ['smoke', 'Сеть и TLS', 'Проверить сертификаты, транспорты и маршрут через Docker.'],
  [
    'measurement-smoke',
    'Пробные измерения',
    'Выполнить короткие измерения WS и WT-S и проверить сохранённые результаты.',
  ],
  ['docker-test', 'Диагностика Docker', 'Проверить инструменты диагностики на тестовых данных.'],
  [
    'python-test',
    'Все тесты Python',
    'Собрать тестовый образ и запустить автономные тесты анализа и управления.',
  ],
  ['analysis-test', 'Анализ', 'Проверить расчёты метрик и формирование отчётов.'],
  ['comparison-test', 'Сравнение', 'Проверить состав пар и построение сравнительных графиков.'],
  ['controller-test', 'Контроллер', 'Проверить выбор следующего запуска и обработку сбоев.'],
  ['acceptance-test', 'Допуск', 'Проверить условия допуска к эксперименту на тестовых данных.'],
  [
    'quick',
    'Планировщик',
    'Собрать клиент и проверить интервалы отправки в локальном Chromium. Требуются зависимости клиента и runner.',
  ],
  ['quick-integration', 'Интеграция', 'Выполнить короткую интеграционную проверку Docker.'],
  ['quick-calibration', 'Калибровка', 'Проверить настройку канала в Docker.'],
]
type Job = { series?: string; action: string; started: number; exit: number | null; isolated: boolean }
type Status = {
  busy: boolean
  running: string | null
  prepared: { id: string; budget: number } | null
  job: Job | null
}
type Plan = {
  runs: number
  sessions: number
  profiles: string[]
  modes: string[]
  series_budget_seconds: number
  frequency_hz: number
  measurement_seconds: number
  warmup_seconds: number
}
type Series = {
  id: string
  complete: number
  total: number
  finished: number
  failed: number
  started_utc?: string
  deadline_utc?: string
}
type Detail = Series & { runs: { run_id: string; status: string; mode: string; profile: string }[] }
const limit = 1800
const defaultConfig = 'configs/benchmark.yaml'
const logLimit = 200000
const statusInterval = 10000
const checkInterval = 2000
const logInterval = 5000

// Decode the server's JSON envelope and preserve validation messages.
async function request(path: string, body?: object) {
  const response = await fetch(
    '/api/' + path,
    body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  const data = await response.json()
  if (!response.ok) throw Error(data.error)
  return data
}

// Keep time limits exact for configurations with fractional minutes.
function duration(seconds: number) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' ч'
  return seconds % 60 === 0 ? seconds / 60 + ' мин' : seconds + ' с'
}

// Follow one bounded output stream as long as its tab is visible.
function Terminal({ job, history, active }: { job: Job | null; history: Series[]; active: string | null }) {
  const [id, select] = useState(active || job?.series || '')
  const [file, setFile] = useState('overnight.log')
  const [detail, setDetail] = useState<Detail>()
  const [query, filter] = useState('')
  const [output, write] = useState('')
  const [follow, toggle] = useState(true)
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (!id) return
    let cancelled = false
    request('progress?id=' + encodeURIComponent(id))
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((error) => write(error.message))
    return () => {
      cancelled = true
    }
  }, [id])
  useEffect(() => {
    let offset: number | undefined
    let cancelled = false
    let timer: number
    write('')
    // Fetch only bytes appended since the previous read.
    async function read() {
      if (!document.hidden) {
        const params = new URLSearchParams()
        if (id) {
          params.set('id', id)
          params.set('name', file)
        }
        if (offset !== undefined) params.set('offset', String(offset))
        try {
          const chunk = await request('log?' + params)
          if (cancelled) return
          offset = chunk.offset
          if (chunk.text) write((old) => (old + chunk.text).slice(-logLimit))
          if (!chunk.text && !active && job?.exit !== null) return
          if (chunk.text && !active && job?.exit !== null) {
            timer = window.setTimeout(read, 0)
            return
          }
        } catch (error) {
          if (!cancelled) write(String(error))
          return
        }
      }
      if (!cancelled) timer = window.setTimeout(read, active ? logInterval : 1000)
    }
    read()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [id, file, job?.started, job?.exit, active])
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [output, follow, query])
  const files = [
    'overnight.log',
    'analysis.stdout.log',
    'analysis.stderr.log',
    ...(detail?.id === id
      ? detail.runs.flatMap((run) =>
          ['stdout', 'stderr'].map((stream) => 'execution-logs/' + run.run_id + '.' + stream + '.log'),
        )
      : []),
  ]
  return (
    <Card>
      <Flex wrap gap={12}>
        <Select
          aria-label="Источник"
          value={id}
          onChange={(value) => {
            select(value)
            setFile('overnight.log')
          }}
          options={[
            { value: '', label: 'Последняя команда' },
            ...history.map((item) => ({ value: item.id, label: item.id })),
          ]}
        />
        {id && (
          <Select
            aria-label="Журнал"
            showSearch
            value={file}
            onChange={setFile}
            options={files.map((value) => ({ value, label: value }))}
          />
        )}
        <Input.Search
          style={{ width: 210 }}
          placeholder="Фильтр строк"
          allowClear
          onChange={(event) => filter(event.target.value)}
        />
        <Button type={follow ? 'primary' : 'default'} onClick={() => toggle(!follow)}>
          Автопрокрутка
        </Button>
      </Flex>
      <pre ref={box} className="console">
        {output
          ? output
              .split('\n')
              .filter((line) => line.toLowerCase().includes(query.toLowerCase()))
              .join('\n') || 'Нет совпадений'
          : 'Вывод пока пуст'}
      </pre>
      <Typography.Text type="secondary">
        В окне хранится до 200 000 последних символов. Для подробностей прогона выберите серию и журнал stdout
        или stderr по его идентификатору.
      </Typography.Text>
    </Card>
  )
}

// Coordinate navigation, local jobs and low-frequency monitoring.
function Dashboard({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const { modal, message } = App.useApp()
  const [collapsed, collapse] = useState(false)
  const [page, setPage] = useState(0)
  const [dirty, setDirty] = useState(false)
  // Ask before discarding an unsaved configuration.
  function show(next: number) {
    if (window.innerWidth < 992) collapse(true)
    if (page === 1 && dirty && next !== page) {
      modal.confirm({
        title: 'Выйти из настроек без сохранения?',
        content: 'Изменения в черновике будут потеряны.',
        okText: 'Выйти',
        onOk: () => {
          setDirty(false)
          setPage(next)
        },
      })
    } else setPage(next)
  }
  const [config, choose] = useState(defaultConfig)
  const [revision, reload] = useState(0)
  const [plan, setPlan] = useState<Plan>()
  const [status, setStatus] = useState<Status>()
  const [history, setHistory] = useState<Series[]>([])
  const [detail, setDetail] = useState<Detail>()
  const [error, setError] = useState('')
  const [selected, select] = useState<string>()
  const [isolated, isolate] = useState(true)
  const [closed, close] = useState(false)
  const [sending, send] = useState(false)
  const busy = !status || status.busy || sending || !!error
  const prepared = status?.prepared
  const job = status?.job
  const running = status?.running
  const previous = history.find((item) => item.id === prepared?.id)
  const complete = previous && previous.finished === previous.total
  useEffect(() => {
    if (closed || sending) return
    let cancelled = false
    let timer: number
    let historyLoaded = false
    // Stop reading archives during a measurement and poll only its progress.
    async function refresh() {
      let delay = statusInterval
      try {
        const state: Status = await request('status')
        if (cancelled) return
        setStatus(state)
        if (state.busy) historyLoaded = false
        if (state.running) {
          const current = await request('progress?id=' + encodeURIComponent(state.running))
          if (cancelled) return
          setDetail(current)
          setHistory((old) => [current, ...old.filter((item) => item.id !== current.id)])
        } else if (!state.busy && !historyLoaded) {
          const items = await request('history')
          if (!cancelled) {
            setHistory(items)
            historyLoaded = true
          }
        } else if (state.busy) delay = checkInterval
        if (!cancelled) setError('')
      } catch (reason) {
        if (!cancelled) setError(String(reason))
      }
      if (!cancelled && !document.hidden) timer = window.setTimeout(refresh, delay)
    }
    // Resume immediately after the user returns to the dashboard.
    function visible() {
      clearTimeout(timer)
      if (!document.hidden) refresh()
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [closed, sending])
  useEffect(() => {
    let ignore = false
    setPlan(undefined)
    request('config?config=' + encodeURIComponent(config))
      .then((data) => {
        if (!ignore) setPlan(data.plan)
      })
      .catch((reason) => message.error(String(reason)))
    return () => {
      ignore = true
    }
  }, [config, revision])
  // Submit an allowlisted action and release the page after isolated startup.
  async function run(action: string) {
    send(true)
    try {
      const result: Job = await request('run', { action, config, isolated, series: prepared?.id })
      if (result.isolated) {
        close(true)
        return
      }
      if (action === 'start' && isolated) message.warning('Изоляция не подтверждена. Проверьте журнал серии.')
      setStatus((old) => old && { ...old, job: result, busy: true })
      show(5)
    } catch (reason) {
      message.error(String(reason))
    } finally {
      send(false)
    }
  }
  if (closed)
    return (
      <Result
        status="success"
        title="Контроллер запущен"
        subTitle="Панель завершает работу. Закройте вкладку, чтобы освободить ресурсы. Для проверки хода серии и ошибок допуска снова запустите ./dashboard/start.sh."
      />
    )
  const current = running === detail?.id ? detail : undefined
  const recentRuns = current?.runs
    .filter((run) => run.status !== 'planned')
    .slice(-5)
    .reverse()
  const activeRun = current?.runs.find((run) => run.status === 'running')
  const jobName =
    checks.find(([key]) => key === job?.action)?.[1] ||
    (job?.action === 'prepare'
      ? 'Подготовка серии'
      : job?.action === 'start'
        ? 'Эксперимент'
        : 'Базовые проверки')
  const overview = (
    <>
      <Card className="blueprint" variant="borderless">
        <Flex align="center" justify="space-between" wrap gap={16}>
          <div>
            <div className="eyebrow">ПЛАН ЭКСПЕРИМЕНТА</div>
            <h2>{config.split('/').pop()}</h2>
            <Flex gap={8}>
              {plan?.modes.map((mode) => (
                <Tag key={mode}>{mode}</Tag>
              ))}
            </Flex>
          </div>
          <Button icon={<Settings2 size={16} />} onClick={() => show(1)}>
            Настроить
          </Button>
        </Flex>
        {plan ? (
          <Row gutter={[12, 16]} className="metrics">
            {['Запуски', 'Профили сети', 'Сессии', 'Бюджет времени'].map((title, index) => (
              <Col key={title} xs={12} sm={6}>
                <Statistic
                  title={title}
                  styles={{ title: { color: '#d5e4ff' } }}
                  value={
                    [plan.runs, plan.profiles.length, plan.sessions, duration(plan.series_budget_seconds)][
                      index
                    ]
                  }
                  formatter={(value) => value}
                />
              </Col>
            ))}
          </Row>
        ) : (
          <p>Откройте настройки для проверки плана.</p>
        )}
      </Card>
      <Row gutter={[18, 18]}>
        {(
          [
            [ClipboardCheck, 'Проверки стенда', 'Сборка, сеть, TLS и пробные измерения', 2],
            [ShieldCheck, 'Изолированный запуск', 'Отключение панели при старте серии', 3],
          ] as const
        ).map(([Icon, title, description, index]) => (
          <Col xs={24} lg={12} key={String(title)}>
            <Card hoverable className="shortcut" onClick={() => show(Number(index))}>
              <Flex align="center" gap={16}>
                <span className="tile">{<Icon />}</span>
                <div style={{ flex: 1 }}>
                  <Button type="link" style={{ padding: 0, height: 'auto', fontWeight: 600 }}>
                    {String(title)}
                  </Button>
                  <div className="caption">{String(description)}</div>
                </div>
                <ChevronRight size={18} />
              </Flex>
            </Card>
          </Col>
        ))}
      </Row>
      <Card
        title="Последние серии"
        extra={
          <Button
            type="link"
            disabled={busy}
            onClick={() => {
              select(undefined)
              show(4)
            }}
          >
            Все результаты <ArrowRight size={15} />
          </Button>
        }
      >
        <Table
          rowKey="id"
          dataSource={history.slice(0, 5)}
          pagination={false}
          scroll={{ x: 630 }}
          columns={[
            {
              title: 'Серия',
              render: (_, item) => (
                <Button
                  style={{ padding: 0 }}
                  type="link"
                  disabled={busy}
                  onClick={() => {
                    select(item.id)
                    show(4)
                  }}
                >
                  {item.id}
                </Button>
              ),
            },
            {
              title: 'Дата начала',
              render: (_, item) =>
                item.started_utc ? new Date(item.started_utc).toLocaleDateString('ru') : '—',
            },
            { title: 'Успешно', render: (_, item) => item.complete + ' / ' + item.total },
            {
              title: 'Состояние',
              render: (_, item) =>
                item.id === running ? (
                  <Tag color="blue">В работе</Tag>
                ) : item.failed ? (
                  <Tag color="orange">С ошибками · {item.failed}</Tag>
                ) : item.finished === item.total ? (
                  <Tag color="green">Завершена</Tag>
                ) : (
                  <Tag>Ожидает</Tag>
                ),
            },
          ]}
        />
      </Card>
    </>
  )
  const experiment = (
    <>
      <Card title="Подготовка новой серии" extra={<Button onClick={() => show(1)}>Настройки</Button>}>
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
            description="В настройках откройте «Время», задайте бюджет до 1800 секунд и сохраните копию. Сократите число блоков и профилей, чтобы серия успела завершиться."
          />
        )}
        <p>
          Подготовка соберёт образы, проверит сеть, выполнит пробные измерения и создаст серию с отдельным
          сертификатом. Для продолжения существующей серии сразу переходите к запуску.
        </p>
        <Button disabled={busy || !plan || plan.series_budget_seconds > limit} onClick={() => run('prepare')}>
          Подготовить новую серию
        </Button>
      </Card>
      <Card title="Запуск и продолжение">
        <Flex vertical gap={18}>
          {prepared ? (
            <Alert
              showIcon
              title={prepared.id}
              description={
                'Используется сохранённая конфигурация серии. Бюджет сбора с паузами — ' +
                duration(prepared.budget) +
                '. ' +
                (complete
                  ? 'Все назначения завершены.'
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
              ? 'Когда контроллер займёт стенд, сервер панели завершит работу. Закройте вкладку. Для просмотра журнала снова запустите ./dashboard/start.sh. Проверка среды может завершиться ошибкой уже после отключения панели.'
              : 'Панель останется открытой. Она обновляет прогресс раз в 10 секунд и читает журнал на вкладке терминала. Это создаёт дополнительную нагрузку на компьютер.'}
          </div>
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
        </Flex>
      </Card>
    </>
  )
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        theme={dark ? 'dark' : 'light'}
        width={228}
        breakpoint="lg"
        collapsedWidth={0}
        collapsed={collapsed}
        onCollapse={collapse}
      >
        <div className="brand">
          <Activity size={29} />
          Benchmark
        </div>
        <Menu
          mode="inline"
          selectedKeys={[String(page)]}
          items={menu}
          onClick={({ key }) => {
            select(undefined)
            show(Number(key))
          }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header>
          <Flex justify="space-between" align="center">
            <Flex className="location" gap={10} align="center">
              <Waypoints size={18} /> Локальный стенд
            </Flex>
            <Flex align="center" gap={12}>
              <Tag color={error ? 'red' : busy ? 'gold' : 'green'}>
                {error ? 'Нет связи' : !status ? 'Подключение' : busy ? 'Стенд занят' : 'Нет активных задач'}
              </Tag>
              <Tooltip title="Как начать">
                <Button
                  aria-label="Справка"
                  type="text"
                  icon={<CircleHelp size={20} />}
                  onClick={() =>
                    modal.info({
                      title: 'Первый эксперимент',
                      content: (
                        <>
                          <p>
                            Сохраните копию настроек с бюджетом до 1800 секунд. Проверьте длительность
                            прогрева и измерений. Сократите число блоков и сессий для короткой серии.
                          </p>
                          <p>
                            Включите Docker с Linux ARM64, подключите Mac к питанию и оставьте крышку
                            открытой. Для допуска нужны 2 CPU, 4 109 484 032 байта памяти Docker и 10 ГиБ
                            свободного места на хосте и в Docker.
                          </p>
                          <p>
                            В разделе «Эксперимент» подготовьте серию. После проверок вернитесь к запуску.
                            Допуск действует 24 часа. При продолжении паузы входят в бюджет.
                          </p>
                        </>
                      ),
                    })
                  }
                />
              </Tooltip>
              <Button
                type="text"
                aria-label="Сменить тему"
                icon={dark ? <Sun size={20} /> : <Moon size={20} />}
                onClick={toggle}
              />
            </Flex>
          </Flex>
        </Layout.Header>
        <Layout.Content>
          <Flex vertical gap={20}>
            <Flex align="center" justify="space-between" wrap gap={12}>
              <h1>{sections[page]}</h1>
              {page === 0 && (
                <Button type="primary" size="large" icon={<FlaskConical size={18} />} onClick={() => show(3)}>
                  Новый эксперимент
                </Button>
              )}
            </Flex>
            {error && (
              <Alert
                type="error"
                title={error}
                description="Проверьте, запущена ли панель. Повторное подключение выполняется автоматически."
              />
            )}
            {current ? (
              <Card title={current.id} extra={<Button onClick={() => show(5)}>Журнал</Button>}>
                {current.finished} из {current.total} ·{' '}
                {activeRun
                  ? [activeRun.mode, activeRun.profile, activeRun.run_id].join(' · ')
                  : 'Контроллер работает'}
                <Progress percent={Math.floor((100 * current.finished) / current.total)} />
                <Flex wrap gap={12}>
                  <span>Успешно {current.complete}</span>
                  <span>Ошибок {current.failed}</span>
                  {current.deadline_utc && (
                    <span>Бюджет до {new Date(current.deadline_utc).toLocaleString('ru')}</span>
                  )}
                </Flex>
                <Flex vertical gap={6} style={{ marginTop: 16 }}>
                  {recentRuns?.map((run) => (
                    <Flex key={run.run_id} gap={10} align="center">
                      <Tag
                        color={
                          run.status === 'complete' ? 'green' : run.status === 'running' ? 'blue' : 'orange'
                        }
                      >
                        {run.status === 'complete'
                          ? 'Завершён'
                          : run.status === 'running'
                            ? 'В работе'
                            : run.status === 'interrupted'
                              ? 'Прерван'
                              : run.status === 'rejected'
                                ? 'Отклонён'
                                : 'Ошибка'}
                      </Tag>
                      {run.run_id} · {run.mode} · {run.profile}
                    </Flex>
                  ))}
                </Flex>
              </Card>
            ) : (
              job && (
                <Alert
                  showIcon
                  type={job.exit === null ? 'info' : job.exit ? 'error' : 'success'}
                  title={
                    jobName +
                    ' · ' +
                    (job.exit === null ? 'Выполняется' : job.exit ? 'Код выхода ' + job.exit : 'Готово')
                  }
                  action={page !== 5 && <Button onClick={() => show(5)}>Показать вывод</Button>}
                />
              )
            )}
            <Suspense fallback={<Spin />}>
              {page === 0 && overview}
              {page === 1 && (
                <Config
                  onDirty={setDirty}
                  config={config}
                  onConfig={(path) => {
                    choose(path)
                    reload((value) => value + 1)
                  }}
                  busy={busy}
                />
              )}
              {page === 2 && (
                <Card
                  title="Проверки стенда"
                  extra={
                    <Button type="primary" disabled={busy} onClick={() => run('all')}>
                      Запустить базовые
                    </Button>
                  }
                >
                  <p>
                    Базовые проверки выполняются по порядку до первой ошибки. В набор входят первые пять
                    команд. Выбран файл {config}.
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
                            <strong>{row[1]}</strong> <Typography.Text code>make {row[0]}</Typography.Text>
                            <div className="caption">{row[2]}</div>
                          </>
                        ),
                      },
                      {
                        width: 64,
                        render: (_, row) => (
                          <Tooltip title={'Запустить ' + row[1]}>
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
              )}
              {page === 3 && experiment}
              {page === 4 && !busy && <Results id={selected} />}
              {page === 4 && busy && <Alert title="Аналитика доступна после освобождения стенда." />}
              {page === 5 && (
                <Terminal key={job?.started} job={job ?? null} history={history} active={running ?? null} />
              )}
            </Suspense>
          </Flex>
        </Layout.Content>
      </Layout>
    </Layout>
  )
}

// Apply the Russian locale and the selected Ant Design theme to every section.
function Root() {
  const [dark, setDark] = useState(localStorage.getItem('theme') === 'dark')
  return (
    <ConfigProvider
      locale={ru}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: dark ? '#82aaff' : '#285bea',
          borderRadius: 9,
          motion: false,
          controlHeight: 37,
          colorBgLayout: dark ? '#101622' : '#f4f6fb',
          colorText: dark ? '#eff4ff' : '#17243c',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif',
        },
        components: {
          Layout: {
            headerBg: dark ? '#151d2b' : 'white',
            siderBg: dark ? '#151d2b' : 'white',
            headerPadding: '0 4%',
          },
          Menu: { itemHeight: 46, itemMarginBlock: 6, itemMarginInline: 14, itemBg: 'transparent' },
        },
      }}
    >
      <App className={dark ? 'dark' : 'light'}>
        <Dashboard
          dark={dark}
          toggle={() => {
            localStorage.setItem('theme', dark ? 'light' : 'dark')
            setDark(!dark)
          }}
        />
      </App>
    </ConfigProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Root />)
