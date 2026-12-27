import { useEffect, useRef, useState } from 'react'
import { Button, Card, Flex, Input, Select, Tooltip, Typography } from 'antd'
import { Job, Series, Detail, request } from '../shared/api'
const logLimit = 200000
const logInterval = 5000
// Follow one bounded output stream as long as its tab is visible.
export default function Terminal({
  job,
  history,
  active,
}: {
  job: Job | null
  history: Series[]
  active: string | null
}) {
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
        <Tooltip title="Показывать новые строки сразу. Отключите, чтобы читать предыдущие.">
          <Button type={follow ? 'primary' : 'default'} onClick={() => toggle(!follow)}>
            Автопрокрутка
          </Button>
        </Tooltip>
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
        Видны последние 200 000 символов. Выберите серию и журнал нужного прогона.
      </Typography.Text>
    </Card>
  )
}
