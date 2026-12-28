import { SeriesStatus, seriesState } from '../../shared/SeriesStatus'
import { seriesLabel } from '../../shared/presentation'
import { useState } from 'react'
import { App, Button, Card, Flex, Input, Modal, Select, Table, Tooltip, Typography } from 'antd'
import { Trash2 } from 'lucide-react'
import { request, type Series } from '../../shared/api'
import { readNotes } from '../../shared/notes'
import { fileUrl } from '../results/Files'

const millisecondsPerMinute = 60_000

type Props = {
  history: Series[]
  onDeleted: (id: string) => void
  open: (id: string) => void
  repeat: (id: string) => void
  compare: (id: string) => void
  openLog: (id: string) => void
}

// Manage saved series and their browser-local annotations.
export default function History({ history, onDeleted, open, repeat, compare, openLog }: Props) {
  const { notification } = App.useApp()
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  const [draft, edit] = useState<{ id: string; name: string; notes: string }>()
  const [target, setTarget] = useState<{ id: string; name: string }>()
  const [confirmation, setConfirmation] = useState('')
  const [deleting, setDeleting] = useState(false)

  const states = ['', ...new Set(history.map(seriesState))]
  const activeFilter = states.includes(filter) ? filter : ''
  const rows = history
    .map((series) => ({ ...series, ...readNotes(series.id) }))
    .filter(
      (series) =>
        (!activeFilter || seriesState(series) === activeFilter) &&
        [series.id, seriesLabel(series.id), series.name, series.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )

  // Remove browser metadata only after the server confirms the deletion.
  async function deleteSeries() {
    if (!target || deleting || confirmation !== target.name) return

    const { id } = target
    const key = 'delete:' + id
    setDeleting(true)
    notification.info({ key, title: 'Удаляем серию…', closable: false })
    let warning: string | undefined

    try {
      const result = await request('delete', { id })
      warning = result.warning
    } catch (reason) {
      notification.error({ key, title: 'Не удалось удалить серию', description: String(reason) })
      return
    } finally {
      setDeleting(false)
    }

    onDeleted(id)
    setTarget(undefined)

    try {
      localStorage.removeItem('series:' + id)
      localStorage.removeItem('hidden:' + id)
      for (const field of ['profile', 'metric', 'mode']) localStorage.removeItem(`results.${id}.${field}`)
    } catch {
      warning = [warning, 'Не удалось очистить данные браузера.'].filter(Boolean).join(' ')
    }

    notification.open({ key, type: warning ? 'warning' : 'success', title: 'Серия удалена', description: warning || target.name })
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
      notification.error({ key: 'history-error', title: 'Браузер не смог сохранить заметки.' })
    }
  }

  return (
    <Card>
      <Flex vertical gap="middle">
        <Flex wrap gap="small">
          <Input
            allowClear
            style={{ maxWidth: 360 }}
            placeholder="Поиск по названию, ID или заметкам"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
          <Select
            aria-label="Состояние серии"
            value={activeFilter}
            onChange={setFilter}
            style={{ width: 200 }}
            options={states.map((value) => ({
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
                <Flex vertical align="start" gap="small">
                  <Typography.Text strong title={row.id}>{row.name || seriesLabel(row.id)}</Typography.Text>
                  {row.name && <Typography.Text type="secondary">{seriesLabel(row.id)}</Typography.Text>}
                  {row.notes && (
                    <Typography.Paragraph
                      style={{ whiteSpace: 'pre-wrap', margin: 0 }}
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
                <Flex vertical gap="small">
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
                <Flex wrap gap="small">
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
            {
              key: 'delete',
              width: 64,
              align: 'right',
              fixed: 'right',
              render: (_, row) => (
                <Tooltip title="Удалить серию">
                  <Button
                    type="text"
                    danger
                    aria-label="Удалить серию"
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
          title="Удалить серию безвозвратно?"
          okText="Удалить серию"
          confirmLoading={deleting}
          okButtonProps={{ danger: true, disabled: confirmation !== target.name }}
          onOk={deleteSeries}
          onCancel={() => !deleting && setTarget(undefined)}
        >
          <Flex vertical gap="middle">
            <Typography.Text>
              Подготовка, снимок настроек, журналы и результаты этой серии будут удалены с диска.
              Исходный файл конфигурации сохранится.
            </Typography.Text>
            <Typography.Text code>{target.id}</Typography.Text>
            <label htmlFor="delete-series">Для подтверждения введите <strong style={{ whiteSpace: 'pre-wrap' }}>{target.name}</strong></label>
            <Input
              id="delete-series"
              disabled={deleting}
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </Flex>
        </Modal>
      )}
      {draft && (
        <Modal open title={seriesLabel(draft.id)} okText="Сохранить" onOk={save} onCancel={() => edit(undefined)}>
          <Flex vertical gap="small">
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
