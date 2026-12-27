import { useState } from 'react'
import { App, Button, Card, Flex, Input, Modal, Select, Table, Tag, Typography } from 'antd'
import type { Series } from '../shared/api'
import { readNotes } from '../shared/notes'
import { fileUrl } from './results/Files'

const millisecondsPerMinute = 60_000

type Props = {
  history: Series[]
  open: (id: string) => void
  repeat: (id: string) => void
  compare: (id: string) => void
  openLog: (id: string) => void
}

// Classify inactive series independently of report availability.
function state(series: Series) {
  if (series.analysis_failed) return 'Ошибка анализа'
  if (series.failed) return 'С ошибками'
  if (series.finished === series.total) return 'Завершена'
  return series.started_utc ? 'Не завершена' : 'Подготовлена'
}

// Search the archive and edit local labels without modifying saved series.
export default function History({ history, open, repeat, compare, openLog }: Props) {
  const { message } = App.useApp()
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  const [draft, edit] = useState<{ id: string; name: string; notes: string }>()
  const rows = history
    .map((series) => ({ ...series, ...readNotes(series.id) }))
    .filter(
      (series) =>
        (!filter || state(series) === filter) &&
        [series.id, series.name, series.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )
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
            options={['', ...new Set(history.map(state))].map((value) => ({
              value,
              label: value || 'Все состояния',
            }))}
          />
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
                  <Typography.Text strong>{row.name || row.id}</Typography.Text>
                  {row.name && <Typography.Text type="secondary">{row.id}</Typography.Text>}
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
                  <Tag>{state(row)}</Tag>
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
                </Flex>
              ),
            },
          ]}
        />
      </Flex>
      {draft && (
        <Modal open title={draft.id} okText="Сохранить" onOk={save} onCancel={() => edit(undefined)}>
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
