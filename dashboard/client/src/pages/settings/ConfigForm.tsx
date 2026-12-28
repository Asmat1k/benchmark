import { useMemo } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { parseDocument, isMap, isSeq } from 'yaml'
import { Alert, Button, Col, Form, Input, InputNumber, Row, Select, Table, Tabs, Tooltip } from 'antd'
import { fields, sections } from './fields'

type Props = {
  source: string
  edit: (text: string) => void
  section: string
  setSection: (section: string) => void
  problem: string
  locked: boolean
  reset: number
}
type FieldPath = (string | number)[]

// Render editable YAML fields for the selected section.
export default function ConfigForm({ source, edit, section, setSection, problem, locked, reset }: Props) {
  const draft = useMemo(() => parseDocument(source), [source])

  const group = draft.get(section)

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
              title: (
                <Tooltip title="Задержка в одну сторону. Для пути туда и обратно стенд удваивает это число.">
                  Задержка, мс
                </Tooltip>
              ),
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
              title: (
                <Tooltip title="Вероятность потери каждого пакета в одном направлении.">Потери, %</Tooltip>
              ),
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
                <Tooltip
                  title={count === 1 ? 'Оставьте хотя бы один профиль.' : 'Убрать профиль из плана серии.'}
                >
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
                </Tooltip>
              ),
            },
          ]}
          footer={() => (
            <Tooltip title="Создать профиль без потерь с задержкой на 10 мс больше максимальной.">
              <Button type="dashed" block icon={<Plus size={16} />} onClick={addProfile}>
                Добавить профиль
              </Button>
            </Tooltip>
          )}
        />
      </Col>
    )
  }

  // Pair each editable field with its unit and purpose.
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
          label={fields[key]?.[0] || key}
          tooltip={
            <>
              {fields[key]?.[1]}
              <br />
              <code>{path.join('.')}</code>
            </>
          }
          style={{ marginBottom: 0 }}
          htmlFor={key}
          validateStatus={error ? 'error' : undefined}
          help={error ? problem : undefined}
        >
          {control}
        </Form.Item>
      </Col>
    )
  }

  return (
    <>
      <Tabs
        activeKey={section}
        onChange={setSection}
        items={Object.entries(sections).map(([key, [label]]) => ({ key, label }))}
      />
      <Alert type="info" showIcon title={sections[section][1]} style={{ marginBottom: 16 }} />
      <Form layout="vertical" component={false}>
        <Row gutter={[16, 16]}>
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
  )
}
