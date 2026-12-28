import { SeriesStatus, seriesState } from '../shared/SeriesStatus'
import { seriesLabel } from '../shared/presentation'
import { useState } from 'react'
import { App, Button, Card, Flex, Input, Modal, Select, Table, Tooltip, Typography } from 'antd'
import { Trash2 } from 'lucide-react'
import type { Series } from '../shared/api'
import { isHidden, readNotes, setHidden } from '../shared/notes'
import { fileUrl } from './results/Files'

const millisecondsPerMinute = 60_000

type Props = {
  history: Series[]
  open: (id: string) => void
  repeat: (id: string) => void
  compare: (id: string) => void
  openLog: (id: string) => void
}

// Search the archive and edit local labels without modifying saved series.
export default function History({ history, open, repeat, compare, openLog }: Props) {
  const { message } = App.useApp()
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  const [draft, edit] = useState<{ id: string; name: string; notes: string }>()
  const [target, setTarget] = useState<{ id: string; name: string }>()
  const [confirmation, setConfirmation] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const hidden = new Set(history.filter(({ id }) => isHidden(id)).map(({ id }) => id))
  const rows = history
    .filter(({ id }) => hidden.has(id) === showHidden)
    .map((series) => ({ ...series, ...readNotes(series.id) }))
    .filter(
      (series) =>
        (!filter || seriesState(series) === filter) &&
        [series.id, seriesLabel(series.id), series.name, series.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )
  // Require the displayed name before hiding and allow direct restoration.
  function changeVisibility(id: string, hide: boolean) {
    if (hide && (!target || confirmation !== target.name)) return
    try {
      setHidden(id, hide)
      if (!hide) setShowHidden(false)
      setTarget(undefined)
    } catch {
      message.error('Браузер не смог сохранить изменения истории.')
    }
  }

  // Persist only explicit edits to this series.
  function save() {
    if (!draft) return
    try {
      localStorage.setItem(
        'series:' + draft.id,
        JSON.stringify({ name: draft.name.trim(), notes: draft.notes.trim() }),
      )
      edit(undefined)
    } catch {
      message.error('Браузер не смог сохранить заметки.')
    }
  }
  return (
    <Card>
      <Flex vertical gap={16}>
        <Flex wrap gap={12}>
          <Input
            allowClear
            style={{ maxWidth: 360 }}
            placeholder="Поиск по названию, ID или заметкам"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
          <Select
            aria-label="Состояние серии"
            value={filter}
            onChange={setFilter}
            style={{ width: 200 }}
            options={['', ...new Set(history.map(seriesState))].map((value) => ({
              value,
              label: value || 'Все состояния',
            }))}
          />
          {hidden.size > 0 && (
            <Button onClick={() => setShowHidden(!showHidden)}>
              {showHidden ? 'Вернуться к истории' : `Скрытые серии (${hidden.size})`}
            </Button>
          )}
        </Flex>
        <Table
          rowKey="id"
          dataSource={rows}
          scroll={{ x: 810 }}
          columns={[
            {
              title: 'Серия',
              width: 290,
              render: (_, row) => (
                <Flex vertical align="start" gap={4}>
                  <Typography.Text strong title={row.id}>{row.name || seriesLabel(row.id)}</Typography.Text>
                  {row.name && <Typography.Text type="secondary">{seriesLabel(row.id)}</Typography.Text>}
                  {row.notes && (
                    <Typography.Paragraph
                      style={{ whiteSpace: 'pre-wrap' }}
                      ellipsis={{ rows: 2, expandable: true, symbol: 'Ещё' }}
                    >
                      {row.notes}
                    </Typography.Paragraph>
                  )}
                  <Button
                    type="link"
                    style={{ padding: 0 }}
                    onClick={() => edit({ id: row.id, name: row.name, notes: row.notes })}
                  >
                    Название и заметки
                  </Button>
                </Flex>
              ),
            },
            {
              title: 'Начало и длительность',
              width: 180,
              render: (_, row) => (
                <>
                  {row.started_utc ? new Date(row.started_utc).toLocaleString('ru') : '—'}
                  {row.started_utc && row.ended_utc && row.finished === row.total && (
                    <div className="caption">
                      {Math.ceil(
                        (Date.parse(row.ended_utc) - Date.parse(row.started_utc)) / millisecondsPerMinute,
                      )}{' '}
                      мин
                    </div>
                  )}
                </>
              ),
            },
            {
              title: 'Успешно',
              width: 155,
              render: (_, row) => (
                <Flex vertical gap={6}>
                  <span>
                    {row.complete} / {row.total}
                  </span>
                  <SeriesStatus series={row} />
                </Flex>
              ),
            },
            {
              title: 'Действия',
              render: (_, row) => (
                <Flex wrap gap={6}>
                  <Button size="small" onClick={() => open(row.id)}>
                    Результаты
                  </Button>
                  <Button size="small" onClick={() => compare(row.id)}>
                    Сравнить
                  </Button>
                  <Button size="small" onClick={() => openLog(row.id)}>
                    Журнал
                  </Button>
                  <Button size="small" target="_blank" href={fileUrl(row.id, 'benchmark.yaml')}>
                    Снимок YAML
                  </Button>
                  <Button size="small" onClick={() => repeat(row.id)}>
                    Создать по образцу
                  </Button>
                  {showHidden && (
                    <Button size="small" onClick={() => changeVisibility(row.id, false)}>Вернуть в историю</Button>
                  )}
                </Flex>
              ),
            },
            {
              key: 'hide',
              hidden: showHidden,
              width: 64,
              align: 'right',
              fixed: 'right',
              render: (_, row) => (
                <Tooltip title="Скрыть из истории">
                  <Button
                    type="text"
                    danger
                    aria-label="Скрыть из истории"
                    icon={<Trash2 size={17} />}
                    onClick={() => {
                      setConfirmation('')
                      setTarget({ id: row.id, name: row.name || seriesLabel(row.id) })
                    }}
                  />
                </Tooltip>
              ),
            },
          ]}
        />
      </Flex>
      {target && (
        <Modal
          open
          title="Скрыть серию из истории?"
          okText="Скрыть серию"
          okButtonProps={{ danger: true, disabled: confirmation !== target.name }}
          onOk={() => changeVisibility(target.id, true)}
          onCancel={() => setTarget(undefined)}
        >
          <p>Серия исчезнет из истории и обзора в этом браузере. Данные и заметки сохранятся.
            Вернуть запись можно в разделе «Скрытые серии».</p>
          <p>Для подтверждения введите <strong style={{ whiteSpace: 'pre-wrap' }}>{target.name}</strong></p>
          <Input
            aria-label="Название серии для подтверждения"
            autoComplete="off"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </Modal>
      )}
      {draft && (
        <Modal open title={seriesLabel(draft.id)} okText="Сохранить" onOk={save} onCancel={() => edit(undefined)}>
          <Flex vertical gap={12}>
            <Input
              placeholder="Название серии"
              value={draft.name}
              onChange={(event) => edit({ ...draft, name: event.target.value })}
            />
            <Input.TextArea
              rows={5}
              placeholder="Цель эксперимента и заметки"
              value={draft.notes}
              onChange={(event) => edit({ ...draft, notes: event.target.value })}
            />
            <Typography.Text type="secondary">
              Название и заметки сохраняются только в этом браузере.
            </Typography.Text>
          </Flex>
        </Modal>
      )}
    </Card>
  )
}
