import { useEffect, useMemo, useState } from 'react'
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { parseDocument, isMap, isSeq } from 'yaml'
import {
  Alert,
  Button,
  Card,
  Col,
  ConfigProvider,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Table,
  Tabs,
  Typography,
} from 'antd'

type Props = {
  onDirty: (value: boolean) => void
  config: string
  onConfig: (path: string) => void
  busy: boolean
}
type Plan = {
  runs: number
  sessions: number
  series_budget_seconds: number
  warmup_seconds: number
  measurement_seconds: number
  frequency_hz: number
}
type FileState = { source: string; files: string[]; template: string; plan: Plan | null; problem?: string }
type FieldPath = (string | number)[]
const templatePath = 'configs/benchmark.yaml'
const sections: Record<string, [string, string]> = {
  experiment: [
    'Серия',
    'В блоке каждый режим выполняется один раз. Сессии делят блоки между собой, поэтому их число ограничено числом блоков на профиль. WT-D анализируется отдельно.',
  ],
  traffic: [
    'Трафик',
    'Интервал 50 мс даёт 20 кадров в секунду. Длительность фазы равна числу слотов, умноженному на интервал. Очередь должна вмещать хотя бы один кадр.',
  ],
  network: [
    'Сеть',
    'Задержка и потери задаются для каждого направления. Идентификатор содержит суммарную задержку и процент потерь в одну сторону. Джиттер ограничен минимальной задержкой. Корреляция требует ненулевого джиттера.',
  ],
  execution: [
    'Время',
    'Бюджет серии включает паузы и должен превышать сумму таймаута запуска и двух таймаутов очистки. Для запуска через панель выберите до 1 800 с. При большом плане часть запусков может остаться невыполненной.',
  ],
  thresholds: [
    'Критерии',
    'Дедлайн и горизонт отсчитываются от запланированной отправки, RTT — от фактической. Дедлайн должен укладываться в горизонт. Пропущенные отправки учитываются при расчёте долей.',
  ],
  monitoring: [
    'Мониторинг',
    'В исследовательской серии превышения порогов нагрузки фиксируются в отчёте. Шаг таймера определяет разрешение часов, p99 характеризует редкие долгие вызовы.',
  ],
  calibration: [
    'Калибровка',
    'Число проб должно делиться на размер окна и покрывать все чередующиеся группы. Проверьте границы измеренной скорости при изменении скорости канала.',
  ],
  generator: [
    'Генератор',
    'Резервная частота должна отличаться от основной и делить 1 000 без остатка. Лимит пакетов за окно должен позволять работу на резервной частоте.',
  ],
  analysis: [
    'Анализ',
    'Укажите уникальные числа блоков через запятую. Увеличение числа повторных выборок делает оценки бутстрепа стабильнее и увеличивает время анализа.',
  ],
}

// Fetch or validate the exact text that the experiment will receive.
async function request(config: string, body?: object): Promise<FileState> {
  const response = await fetch(
    '/api/config?config=' + encodeURIComponent(config),
    body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config, ...body }),
    },
  )
  const data = await response.json()
  if (!response.ok) {
    const group = String(data.error).replace(/^\$\./, '').split('.')[0]
    const advice =
      sections[group]?.[1] || 'Проверьте тип значения, допустимый диапазон и обязательные поля YAML.'
    throw new Error(/[а-яё]/i.test(data.error) ? data.error : advice + ' ' + data.error)
  }
  return data
}

// Compare semantic fields even when the YAML formatting differs.
function values(source: string) {
  const result = new Map<string, string>()
  // Flatten nested mappings and keep lists together.
  function visit(value: unknown, path: string) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, path ? path + '.' + key : key)
    } else result.set(path, JSON.stringify(value))
  }
  visit(parseDocument(source).toJS(), '')
  return result
}

// Edit a draft while preserving YAML comments and immutable series settings.
export default function Config({ onDirty, config, onConfig, busy }: Props) {
  const [file, setFile] = useState<FileState>()
  const [source, setSource] = useState('')
  const [section, setSection] = useState('experiment')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  const [status, setStatus] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [pending, setPending] = useState(false)
  const [reset, setReset] = useState(0)
  const [raw, setRaw] = useState(false)
  const [changes, setChanges] = useState<string[]>()
  const draft = useMemo(() => parseDocument(source), [source])
  const dirty = file && source !== file.source
  useEffect(() => onDirty(!!dirty), [dirty, onDirty])
  const destination = 'configs/' + name + '.yaml'
  const locked = busy || pending
  const hints = useMemo(
    () =>
      Object.fromEntries(
        Array.from((file?.template || '').matchAll(/# ([^\n]+)\n\s*([a-z0-9_]+):/g), (match) => [
          match[2],
          match[1],
        ]),
      ),
    [file?.template],
  )

  // Load a file as an editable draft with the original retained for conflict detection.
  function load(data: FileState, path: string) {
    setReset((count) => count + 1)
    setFile(data)
    setName(path === templatePath ? 'custom' : path.slice(8, -5))
    setSource(data.source)
    setPlan(data.plan)
    setProblem(data.problem || '')
    setRaw(!data.plan)
    setChanges(undefined)
  }

  useEffect(() => {
    let active = true
    setFile(undefined)
    setProblem('')
    request(config)
      .then((data) => {
        if (active) load(data, config)
      })
      .catch((error) => {
        if (active) setProblem(error.message)
      })
    return () => {
      active = false
    }
  }, [config])

  // Discard validation results whenever the text changes.
  function edit(text: string) {
    setSource(text)
    setPlan(null)
    setStatus('')
    setChanges(undefined)
    setProblem('')
  }

  // Keep the template’s generated profile descriptions aligned with their rows.
  function refreshProfiles() {
    const list = draft.getIn(['network', 'profiles'])
    if (isSeq(list))
      list.items.forEach((item, index) => {
        if (!isMap(item)) return
        const owner = index === 0 ? list : item
        owner.commentBefore = owner.commentBefore?.replace(
          / Имя профиля с добавленным RTT [0-9.]+ мс и потерями [0-9.]+%\./,
          ' Имя профиля с добавленным RTT ' +
            Number(item.get('delay_ms')) * 2 +
            ' мс и потерями ' +
            item.get('loss_pct') +
            '%.',
        )
      })
  }

  // Update only the selected scalar or sequence and its derived profile identifier.
  function update(path: FieldPath, value: unknown) {
    draft.setIn(path, value)
    if (path[1] === 'profiles') {
      const row = path.slice(0, 3)
      const delay = Number(draft.getIn([...row, 'delay_ms']))
      const loss = Number(draft.getIn([...row, 'loss_pct']))
      draft.setIn([...row, 'id'], 'r' + delay * 2 + 'p' + loss)
      refreshProfiles()
    }
    edit(draft.toString({ lineWidth: 0 }))
  }

  // Check the plan before showing the changes or committing a reviewed draft.
  async function check(action: 'preview' | 'review' | 'save') {
    setProblem('')
    setStatus('')
    setPending(true)
    try {
      const preview = action !== 'save'
      const original = destination === config ? file?.source : undefined
      const result = await request(destination, { source, original, preview })
      setPlan(result.plan)
      if (action === 'save') {
        load(result, destination)
        onConfig(destination)
        setStatus('Сохранено в ' + destination)
      } else {
        setRaw(false)
        setStatus('План проверен')
        if (action === 'review') {
          const before = file?.plan ? values(file.source) : new Map()
          setChanges(
            [...values(source)]
              .filter(([key, value]) => before.get(key) !== value)
              .map(([key, value]) => key + '   ' + (before.get(key) ?? '—') + ' → ' + value),
          )
        }
      }
    } catch (error) {
      setProblem(String(error instanceof Error ? error.message : error))
    } finally {
      setPending(false)
    }
  }

  // Render editable network rows with automatically derived profile names.
  function profiles(path: FieldPath, count: number) {
    const rows = Array.from({ length: count }, (_, index) => {
      const row = [...path, index]
      return {
        index,
        row,
        id: String(draft.getIn([...row, 'id'])),
        delay: Number(draft.getIn([...row, 'delay_ms'])),
      }
    })
    // Insert another profile after the largest current delay.
    function addProfile() {
      const delay = Math.max(...rows.map((item) => item.delay)) + 10
      draft.addIn(path, { id: 'r' + 2 * delay + 'p0', delay_ms: delay, loss_pct: 0 })
      edit(draft.toString({ lineWidth: 0 }))
    }
    return (
      <Col span={24} key="profiles">
        <Table
          size="small"
          rowKey="index"
          dataSource={rows}
          pagination={false}
          scroll={{ x: 530 }}
          columns={[
            { title: 'Профиль', dataIndex: 'id' },
            {
              title: 'Задержка, мс',
              render: (_, item) => (
                <InputNumber
                  min={0}
                  aria-label={'Задержка ' + item.id}
                  value={draft.getIn([...item.row, 'delay_ms']) as number}
                  onChange={(value) => update([...item.row, 'delay_ms'], value)}
                />
              ),
            },
            {
              title: 'Потери, %',
              render: (_, item) => (
                <InputNumber
                  min={0}
                  max={100}
                  aria-label={'Потери ' + item.id}
                  value={draft.getIn([...item.row, 'loss_pct']) as number}
                  onChange={(value) => update([...item.row, 'loss_pct'], value)}
                />
              ),
            },
            { title: 'Добавленный RTT, мс', render: (_, item) => item.delay * 2 },
            {
              width: 52,
              render: (_, item) => (
                <Button
                  aria-label={'Удалить ' + item.id}
                  disabled={count === 1 || locked}
                  type="text"
                  danger
                  icon={<Trash2 size={16} />}
                  onClick={() => {
                    draft.deleteIn(item.row)
                    refreshProfiles()
                    edit(draft.toString({ lineWidth: 0 }))
                  }}
                />
              ),
            },
          ]}
          footer={() => (
            <Button type="dashed" block icon={<Plus size={16} />} onClick={addProfile}>
              Добавить профиль
            </Button>
          )}
        />
      </Col>
    )
  }

  // Reuse the source template's Russian hints across user-defined copies.
  function field(key: string, path: FieldPath) {
    const value = draft.getIn(path)
    if (key === 'policy' || typeof value === 'boolean') return null
    if (key === 'profiles' && isSeq(value)) return profiles(path, value.items.length)
    const error = problem.includes(key)
    let control
    if (key === 'modes') {
      control = (
        <Select
          id={key}
          value={draft.hasIn([...path, 2]) ? 'all' : 'pair'}
          options={[
            { value: 'all', label: 'WS · WT-S · WT-D' },
            { value: 'pair', label: 'WS · WT-S' },
          ]}
          onChange={(mode) => update(path, mode === 'all' ? ['WS', 'WT-S', 'WT-D'] : ['WS', 'WT-S'])}
        />
      )
    } else if (key === 'power_candidates') {
      control = (
        <Input
          id={key}
          defaultValue={isSeq(value) ? value.items.join(', ') : ''}
          key={reset}
          onChange={(event) => update(path, event.target.value.split(',').map(Number))}
        />
      )
    } else {
      control = (
        <InputNumber
          id={key}
          value={value as number}
          style={{ width: '100%' }}
          onChange={(next) => update(path, next)}
        />
      )
    }
    return (
      <Col xs={24} md={12} xl={8} key={key}>
        <Form.Item
          label={hints[key] || key}
          tooltip={'Параметр YAML · ' + path.join('.')}
          htmlFor={key}
          validateStatus={error ? 'error' : undefined}
          help={error ? problem : undefined}
        >
          {control}
        </Form.Item>
      </Col>
    )
  }

  if (!file)
    return problem ? (
      <Alert
        type="error"
        title={problem}
        action={
          config !== templatePath && <Button onClick={() => onConfig(templatePath)}>Открыть шаблон</Button>
        }
      />
    ) : (
      <Card loading />
    )
  const group = draft.get(section)
  return (
    <Flex vertical gap="middle">
      <Flex wrap align="center" gap="small">
        <Select
          aria-label="Файл конфигурации"
          disabled={locked}
          style={{ width: 280, maxWidth: '100%' }}
          value={config}
          options={file.files.map((value) => ({ value }))}
          onChange={(path) => {
            if (!dirty || confirm('Отменить изменения и открыть другой файл?')) {
              setStatus('')
              onConfig(path)
            }
          }}
        />
        <Button disabled={locked} onClick={() => (raw ? check('preview') : setRaw(true))}>
          {raw ? 'К форме' : 'YAML'}
        </Button>
        <Button
          disabled={!dirty || pending}
          onClick={() => {
            load(file, config)
            setStatus('')
          }}
          icon={<RotateCcw size={15} />}
        >
          Сбросить
        </Button>
      </Flex>
      <Card size="small">
        <Flex wrap gap="middle" align="center">
          {plan ? (
            <>
              <Typography.Text strong>Запусков {plan.runs}</Typography.Text>
              <span>Сессий {plan.sessions}</span>
              <span>{Number(plan.frequency_hz.toFixed(2))} Гц</span>
              <span>Прогрев {plan.warmup_seconds} с</span>
              <span>Измерение {plan.measurement_seconds} с</span>
              <span>Бюджет {Math.round((plan.series_budget_seconds / 60) * 10) / 10} мин</span>
            </>
          ) : (
            <Typography.Text type="secondary">Проверьте изменения для расчёта плана</Typography.Text>
          )}
          <Button style={{ marginLeft: 'auto' }} disabled={locked} onClick={() => check('preview')}>
            Проверить план
          </Button>
        </Flex>
      </Card>
      {problem && !changes && (
        <Alert showIcon type="error" title="Проверьте параметры" description={problem} />
      )}
      {status && <Alert showIcon type="success" title={status} />}
      <ConfigProvider componentDisabled={locked}>
        <Card>
          {raw ? (
            <Input.TextArea
              aria-label="Редактор YAML"
              spellCheck={false}
              value={source}
              rows={22}
              style={{ fontFamily: 'monospace' }}
              onChange={(event) => edit(event.target.value)}
            />
          ) : (
            <>
              <Tabs
                activeKey={section}
                onChange={setSection}
                items={Object.entries(sections).map(([key, [label]]) => ({ key, label }))}
              />
              <Alert type="info" showIcon title={sections[section][1]} style={{ marginBottom: 20 }} />
              <Form layout="vertical" component={false}>
                <Row gutter={24}>
                  {isMap(group) &&
                    group.items.map(({ key }) => {
                      const name = String(key)
                      const path = [section, name]
                      if (name === 'udp_sender')
                        return ['max_late_pct', 'max_lag_ms', 'burst_window_ms', 'max_burst_packets'].map(
                          (child) => field(child, [...path, child]),
                        )
                      return field(name, path)
                    })}
                </Row>
              </Form>
            </>
          )}
        </Card>
        <Card size="small">
          <Flex gap="small" vertical>
            <Flex wrap gap="small">
              <Input
                prefix="configs/"
                suffix=".yaml"
                aria-label="Имя файла"
                value={name}
                style={{ width: 280, maxWidth: '100%' }}
                onChange={(event) => {
                  setName(event.target.value)
                  setChanges(undefined)
                }}
              />
              <Button
                icon={<Save size={16} />}
                type="primary"
                disabled={locked || !name || destination === templatePath}
                onClick={() => check('review')}
              >
                {destination === config ? 'Сохранить' : 'Сохранить копию'}
              </Button>
            </Flex>
            <Typography.Text type="secondary">
              Шаблон benchmark.yaml доступен для чтения. Для новой копии укажите свободное имя латиницей.
            </Typography.Text>
          </Flex>
        </Card>
      </ConfigProvider>
      <Modal
        title={'Сохранить ' + destination + '?'}
        open={!!changes}
        okText="Сохранить"
        cancelText="Отмена"
        confirmLoading={pending}
        okButtonProps={{ disabled: locked }}
        onOk={() => check('save')}
        onCancel={() => !pending && setChanges(undefined)}
      >
        <Typography.Paragraph>
          <pre style={{ maxHeight: '50vh', overflow: 'auto' }}>
            {changes?.join('\n') || 'Значения параметров совпадают с исходными.'}
          </pre>
        </Typography.Paragraph>
        {problem && <Alert type="error" title={problem} />}
      </Modal>
    </Flex>
  )
}
